package dev.netscope.helper;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ProxyInfo;
import android.net.VpnService;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.channels.DatagramChannel;
import java.nio.channels.SocketChannel;

/**
 * A VPN for the chosen apps only. It gives them an HTTP proxy, and hands the connections of apps that ignore the proxy
 * to the relay. IPv6 is left out, so that apps use IPv4, which the relay understands.
 */
public class ProxyService extends VpnService implements Relay.Shield {
    private Relay relay;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        end();
        try {
            // Always this device: the port is an adb tunnel to the computer.
            int port = intent.getIntExtra("port", 0);
            Builder builder = new Builder()
                    .setSession("NetScope")
                    .addAddress("10.111.222.1", 32)
                    .addRoute("0.0.0.0", 0)
                    .setMtu(Relay.MTU)
                    .setBlocking(true)
                    .setMetered(false)
                    .setHttpProxy(ProxyInfo.buildDirectProxy("127.0.0.1", port));
            for (String app : intent.getStringExtra("apps").split(",")) builder.addAllowedApplication(app);
            ParcelFileDescriptor tunnel = builder.establish();
            if (tunnel != null) {
                Relay next = new Relay(new ParcelFileDescriptor.AutoCloseInputStream(tunnel), new FileOutputStream(tunnel.getFileDescriptor()), port, this);
                new Thread(next::readPackets, "packets").start();
                new Thread(next, "relay").start();
                relay = next;
            }
        } catch (PackageManager.NameNotFoundException | IOException | RuntimeException e) {
            Log.e("NetScope", "Could not start", e);
        }
        if (relay == null) stopSelf();
        return START_NOT_STICKY;
    }

    private void end() {
        if (relay != null) relay.stop();
        relay = null;
    }

    @Override
    public void onDestroy() { end(); super.onDestroy(); }

    @Override
    public void protect(SocketChannel c) { protect(c.socket()); }

    @Override
    public void protect(DatagramChannel c) { protect(c.socket()); }
}
