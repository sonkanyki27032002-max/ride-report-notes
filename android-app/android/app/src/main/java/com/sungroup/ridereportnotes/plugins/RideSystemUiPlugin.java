package com.sungroup.ridereportnotes.plugins;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RideSystemUi")
public class RideSystemUiPlugin extends Plugin {

    private static final String PREFS_NAME = "rrn_ui_prefs";
    private static final String KEY_THEME_MODE = "theme_mode";
    private static final int LIGHT_BG = Color.parseColor("#F8FAFC");
    private static final int LIGHT_BAR = Color.parseColor("#FFFFFF");
    private static final int DARK_BG = Color.parseColor("#0B1120");
    private static final int DARK_BAR = Color.parseColor("#0B1120");

    @PluginMethod
    public void getSavedTheme(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String mode = prefs.getString(KEY_THEME_MODE, "system");
        JSObject ret = new JSObject();
        ret.put("themeMode", mode);
        call.resolve(ret);
    }

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        String themeMode = call.getString("themeMode", "system");
        boolean isDark = Boolean.TRUE.equals(call.getBoolean("isDark", false));
        String statusHex = call.getString("statusBarColor", isDark ? "#0B1120" : "#FFFFFF");
        String navHex = call.getString("navigationBarColor", isDark ? "#0B1120" : "#FFFFFF");

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_THEME_MODE, themeMode).apply();

        Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
            return;
        }

        int statusColor = parseColorSafe(statusHex, isDark ? DARK_BAR : LIGHT_BAR);
        int navColor = parseColorSafe(navHex, isDark ? DARK_BAR : LIGHT_BAR);
        int bgColor = isDark ? DARK_BG : LIGHT_BG;

        activity.runOnUiThread(() -> {
            applyBarColors(activity, isDark, statusColor, navColor, bgColor);
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().setBackgroundColor(bgColor);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    public static void applySavedSystemUi(Activity activity, WebView webView) {
        if (activity == null) return;
        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String mode = prefs.getString(KEY_THEME_MODE, "system");
        boolean isDark;
        if ("dark".equals(mode)) {
            isDark = true;
        } else if ("light".equals(mode)) {
            isDark = false;
        } else {
            int nightFlags = activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            isDark = nightFlags == Configuration.UI_MODE_NIGHT_YES;
        }

        int barColor = isDark ? DARK_BAR : LIGHT_BAR;
        int bgColor = isDark ? DARK_BG : LIGHT_BG;
        applyBarColors(activity, isDark, barColor, barColor, bgColor);
        if (webView != null) {
            webView.setBackgroundColor(bgColor);
        }
    }

    private static void applyBarColors(
            Activity activity,
            boolean isDark,
            int statusBarColor,
            int navigationBarColor,
            int windowBgColor
    ) {
        Window window = activity.getWindow();
        if (window == null) return;

        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.setStatusBarColor(statusBarColor);
        window.setNavigationBarColor(navigationBarColor);
        window.setBackgroundDrawable(new ColorDrawable(windowBgColor));

        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(window, decorView);
        controller.setAppearanceLightStatusBars(!isDark);
        controller.setAppearanceLightNavigationBars(!isDark);
    }

    private static int parseColorSafe(String hex, int fallback) {
        try {
            return Color.parseColor(hex);
        } catch (Exception e) {
            return fallback;
        }
    }
}
