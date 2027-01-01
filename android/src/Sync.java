package app.terafleet.dpc;

import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class Sync {
    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("dpc", Context.MODE_PRIVATE);
    }

    static boolean registered(Context context) {
        SharedPreferences p = prefs(context);
        return p.contains("key") && !p.getBoolean("pending", false) && !p.getBoolean("unauthorized", false);
    }

    // Serialize manual and scheduled work, including the apply/report pair.
    // Return true only for errors that warrant scheduler backoff.
    static synchronized boolean run(Context context, String code) {
        if (Thread.currentThread().isInterrupted() || !Admin.ownsWorkProfile(context)) return false;
        SharedPreferences p = prefs(context);
        String key = p.getString("key", null);
        try {
            if (key != null && !code.isEmpty()) {
                try {
                    post("policy", key, "");
                    code = "";
                } catch (Unauthorized e) {
                    key = null;
                }
            }
            if (key == null) {
                if (code.isEmpty()) return false;
                byte[] random = new byte[32];
                new SecureRandom().nextBytes(random);
                StringBuilder hex = new StringBuilder();
                for (byte b : random) hex.append(String.format("%02x", b));
                key = hex.toString();
                if (!p.edit().remove("reported").remove("application").remove("status")
                        .putBoolean("pending", true).putString("key", key).commit()) throw new IOException();
            }
            if (!code.isEmpty()) {
                post("enroll", key, "code=" + code);
                p.edit().remove("pending").remove("unauthorized").apply();
                SyncJob.ensure(context);
            }
            JSONObject settings = new JSONObject(post("policy", key, ""));
            int version = settings.getInt("version");
            int blocked = settings.getInt("blocked");
            if (version < 1 || (blocked != 0 && blocked != 1)) throw new IOException();
            if (Thread.currentThread().isInterrupted() || !Admin.ownsWorkProfile(context)) return false;

            DevicePolicyManager policy = context.getSystemService(DevicePolicyManager.class);
            ComponentName admin = new ComponentName(context, Admin.class);
            boolean ok;
            try {
                policy.setScreenCaptureDisabled(admin, blocked == 1);
                ok = policy.getScreenCaptureDisabled(admin) == (blocked == 1);
            } catch (RuntimeException e) {
                ok = false;
            }
            p.edit().remove("pending").remove("unauthorized").putString("application",
                "設定 v" + version + " ・ " + (blocked == 1 ? "禁止" : "許可")
                + (ok ? "　適用済み" : "　適用失敗")).apply();
            post("report", key, "version=" + version + "&result=" + (ok ? "ok" : "failed"));
            p.edit().putLong("reported", System.currentTimeMillis())
                .putString("status", "同期完了").apply();
            return false;
        } catch (Unauthorized e) {
            p.edit().putBoolean("unauthorized", true)
                .putString("status", "認証できません。管理画面で登録状態を確認してください。").apply();
            SyncJob.cancel(context);
            return false;
        } catch (Exception e) {
            p.edit().putString("status", "同期未完了。通信を確認し、再同期してください。").apply();
            return true;
        }
    }

    private static final class Unauthorized extends IOException {
        private static final long serialVersionUID = 1L;
    }

    private static String post(String path, String key, String data) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection)new URL(Server.ORIGIN + "/dpc/" + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Authorization", "Bearer " + key);
            connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            connection.setDoOutput(true);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(data.getBytes(StandardCharsets.UTF_8));
            }
            if (connection.getResponseCode() == 401) throw new Unauthorized();
            if (connection.getResponseCode() != 200) throw new IOException();
            try (InputStream in = connection.getInputStream()) {
                java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
                int b;
                while ((b = in.read()) != -1) {
                    if (bytes.size() >= 1024) throw new IOException();
                    bytes.write(b);
                }
                return bytes.toString("UTF-8");
            }
        } finally {
            connection.disconnect();
        }
    }
}
