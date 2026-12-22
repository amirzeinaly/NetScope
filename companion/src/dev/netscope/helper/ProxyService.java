package dev.netscope.helper;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ProxyInfo;
import android.net.VpnService;
import android.os.ParcelFileDescriptor;
import android.system.OsConstants;
import android.util.Log;

/**
 * A VPN that carries no packets: it only gives the chosen apps an HTTP proxy.
 * Its single route leads nowhere, so all other traffic keeps using the normal network.
 */
public class ProxyService extends VpnService {
    private ParcelFileDescriptor tunnel;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            Builder builder = new Builder()
                    .setSession("NetScope")
                    .addAddress("10.111.222.1", 32)
                    .addRoute("10.111.222.2", 32)
                    // A family without an address would otherwise be blocked for these apps.
                    .allowFamily(OsConstants.AF_INET)
                    .allowFamily(OsConstants.AF_INET6)
                    .setMetered(false)
                    // Always this device: the port is an adb tunnel to the computer.
                    .setHttpProxy(ProxyInfo.buildDirectProxy("127.0.0.1", intent.getIntExtra("port", 0)));
            for (String app : intent.getStringExtra("apps").split(",")) builder.addAllowedApplication(app);
            tunnel = builder.establish();
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            Log.e("NetScope", "Could not start", e);
        }
        if (tunnel == null) stopSelf();
        return START_NOT_STICKY;
    }
}
