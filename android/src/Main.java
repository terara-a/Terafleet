package app.terafleet.dpc;

import android.app.Activity;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.UserManager;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class Main extends Activity {
    private DevicePolicyManager policy;
    private ComponentName admin;
    private TextView status;
    private Button action;
    private EditText input;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        policy = getSystemService(DevicePolicyManager.class);
        admin = new ComponentName(this, Admin.class);
        ScrollView scroll = new ScrollView(this);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(24 * getResources().getDisplayMetrics().density);
        panel.setPadding(pad, 3 * pad, pad, pad);
        scroll.addView(panel);
        setContentView(scroll);
        TextView title = new TextView(this);
        title.setText("Terafleet");
        title.setTextSize(26);
        panel.addView(title);
        status = new TextView(this);
        status.setTextSize(17);
        panel.addView(status);
        action = new Button(this);

        if (Admin.ownsWorkProfile(this)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            status.setText("仕事用の画面キャプチャ制限を同期し、適用結果を報告します。\n" + Server.ORIGIN);
            input = new EditText(this);
            input.setHint("初回のみ登録コードを入力");
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            input.setSaveEnabled(false);
            input.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
            panel.addView(input);
            action.setText("登録・同期");
            action.setOnClickListener(v -> startSync());
        } else {
            String provision = DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE;
            if (getSystemService(UserManager.class).isManagedProfile()
                    || !policy.isProvisioningAllowed(provision)) {
                status.setText("この環境では仕事用プロファイルを追加できません。");
                return;
            }
            status.setText("仕事用プロファイルを追加します。仕事用の画面キャプチャを管理できます。"
                + "完了後はかばんマーク付きの Terafleet を開いてください。");
            action.setText("Android の設定に進む");
            action.setOnClickListener(v -> {
                try {
                    startActivityForResult(new Intent(provision).putExtra(
                        DevicePolicyManager.EXTRA_PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME, admin), 1);
                } catch (RuntimeException e) {
                    status.setText("登録画面を開けません。端末の対応状況を確認してください。");
                }
            });
        }
        panel.addView(action);
    }

    private void startSync() {
        String code = input.getText().toString().trim();
        if (!code.isEmpty() && !code.matches("[a-f0-9]{32}")) {
            status.setText("登録コードは半角英数字 32 文字です。");
            return;
        }
        input.setText("");
        action.setEnabled(false);
        status.setText("同期中…");
        new Thread(() -> {
            String text;
            try {
                text = sync(code);
            } catch (Exception e) {
                text = "同期または報告が未完了です。通信と登録状態を確認して再同期してください。";
            }
            String result = text;
            runOnUiThread(() -> {
                status.setText(result);
                action.setEnabled(true);
            });
        }).start();
    }

    private String sync(String code) throws Exception {
        synchronized (Main.class) {
            if (!Admin.ownsWorkProfile(this)) return "管理権限がありません。";
            SharedPreferences prefs = getSharedPreferences("dpc", MODE_PRIVATE);
            String key = prefs.getString("key", null);
            // Retain a working credential on accidental re-entry. Rotate after revocation.
            if (key != null && !code.isEmpty()) {
                try {
                    post("policy", key, "");
                    return "登録済みです。コード欄を空にして同期してください。";
                } catch (Unauthorized e) {
                    key = null;
                }
            }
            if (key == null) {
                if (code.isEmpty()) return "管理画面で登録コードを発行してください。";
                byte[] random = new byte[32];
                new SecureRandom().nextBytes(random);
                StringBuilder hex = new StringBuilder();
                for (byte b : random) hex.append(String.format("%02x", b));
                key = hex.toString();
                if (!prefs.edit().putString("key", key).commit()) throw new IOException();
            }
            if (!code.isEmpty()) post("enroll", key, "code=" + code);
            JSONObject settings = new JSONObject(post("policy", key, ""));
            int version = settings.getInt("version");
            int blocked = settings.getInt("blocked");
            if (version < 1 || (blocked != 0 && blocked != 1)) throw new IOException();
            boolean ok;
            try {
                if (!Admin.ownsWorkProfile(this)) return "管理権限がありません。";
                policy.setScreenCaptureDisabled(admin, blocked == 1);
                ok = policy.getScreenCaptureDisabled(admin) == (blocked == 1);
            } catch (RuntimeException e) {
                ok = false;
            }
            post("report", key, "version=" + version + "&result=" + (ok ? "ok" : "failed"));
            return "設定 v" + version + (ok ? " 適用済み。画面キャプチャ制限：" + (blocked == 1 ? "有効" : "無効") : " 適用失敗");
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
