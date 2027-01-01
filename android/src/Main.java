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
        panel.setPadding(pad, 3 * pad, pad, 3 * pad);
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
            status.setLineSpacing(0, 1.25f);
            input = new EditText(this);
            input.setHint("登録コード（初回のみ）");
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
            status.setText("仕事用プロファイルを追加します。仕事用のスクリーンショットを管理できます。"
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

    private boolean busy;
    private final SharedPreferences.OnSharedPreferenceChangeListener listener =
        (prefs, key) -> render();

    @Override protected void onResume() {
        super.onResume();
        if (input == null) return;
        Sync.prefs(this).registerOnSharedPreferenceChangeListener(listener);
        render();
    }

    @Override protected void onPause() {
        if (input != null) Sync.prefs(this).unregisterOnSharedPreferenceChangeListener(listener);
        super.onPause();
    }

    private void render() {
        if (!Admin.ownsWorkProfile(this)) {
            status.setText("仕事用プロファイルの管理権限がありません。");
            action.setEnabled(false);
            return;
        }
        SharedPreferences prefs = Sync.prefs(this);
        boolean registered = Sync.registered(this);
        input.setVisibility(registered ? android.view.View.GONE : android.view.View.VISIBLE);
        action.setText(busy ? "同期中…" : registered ? "今すぐ同期" : "登録・同期");
        action.setEnabled(!busy);
        input.setEnabled(!busy);
        long last = prefs.getLong("reported", 0);
        String time = last == 0 ? "記録なし" :
            java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(last));
        String schedule = registered ? (SyncJob.ensure(this)
            ? "自動同期　約15分ごと（通信・省電力設定により遅延）"
            : "自動同期を設定できません。手動で同期してください。") : "";
        status.setText("仕事用プロファイル ・ " + (registered ? "登録情報あり" : "登録を確認してください")
            + "\n" + Server.ORIGIN + "\n\nスクリーンショット（仕事用のみ）\n"
            + prefs.getString("application", "未確認") + "\n\n最終同期（報告完了）\n" + time
            + "\n" + prefs.getString("status", registered ? "次回同期で状態を確認します。" : "管理画面でコードを発行してください。")
            + "\n\n" + schedule + "\n");
    }

    private void startSync() {
        String code = input.getText().toString().trim();
        if (!code.isEmpty() && !code.matches("[a-f0-9]{32}")) {
            input.setError("半角の 0〜9、a〜f で32文字です。");
            return;
        }
        if (code.isEmpty() && !Sync.prefs(this).contains("key")) {
            input.setError("登録コードを入力してください。");
            return;
        }
        input.setText("");
        busy = true;
        render();
        new Thread(() -> {
            Sync.run(getApplicationContext(), code);
            SyncJob.ensure(getApplicationContext());
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                busy = false;
                render();
            });
        }).start();
    }
}
