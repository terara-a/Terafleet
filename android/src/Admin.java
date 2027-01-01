package app.terafleet.dpc;

import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.UserManager;

public final class Admin extends DeviceAdminReceiver {
    static boolean ownsWorkProfile(Context context) {
        DevicePolicyManager policy = context.getSystemService(DevicePolicyManager.class);
        return context.getSystemService(UserManager.class).isManagedProfile()
            && policy.isProfileOwnerApp(context.getPackageName())
            && !policy.isOrganizationOwnedDeviceWithManagedProfile();
    }

    static boolean enable(Context context) {
        if (!ownsWorkProfile(context)) return false;
        context.getSystemService(DevicePolicyManager.class)
            .setProfileEnabled(new ComponentName(context, Admin.class));
        return true;
    }

    @Override public void onProfileProvisioningComplete(Context context, Intent intent) {
        enable(context);
    }
}
