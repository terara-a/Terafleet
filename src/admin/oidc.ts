import { base64url, customFetch, createRemoteJWKSet, jwtVerify } from 'jose';

export interface AuthEnv {
  ADMIN_ORIGIN: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  OIDC_ADMIN_SUB: string;
  TERALAND?: Fetcher;
  SETUP_DB: D1Database;
}

export interface AdminIdentity { sub: string }

const issuer = 'https://teraland.terara-a.workers.dev';
const publicKeys = createRemoteJWKSet(new URL('/jwks', issuer), { timeoutDuration: 8000 });
const loginCookie = '__Host-terafleet-login';
const sessionCookie = '__Host-terafleet-session';
const loginSeconds = 300;
const sessionSeconds = 3600;

function random() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function digest(value: string) {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

function cookie(request: Request, name: string) {
  const values = (request.headers.get('Cookie') ?? '').split(';').map(s => s.trim())
    .filter(s => s.startsWith(name + '='));
  const value = values[0]?.slice(name.length + 1);
  return values.length === 1 && value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export function clearLogin(response: Response) {
  setCookie(response, loginCookie, '', 0);
  return response;
}

function setCookie(response: Response, name: string, value: string, seconds: number) {
  response.headers.append('Set-Cookie',
    `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`);
}

function binding(env: AuthEnv) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(env.OIDC_CLIENT_ID ?? '') ||
      !env.OIDC_CLIENT_SECRET?.trim() || typeof env.OIDC_ADMIN_SUB !== 'string') throw new Error();
  return JSON.stringify([issuer, env.ADMIN_ORIGIN, env.OIDC_CLIENT_ID, env.OIDC_ADMIN_SUB]);
}

async function save(env: AuthEnv, key: string, kind: string, now: number, seconds: number) {
  await env.SETUP_DB.prepare('DELETE FROM admin_auth WHERE expires_at <= ?').bind(now).run();
  await env.SETUP_DB.prepare('INSERT INTO admin_auth (digest, kind, expires_at) VALUES (?, ?, ?)')
    .bind(key, kind, now + seconds * 1000).run();
}

export async function startLogin(env: AuthEnv, response: Response, now: number) {
  const verifier = random();
  const state = random();
  const params = new URLSearchParams({
    response_type: 'code', scope: 'openid', client_id: env.OIDC_CLIENT_ID,
    redirect_uri: env.ADMIN_ORIGIN + '/auth/callback', state,
    nonce: await digest('nonce:' + verifier), code_challenge: await digest(verifier),
    code_challenge_method: 'S256',
  });
  await save(env, await digest(binding(env) + state + verifier), 'login', now, loginSeconds);
  setCookie(response, loginCookie, verifier, loginSeconds);
  response.headers.set('Location', issuer + '/authorize?' + params);
  return response;
}

export type LoginStage = 'callback' | 'cookie' | 'state' | 'token' | 'client' | 'grant' | 'jwks' | 'claims';

export async function finishLogin(request: Request, env: AuthEnv, now: number, stage: (value: LoginStage) => void) {
  const params = new URL(request.url).searchParams;
  const verifier = cookie(request, loginCookie);
  const state = params.get('state');
  const code = params.get('code');
  if (!verifier) {
    stage('cookie');
    throw new Error();
  }
  if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !code || code.length > 4096 ||
      params.has('error') || params.getAll('state').length !== 1 || params.getAll('code').length !== 1 ||
      (params.has('iss') && (params.getAll('iss').length !== 1 || params.get('iss') !== issuer))) throw new Error();

  stage('state');
  const claim = await env.SETUP_DB.prepare(
    "DELETE FROM admin_auth WHERE kind = 'login' AND digest = ? AND expires_at > ?")
    .bind(await digest(binding(env) + state + verifier), now).run();
  if (claim.meta.changes !== 1) throw new Error();

  // Workers は redirect: 'error' 非対応。転送先にはコードやシークレットを送らない。
  stage('token');
  const service = env.TERALAND;
  const send = service ? service.fetch.bind(service) : fetch;
  const token = await send(issuer + '/token', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      redirect_uri: env.ADMIN_ORIGIN + '/auth/callback',
      client_id: env.OIDC_CLIENT_ID, client_secret: env.OIDC_CLIENT_SECRET,
    }),
  });
  if (token.status !== 200) {
    if (token.status === 401) stage('client');
    if (token.status === 400) stage('grant');
    throw new Error();
  }
  const { id_token } = await token.json<{ id_token?: string }>();
  if (typeof id_token !== 'string' || id_token.length > 16384) throw new Error();
  stage('claims');
  const keys = service ? createRemoteJWKSet(new URL('/jwks', issuer), {
    timeoutDuration: 8000,
    [customFetch]: async (url, options) => {
      stage('jwks');
      const response = await service.fetch(url, options);
      if (response.status === 200) stage('claims');
      return response;
    },
  }) : publicKeys;
  const { payload } = await jwtVerify(id_token, keys, {
    issuer, audience: env.OIDC_CLIENT_ID, algorithms: ['RS256'], maxTokenAge: '5m', clockTolerance: 10,
    requiredClaims: ['exp', 'iat', 'sub', 'nonce'], currentDate: new Date(now),
  });
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (audiences.length !== 1 || audiences[0] !== env.OIDC_CLIENT_ID ||
      (payload.azp !== undefined && payload.azp !== env.OIDC_CLIENT_ID) ||
      payload.nonce !== await digest('nonce:' + verifier) ||
      typeof payload.sub !== 'string' || !payload.sub.trim()) throw new Error();
  return payload.sub;
}

export async function issueSession(env: AuthEnv, sub: string, response: Response, now: number) {
  if (!env.OIDC_ADMIN_SUB || sub !== env.OIDC_ADMIN_SUB) throw new Error();
  const id = random();
  await save(env, await digest(binding(env) + id), 'session', now, sessionSeconds);
  setCookie(response, sessionCookie, id, sessionSeconds);
  return clearLogin(response);
}

export async function authorize(request: Request, env: AuthEnv, now: number): Promise<AdminIdentity> {
  const id = cookie(request, sessionCookie);
  if (!id || !env.OIDC_ADMIN_SUB || !await env.SETUP_DB.prepare(
    "SELECT 1 FROM admin_auth WHERE kind = 'session' AND digest = ? AND expires_at > ?")
    .bind(await digest(binding(env) + id), now).first()) throw new Error();
  return { sub: env.OIDC_ADMIN_SUB };
}

export async function logout(request: Request, env: AuthEnv, response: Response) {
  const id = cookie(request, sessionCookie);
  if (id) await env.SETUP_DB.prepare("DELETE FROM admin_auth WHERE kind = 'session' AND digest = ?")
    .bind(await digest(binding(env) + id)).run();
  setCookie(response, sessionCookie, '', 0);
  return clearLogin(response);
}
