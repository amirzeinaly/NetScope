package dev.netscope.helper;

import android.app.Activity;
import android.content.Intent;
import android.net.VpnService;
import android.os.Bundle;

/** Asks for the VPN consent when needed, then starts the service with the extras adb passed in. */
public class StartActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent consent = VpnService.prepare(this);
        if (consent == null) {
            startProxy();
        } else if (state == null) {
            startActivityForResult(consent, 0);
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (result == RESULT_OK) startProxy();
        else finish();
    }

    private void startProxy() {
        startService(new Intent(this, ProxyService.class).putExtras(getIntent()));
        finish();
    }
}
