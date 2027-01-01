package app.terafleet.dpc;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class Upgrade extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) SyncJob.ensure(context);
    }
}
