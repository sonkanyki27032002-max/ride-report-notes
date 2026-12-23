package com.sungroup.ridereportnotes;

import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;

import androidx.annotation.NonNull;
import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;
import com.sungroup.ridereportnotes.plugins.RideAppUpdatePlugin;
import com.sungroup.ridereportnotes.plugins.RideBackupPlugin;
import com.sungroup.ridereportnotes.plugins.RideDriveAuthPlugin;
import com.sungroup.ridereportnotes.plugins.RideLanSharePlugin;
import com.sungroup.ridereportnotes.plugins.RideMediaPlugin;
import com.sungroup.ridereportnotes.plugins.RideStoragePlugin;
import com.sungroup.ridereportnotes.plugins.RideSystemUiPlugin;

public class MainActivity extends BridgeActivity {

    private String lastHandledRedirectUri = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(RideStoragePlugin.class);
        registerPlugin(RideMediaPlugin.class);
        registerPlugin(RideBackupPlugin.class);
        registerPlugin(RideDriveAuthPlugin.class);
        registerPlugin(RideSystemUiPlugin.class);
        registerPlugin(RideLanSharePlugin.class);
        registerPlugin(RideAppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        RideSystemUiPlugin.applySavedSystemUi(this, getBridge() != null ? getBridge().getWebView() : null);
        handleDeepLink(getIntent());
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        RideSystemUiPlugin.applySavedSystemUi(this, getBridge() != null ? getBridge().getWebView() : null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLink(intent);
    }

    private void handleDeepLink(Intent intent) {
        if (intent != null && intent.getData() != null) {
            Uri data = intent.getData();
            String uriStr = data.toString();
            if (uriStr.equals(lastHandledRedirectUri)) {
                return;
            }
            String scheme = data.getScheme();
            if (scheme != null && (scheme.startsWith("com.googleusercontent.apps.")
                    || "com.sungroup.ridereportnotes".equals(scheme))) {
                lastHandledRedirectUri = uriStr;
                RideDriveAuthPlugin.handleOAuthRedirectIntent(intent);
            }
        }
    }
}
