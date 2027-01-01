package app.terafleet.dpc;

import android.app.Activity;
import android.os.Bundle;

public final class Compliance extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(Admin.enable(this) ? RESULT_OK : RESULT_CANCELED);
        finish();
    }
}
