package com.sungroup.ridereportnotes.plugins;

import android.accounts.Account;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.browser.customtabs.CustomTabsIntent;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.auth.api.signin.GoogleSignInStatusCodes;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Secure Android Google Drive OAuth 2.0 & Streaming Transfer plugin.
 *
 * Security & Reliability Guarantees:
 * - Uses official Android OAuth 2.0 Client ID (bound to Package Name + Signing SHA-1)
 * - ZERO Client Secret embedded anywhere in APK or source code
 * - ZERO plaintext tokens in LocalStorage — encrypted via AndroidKeyStore AES-256-GCM
 * - Minimal least-privilege OAuth scopes: drive.file, userinfo.profile, userinfo.email
 * - Primary auth: Google Play Services Identity.getAuthorizationClient (native Android UI)
 * - Fallback auth: Chrome Custom Tabs OAuth 2.0 PKCE (S256 + state nonce + reversed Client ID URI)
 * - Automatic silent token refresh (Play Services setAccount / PKCE refresh_token) so user does NOT re-login while authorized
 * - Streaming disk-to-Drive upload/download with automatic 401 refresh-and-retry
 * - Strict non-overwrite upload (always creates new timestamped files on Drive; never overwrites or deletes existing files)
 */
@CapacitorPlugin(name = "RideDriveAuth")
public class RideDriveAuthPlugin extends Plugin {

    private static final String TAG = "RideDriveAuth";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "rrn_drive_aes_gcm_key_v1";
    private static final String PREFS_NAME = "rrn_secure_drive_auth";

    private static final String KEY_ENC_TOKEN = "enc_token";
    private static final String KEY_ENC_REFRESH_TOKEN = "enc_refresh_token";
    private static final String KEY_TOKEN_EXPIRY = "token_expiry";
    private static final String KEY_ENC_USER = "enc_user";
    private static final String KEY_AUTH_METHOD = "auth_method";
    private static final String KEY_GRANTED_SCOPES = "granted_scopes";
    private static final String KEY_CUSTOM_CLIENT_ID = "custom_android_client_id";
    private static final String KEY_PKCE_VERIFIER = "pending_pkce_verifier";
    private static final String KEY_PKCE_STATE = "pending_pkce_state";
    private static final String KEY_PKCE_CLIENT_ID = "pending_pkce_client_id";
    private static final String KEY_PKCE_REDIRECT_URI = "pending_pkce_redirect_uri";
    private static final String KEY_PKCE_TS = "pending_pkce_ts";

    /** Official Android OAuth 2.0 Client ID (public identifier, NOT a secret) */
    private static final String DEFAULT_ANDROID_CLIENT_ID =
            "182926987961-p28rndtdo6lj51ihb100f14b8p3927tp.apps.googleusercontent.com";

    private static final String SCOPE_DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";
    private static final String SCOPE_PROFILE = "https://www.googleapis.com/auth/userinfo.profile";
    private static final String SCOPE_EMAIL = "https://www.googleapis.com/auth/userinfo.email";
    private static final String PLAY_SCOPE_PROFILE = "profile";
    private static final String PLAY_SCOPE_EMAIL = "email";

    private static final long TOKEN_REFRESH_BUFFER_MS = 120_000L;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Object tokenLock = new Object();
    private static volatile RideDriveAuthPlugin activeInstance;
    private static volatile Uri deferredRedirectUri;

    private PluginCall pendingPkceCall;
    private String pendingPkceVerifier;
    private String pendingPkceClientId;
    private String pendingPkceRedirectUri;
    private String pendingPkceState;
    private String pendingPkceFallbackReason;
    private long pkceLaunchedAtMs = 0L;
    private PluginCall pendingPlayServicesCall;
    private PluginCall pendingGoogleSignInCall;
    private GoogleSignInAccount pendingRecoverAccount;
    private ActivityResultLauncher<IntentSenderRequest> playAuthLauncher;
    private ActivityResultLauncher<Intent> googleSignInLauncher;
    private ActivityResultLauncher<Intent> googleAuthRecoverLauncher;

    @Override
    public void load() {
        activeInstance = this;
        if (getActivity() != null) {
            playAuthLauncher = getActivity().getActivityResultRegistry().register(
                    "rrn_google_drive_play_auth",
                    new ActivityResultContracts.StartIntentSenderForResult(),
                    this::handlePlayServicesAuthResult
            );
            googleSignInLauncher = getActivity().getActivityResultRegistry().register(
                    "rrn_google_signin_drive",
                    new ActivityResultContracts.StartActivityForResult(),
                    this::handleGoogleSignInActivityResult
            );
            googleAuthRecoverLauncher = getActivity().getActivityResultRegistry().register(
                    "rrn_google_auth_recover",
                    new ActivityResultContracts.StartActivityForResult(),
                    this::handleGoogleAuthRecoverResult
            );
        }
        Uri deferred = deferredRedirectUri;
        if (deferred != null) {
            deferredRedirectUri = null;
            onPkceRedirectUri(deferred);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        // If user closed Chrome Custom Tabs without completing OAuth redirect, reject pendingPkceCall
        // after a grace window so the UI never hangs permanently in isBusy=true.
        final PluginCall waitingCall = pendingPkceCall;
        final long launchedAt = pkceLaunchedAtMs;
        if (waitingCall != null && launchedAt > 0L) {
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                if (pendingPkceCall == waitingCall && pkceLaunchedAtMs == launchedAt) {
                    String fallbackNote = pendingPkceFallbackReason;
                    clearPendingPkce();
                    String prefix = (fallbackNote != null && !fallbackNote.isEmpty())
                            ? "Google Sign-In Native báo " + fallbackNote + "; ứng dụng đã tự chuyển sang Trình duyệt (OAuth PKCE) nhưng "
                            : "Phiên đăng nhập trình duyệt (OAuth PKCE) ";
                    waitingCall.reject(
                            prefix
                                    + "đã bị đóng hoặc Google chưa chuyển hướng về ứng dụng. "
                                    + "Hãy kiểm tra trên Google Cloud Console (Project ride-report-notes): "
                                    + "(1) Đã thêm SHA-1 thực tế " + getAppSigningSha1() + " cho package " + getContext().getPackageName() + ", "
                                    + "(2) Đã bật 'Enable custom URI scheme' trong Android OAuth Client, và "
                                    + "(3) Email Gmail của bạn có trong mục Test users."
                    );
                }
            }, 3500);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        if (playAuthLauncher != null) {
            try {
                playAuthLauncher.unregister();
            } catch (Exception ignored) {
            }
            playAuthLauncher = null;
        }
        if (googleSignInLauncher != null) {
            try {
                googleSignInLauncher.unregister();
            } catch (Exception ignored) {
            }
            googleSignInLauncher = null;
        }
        if (googleAuthRecoverLauncher != null) {
            try {
                googleAuthRecoverLauncher.unregister();
            } catch (Exception ignored) {
            }
            googleAuthRecoverLauncher = null;
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    public static void handleOAuthRedirectIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        RideDriveAuthPlugin inst = activeInstance;
        if (inst != null) {
            inst.onPkceRedirectUri(intent.getData());
        } else {
            deferredRedirectUri = intent.getData();
        }
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private String getActiveClientId() {
        String custom = prefs().getString(KEY_CUSTOM_CLIENT_ID, "").trim();
        return custom.isEmpty() ? DEFAULT_ANDROID_CLIENT_ID : custom;
    }

    private String buildReversedRedirectUri(String clientId) {
        String cid = (clientId == null || clientId.trim().isEmpty())
                ? DEFAULT_ANDROID_CLIENT_ID
                : clientId.trim();
        String suffix = ".apps.googleusercontent.com";
        String prefix = cid.toLowerCase(Locale.US).endsWith(suffix)
                ? cid.substring(0, cid.length() - suffix.length())
                : cid;
        return "com.googleusercontent.apps." + prefix + ":/oauth2redirect";
    }

    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception ignored) {
            return true;
        }
    }

    private List<String> getSavedGrantedScopes() {
        String raw = prefs().getString(KEY_GRANTED_SCOPES, "");
        List<String> out = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) {
            return out;
        }
        for (String s : raw.split(" ")) {
            if (!s.trim().isEmpty()) out.add(s.trim());
        }
        return out;
    }

    @PluginMethod
    public void getAuthStatus(PluginCall call) {
        boolean attemptSilentRefresh = Boolean.TRUE.equals(call.getBoolean("silentRefresh", true));
        executor.execute(() -> {
            String activeClientId = getActiveClientId();
            String redirectUri = buildReversedRedirectUri(activeClientId);
            String sha1 = getAppSigningSha1();
            String pkg = getContext().getPackageName();

            try {
                String userJson = decryptFromPrefs(KEY_ENC_USER);
                String authMethod = prefs().getString(KEY_AUTH_METHOD, "");
                boolean hasSavedSession = userJson != null && !userJson.isEmpty() && !authMethod.isEmpty();

                String token = decryptFromPrefs(KEY_ENC_TOKEN);
                long expiry = prefs().getLong(KEY_TOKEN_EXPIRY, 0L);
                boolean tokenFresh = token != null && !token.isEmpty()
                        && (expiry == 0L || System.currentTimeMillis() < expiry - TOKEN_REFRESH_BUFFER_MS);

                boolean needsReauth = false;
                if (hasSavedSession && !tokenFresh && attemptSilentRefresh && isNetworkConnected()) {
                    String refreshed = getValidAccessTokenInternal(true);
                    if (refreshed != null && !refreshed.isEmpty()) {
                        tokenFresh = true;
                        expiry = prefs().getLong(KEY_TOKEN_EXPIRY, 0L);
                    } else {
                        // Online silent refresh failed (e.g., user revoked consent)
                        needsReauth = true;
                    }
                }

                // Connected if token is fresh, OR offline with remembered session ready for silent refresh when online
                boolean connected = hasSavedSession && (tokenFresh || (!isNetworkConnected() && !needsReauth));

                JSObject ret = new JSObject();
                ret.put("isConnected", connected);
                ret.put("hasSavedSession", hasSavedSession);
                ret.put("tokenExpired", !tokenFresh);
                ret.put("needsReauth", needsReauth);
                ret.put("authMethod", authMethod.isEmpty() ? JSONObject.NULL : authMethod);
                ret.put("user", connected ? JSObject.fromJSONObject(new JSONObject(userJson)) : JSONObject.NULL);
                ret.put("clientId", activeClientId);
                ret.put("defaultClientId", DEFAULT_ANDROID_CLIENT_ID);
                ret.put("redirectUri", redirectUri);
                ret.put("appSha1", sha1);
                ret.put("packageName", pkg);
                ret.put("expiresAt", expiry);
                ret.put("grantedScopes", new JSArray(getSavedGrantedScopes()));
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("isConnected", false);
                ret.put("hasSavedSession", false);
                ret.put("tokenExpired", true);
                ret.put("needsReauth", false);
                ret.put("authMethod", JSONObject.NULL);
                ret.put("user", JSONObject.NULL);
                ret.put("clientId", activeClientId);
                ret.put("defaultClientId", DEFAULT_ANDROID_CLIENT_ID);
                ret.put("redirectUri", redirectUri);
                ret.put("appSha1", sha1);
                ret.put("packageName", pkg);
                ret.put("expiresAt", 0);
                ret.put("grantedScopes", new JSArray());
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void setCustomClientId(PluginCall call) {
        String cid = call.getString("clientId", "").trim();
        // Reset to built-in official Android OAuth Client ID if empty or equal to default
        if (cid.isEmpty() || cid.equals(DEFAULT_ANDROID_CLIENT_ID)) {
            prefs().edit().remove(KEY_CUSTOM_CLIENT_ID).apply();
        } else {
            prefs().edit().putString(KEY_CUSTOM_CLIENT_ID, cid).apply();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("clientId", getActiveClientId());
        ret.put("redirectUri", buildReversedRedirectUri(getActiveClientId()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getAccessToken(PluginCall call) {
        boolean forceRefresh = Boolean.TRUE.equals(call.getBoolean("forceRefresh", false));
        executor.execute(() -> {
            try {
                String token = getValidAccessTokenInternal(forceRefresh);
                long expiry = prefs().getLong(KEY_TOKEN_EXPIRY, 0L);
                boolean valid = token != null && !token.isEmpty();
                JSObject ret = new JSObject();
                ret.put("accessToken", valid ? token : JSONObject.NULL);
                ret.put("expired", !valid);
                ret.put("expiresAt", valid ? expiry : 0L);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("accessToken", JSONObject.NULL);
                ret.put("expired", true);
                ret.put("expiresAt", 0L);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        String method = call.getString("method", "google_signin");
        if (method == null || method.trim().isEmpty()) {
            method = "google_signin";
        }
        String customCid = call.getString("clientId", "").trim();
        if (!customCid.isEmpty() && !customCid.equals(DEFAULT_ANDROID_CLIENT_ID)) {
            prefs().edit().putString(KEY_CUSTOM_CLIENT_ID, customCid).apply();
        }
        String activeClientId = customCid.isEmpty() ? getActiveClientId() : customCid;

        if ("custom_tabs_pkce".equalsIgnoreCase(method)) {
            startCustomTabsPkceSignIn(call, activeClientId, null);
            return;
        }

        // Primary native Android flow: battle-tested GoogleSignInClient + GoogleAuthUtil.getToken()
        // Bypasses Identity.getAuthorizationClient() Status Code 8 (INTERNAL_ERROR) bug,
        // uses ZERO Client Secret, and cleanly distinguishes 8/10/7/12501 with automatic PKCE fallback!
        startGoogleSignInPrimary(call, activeClientId);
    }

    private GoogleSignInClient buildGoogleSignInClient(Context ctx) {
        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                .requestEmail()
                .requestProfile()
                .requestScopes(new Scope(SCOPE_DRIVE_FILE))
                .build();
        return GoogleSignIn.getClient(ctx, gso);
    }

    private void startGoogleSignInPrimary(PluginCall call, String activeClientId) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android Activity chưa sẵn sàng để đăng nhập Google.");
            return;
        }
        if (!isNetworkConnected()) {
            call.reject("Không có kết nối Internet (NETWORK_ERROR). Vui lòng bật Wifi hoặc 4G và thử lại.");
            return;
        }
        int gmsStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity);
        Log.i(TAG, "Starting Tier-1 GoogleSignIn. gmsStatus=" + gmsStatus
                + " pkg=" + getContext().getPackageName()
                + " sha1=" + getAppSigningSha1());
        if (gmsStatus != ConnectionResult.SUCCESS) {
            Log.w(TAG, "Play Services unavailable (code=" + gmsStatus + "), falling back to Custom Tabs PKCE.");
            startCustomTabsPkceSignIn(call, activeClientId, "Google Play Services không khả dụng (Mã " + gmsStatus + ")");
            return;
        }

        try {
            if (googleSignInLauncher == null) {
                googleSignInLauncher = getActivity().getActivityResultRegistry().register(
                        "rrn_google_signin_drive",
                        new ActivityResultContracts.StartActivityForResult(),
                        this::handleGoogleSignInActivityResult
                );
            }
            if (googleAuthRecoverLauncher == null) {
                googleAuthRecoverLauncher = getActivity().getActivityResultRegistry().register(
                        "rrn_google_auth_recover",
                        new ActivityResultContracts.StartActivityForResult(),
                        this::handleGoogleAuthRecoverResult
                );
            }

            GoogleSignInClient signInClient = buildGoogleSignInClient(activity);
            // Sign out cached local account selection best-effort so the native Account Picker ALWAYS lets user pick account
            signInClient.signOut().addOnCompleteListener(activity, t -> {
                try {
                    pendingGoogleSignInCall = call;
                    getBridge().saveCall(call);
                    googleSignInLauncher.launch(signInClient.getSignInIntent());
                } catch (Exception launchEx) {
                    pendingGoogleSignInCall = null;
                    Log.w(TAG, "GoogleSignIn intent launch failed: " + launchEx.getMessage());
                    startCustomTabsPkceSignIn(call, activeClientId, "Không thể mở Google Sign-In Native");
                }
            });
        } catch (Exception e) {
            Log.e(TAG, "startGoogleSignInPrimary exception: " + e.getMessage());
            startCustomTabsPkceSignIn(call, activeClientId, "Lỗi khởi tạo Google Sign-In Native: " + e.getMessage());
        }
    }

    private void handleGoogleSignInActivityResult(ActivityResult result) {
        PluginCall call = pendingGoogleSignInCall;
        pendingGoogleSignInCall = null;
        if (call == null) return;

        Intent data = result.getData();
        if (data == null) {
            if (result.getResultCode() == Activity.RESULT_CANCELED) {
                call.reject("Người dùng đã hủy chọn tài khoản Google (SIGN_IN_CANCELLED).");
            } else {
                call.reject("Google Sign-In không trả về dữ liệu xác thực.");
            }
            return;
        }

        try {
            Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(data);
            GoogleSignInAccount account = task.getResult(ApiException.class);
            if (account == null || account.getAccount() == null) {
                call.reject("Không đọc được tài khoản Google đã chọn. Vui lòng thử lại.");
                return;
            }
            Log.i(TAG, "GoogleSignIn account selected cleanly; requesting OAuth2 drive.file token via GoogleAuthUtil.");
            fetchGoogleAuthUtilTokenForAccount(call, account, true);
        } catch (ApiException apiEx) {
            int code = apiEx.getStatusCode();
            Log.w(TAG, "GoogleSignIn ApiException statusCode=" + code
                    + " pkg=" + getContext().getPackageName()
                    + " sha1=" + getAppSigningSha1());

            if (code == GoogleSignInStatusCodes.SIGN_IN_CANCELLED || code == CommonStatusCodes.CANCELED) {
                call.reject("Người dùng đã hủy đăng nhập Google (SIGN_IN_CANCELLED - Mã " + code + ").");
                return;
            }
            if (code == CommonStatusCodes.NETWORK_ERROR) {
                call.reject("Lỗi mạng khi kết nối Google Sign-In (NETWORK_ERROR - Mã 7). Vui lòng kiểm tra Wifi/4G và thử lại.");
                return;
            }
            if (code == CommonStatusCodes.DEVELOPER_ERROR
                    || code == CommonStatusCodes.INTERNAL_ERROR
                    || code == GoogleSignInStatusCodes.SIGN_IN_FAILED) {
                // Automatic self-healing fallback to Chrome Custom Tabs OAuth 2.0 PKCE (ZERO Client Secret!)
                String nativeSummary = describeNativeStatusCode(code);
                Log.w(TAG, "Native GoogleSignIn returned " + nativeSummary + "; auto-falling back to Chrome Custom Tabs PKCE.");
                startCustomTabsPkceSignIn(call, getActiveClientId(), nativeSummary);
                return;
            }
            call.reject(formatPlayServicesError(apiEx), apiEx);
        } catch (Exception e) {
            call.reject("Lỗi xử lý kết quả Google Sign-In: " + e.getMessage(), e);
        }
    }

    private void fetchGoogleAuthUtilTokenForAccount(
            PluginCall call,
            GoogleSignInAccount account,
            boolean allowRecovery
    ) {
        executor.execute(() -> {
            try {
                Account androidAccount = account.getAccount();
                if (androidAccount == null) {
                    call.reject("Tài khoản Google không hợp lệ trên thiết bị.");
                    return;
                }
                String scopeStr = "oauth2:" + SCOPE_DRIVE_FILE;
                String accessToken = GoogleAuthUtil.getToken(getContext(), androidAccount, scopeStr);
                if (accessToken == null || accessToken.isEmpty()) {
                    call.reject("Google không trả về Access Token hợp lệ.");
                    return;
                }
                List<String> grantedScopes = Arrays.asList(SCOPE_DRIVE_FILE, SCOPE_PROFILE, SCOPE_EMAIL);
                completeWithAccessToken(call, accessToken, null, 3600L, "google_signin", grantedScopes, account);
            } catch (UserRecoverableAuthException recoverable) {
                Intent recoverIntent = recoverable.getIntent();
                Activity act = getActivity();
                if (allowRecovery && recoverIntent != null && act != null && googleAuthRecoverLauncher != null) {
                    act.runOnUiThread(() -> {
                        try {
                            pendingGoogleSignInCall = call;
                            pendingRecoverAccount = account;
                            getBridge().saveCall(call);
                            googleAuthRecoverLauncher.launch(recoverIntent);
                        } catch (Exception launchEx) {
                            pendingGoogleSignInCall = null;
                            pendingRecoverAccount = null;
                            call.reject("Không thể mở màn hình cấp quyền Google Drive: " + launchEx.getMessage(), launchEx);
                        }
                    });
                } else {
                    call.reject("Tài khoản cần cấp quyền Google Drive (drive.file). Vui lòng thử đăng nhập lại và chọn Cho phép.");
                }
            } catch (Exception e) {
                Log.w(TAG, "GoogleAuthUtil.getToken failed: " + e.getMessage());
                if (getActivity() != null) {
                    getActivity().runOnUiThread(() ->
                            startCustomTabsPkceSignIn(call, getActiveClientId(), "GoogleAuthUtil thất bại: " + e.getMessage())
                    );
                } else {
                    call.reject("Không thể lấy Access Token Google Drive: " + e.getMessage(), e);
                }
            }
        });
    }

    private void handleGoogleAuthRecoverResult(ActivityResult result) {
        PluginCall call = pendingGoogleSignInCall;
        GoogleSignInAccount account = pendingRecoverAccount;
        pendingGoogleSignInCall = null;
        pendingRecoverAccount = null;
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK || account == null) {
            call.reject("Người dùng đã hủy cấp quyền truy cập Google Drive (SIGN_IN_CANCELLED).");
            return;
        }
        fetchGoogleAuthUtilTokenForAccount(call, account, false);
    }

    private String describeNativeStatusCode(int code) {
        switch (code) {
            case CommonStatusCodes.INTERNAL_ERROR:
                return "INTERNAL_ERROR (Mã 8)";
            case CommonStatusCodes.DEVELOPER_ERROR:
                return "DEVELOPER_ERROR (Mã 10 — SHA-1 APK " + getAppSigningSha1() + " chưa khớp Google Cloud Android OAuth Client)";
            case CommonStatusCodes.NETWORK_ERROR:
                return "NETWORK_ERROR (Mã 7)";
            case GoogleSignInStatusCodes.SIGN_IN_CANCELLED:
            case CommonStatusCodes.CANCELED:
                return "SIGN_IN_CANCELLED (Mã " + code + ")";
            case GoogleSignInStatusCodes.SIGN_IN_FAILED:
                return "SIGN_IN_FAILED (Mã 12500 — Kiểm tra OAuth Consent Screen / Test users / SHA-1)";
            default:
                return "Play Services Mã " + code;
        }
    }

    private void startPlayServicesSignIn(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android Activity chưa sẵn sàng để đăng nhập Google.");
            return;
        }
        try {
            // Check Google Play Services availability first; if missing/outdated, automatically fall back to Chrome Custom Tabs PKCE
            int gmsStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity);
            Log.i(TAG, "Starting Play Services signIn. gmsStatus=" + gmsStatus
                    + " pkg=" + getContext().getPackageName()
                    + " sha1=" + getAppSigningSha1());
            if (gmsStatus != ConnectionResult.SUCCESS) {
                Log.w(TAG, "Google Play Services unavailable (code=" + gmsStatus + "), switching to Chrome Custom Tabs PKCE.");
                startCustomTabsPkceSignIn(call, getActiveClientId(), "Google Play Services không khả dụng (Mã " + gmsStatus + ")");
                return;
            }
            if (playAuthLauncher == null) {
                playAuthLauncher = getActivity().getActivityResultRegistry().register(
                        "rrn_google_drive_play_auth",
                        new ActivityResultContracts.StartIntentSenderForResult(),
                        this::handlePlayServicesAuthResult
                );
            }

            // Primary attempt uses canonical Play Services scopes (drive.file + email + profile).
            // If Play Services returns Status Code 8 (INTERNAL_ERROR), automatically retry once with
            // minimal scope (drive.file only) before reporting exact SHA-1 / OAuth root cause.
            List<Scope> fullScopes = Arrays.asList(
                    new Scope(SCOPE_DRIVE_FILE),
                    new Scope(PLAY_SCOPE_EMAIL),
                    new Scope(PLAY_SCOPE_PROFILE)
            );
            authorizeWithPlayServices(activity, call, fullScopes, true);
        } catch (Exception e) {
            Log.e(TAG, "startPlayServicesSignIn exception: " + e.getMessage());
            call.reject("Lỗi khởi tạo Google OAuth Android: " + e.getMessage(), e);
        }
    }

    private void authorizeWithPlayServices(
            Activity activity,
            PluginCall call,
            List<Scope> scopes,
            boolean allowMinimalRetry
    ) {
        AuthorizationRequest req = AuthorizationRequest.builder()
                .setRequestedScopes(scopes)
                .build();

        Identity.getAuthorizationClient(activity)
                .authorize(req)
                .addOnSuccessListener(authResult -> {
                    if (authResult.hasResolution() && authResult.getPendingIntent() != null) {
                        try {
                            pendingPlayServicesCall = call;
                            getBridge().saveCall(call);
                            IntentSenderRequest senderReq = new IntentSenderRequest.Builder(
                                    authResult.getPendingIntent().getIntentSender()).build();
                            playAuthLauncher.launch(senderReq);
                        } catch (Exception e) {
                            pendingPlayServicesCall = null;
                            call.reject("Không thể mở màn hình cấp quyền Google: " + e.getMessage(), e);
                        }
                    } else {
                        handleAuthorizedPlayResult(call, authResult);
                    }
                })
                .addOnFailureListener(e -> {
                    int statusCode = (e instanceof ApiException) ? ((ApiException) e).getStatusCode() : -1;
                    Log.w(TAG, "Play Services authorize() failed. statusCode=" + statusCode
                            + " allowMinimalRetry=" + allowMinimalRetry
                            + " pkg=" + getContext().getPackageName()
                            + " sha1=" + getAppSigningSha1());
                    if (allowMinimalRetry && statusCode == CommonStatusCodes.INTERNAL_ERROR) {
                        Log.i(TAG, "Retrying Play Services authorize() with minimal drive.file scope only.");
                        authorizeWithPlayServices(
                                activity,
                                call,
                                Collections.singletonList(new Scope(SCOPE_DRIVE_FILE)),
                                false
                        );
                        return;
                    }
                    call.reject(formatPlayServicesError(e), e);
                });
    }

    private void handlePlayServicesAuthResult(ActivityResult result) {
        PluginCall call = pendingPlayServicesCall;
        pendingPlayServicesCall = null;
        if (call == null) return;

        Intent data = result.getData();
        // Always inspect Intent via AuthorizationClient even if resultCode != RESULT_OK,
        // because Google Play Services may attach ApiException status (e.g. 10 DEVELOPER_ERROR) inside!
        if (data != null && getActivity() != null) {
            try {
                AuthorizationResult authResult = Identity.getAuthorizationClient(getActivity())
                        .getAuthorizationResultFromIntent(data);
                if (result.getResultCode() == Activity.RESULT_OK) {
                    handleAuthorizedPlayResult(call, authResult);
                    return;
                }
            } catch (ApiException apiEx) {
                call.reject(formatPlayServicesError(apiEx), apiEx);
                return;
            } catch (Exception e) {
                if (result.getResultCode() == Activity.RESULT_OK) {
                    call.reject("Xác thực Google thất bại: " + e.getMessage(), e);
                    return;
                }
            }
        }

        if (result.getResultCode() != Activity.RESULT_OK) {
            call.reject(
                    "Đăng nhập Google Drive bị hủy hoặc chưa hoàn tất. "
                            + "Nếu bạn không bấm Hủy, hãy kiểm tra: (1) Tài khoản Google của bạn đã được thêm vào mục Test users trong OAuth Consent Screen trên Google Cloud Console, "
                            + "và (2) SHA-1 máy đang cài khớp với Android OAuth Client (" + getAppSigningSha1() + ")."
            );
            return;
        }

        call.reject("Google Play Services không trả về dữ liệu xác thực.");
    }

    private void handleAuthorizedPlayResult(PluginCall call, AuthorizationResult authResult) {
        String token = authResult.getAccessToken();
        if (token == null || token.isEmpty()) {
            call.reject("Google không trả về Access Token hợp lệ.");
            return;
        }
        List<String> granted = authResult.getGrantedScopes();
        if (granted != null && !granted.isEmpty() && !granted.contains(SCOPE_DRIVE_FILE)) {
            call.reject("Bạn chưa cấp quyền truy cập Google Drive (drive.file). Vui lòng đăng nhập lại và chọn đồng ý cấp quyền Google Drive.");
            return;
        }
        List<String> normalizedScopes = (granted != null && !granted.isEmpty())
                ? granted
                : Arrays.asList(SCOPE_DRIVE_FILE, SCOPE_PROFILE, SCOPE_EMAIL);

        GoogleSignInAccount gsa = authResult.toGoogleSignInAccount();
        completeWithAccessToken(call, token, null, 3600L, "play_services", normalizedScopes, gsa);
    }

    private String formatPlayServicesError(Exception e) {
        String sha1 = getAppSigningSha1();
        String pkg = getContext().getPackageName();
        String cid = getActiveClientId();

        if (e instanceof ApiException) {
            int code = ((ApiException) e).getStatusCode();
            switch (code) {
                case CommonStatusCodes.DEVELOPER_ERROR: // 10
                    return "Lỗi cấu hình Google OAuth Android (Mã 10 - DEVELOPER_ERROR). "
                            + "Kiểm tra lại trên Google Cloud Console: Package=" + pkg
                            + ", SHA-1=" + sha1
                            + ", Android Client ID=" + cid
                            + " và đảm bảo OAuth Consent Screen đã thêm email của bạn vào Test users.";
                case CommonStatusCodes.NETWORK_ERROR: // 7
                    return "Lỗi mạng khi kết nối Google Play Services (Mã 7). Vui lòng kiểm tra Wifi/4G và thử lại.";
                case CommonStatusCodes.CANCELED: // 16
                    return "Người dùng đã hủy đăng nhập Google Drive.";
                case CommonStatusCodes.SIGN_IN_REQUIRED: // 4
                    return "Cần đăng nhập lại tài khoản Google trên thiết bị (Mã 4).";
                case CommonStatusCodes.INTERNAL_ERROR: // 8
                    return "Google Play Services từ chối xác thực (Mã 8 - INTERNAL_ERROR). "
                            + "Nguyên nhân thường gặp nhất là SHA-1 thực tế của APK (" + sha1 + ") CHƯA được đăng ký cho package "
                            + pkg + " trên Google Cloud Console (Google Cloud vẫn đang lưu SHA-1 cũ). "
                            + "Hãy thêm SHA-1 này vào Android OAuth Client trên Google Cloud Console, hoặc bấm nút 'Đăng nhập qua Trình duyệt (OAuth PKCE)' bên dưới.";
                default:
                    return "Lỗi Google Play Services (Mã " + code + "): " + e.getMessage()
                            + " [Package: " + pkg + " | SHA-1: " + sha1 + "]";
            }
        }
        return "Đăng nhập Google Play Services thất bại: " + e.getMessage()
                + " [Package: " + pkg + " | SHA-1: " + sha1 + "]";
    }

    private void startCustomTabsPkceSignIn(PluginCall call, String clientId, String fallbackReason) {
        try {
            SecureRandom sr = new SecureRandom();
            byte[] verifierBytes = new byte[32];
            sr.nextBytes(verifierBytes);
            String verifier = Base64.encodeToString(verifierBytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);

            byte[] stateBytes = new byte[16];
            sr.nextBytes(stateBytes);
            String state = Base64.encodeToString(stateBytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(verifier.getBytes(StandardCharsets.US_ASCII));
            String challenge = Base64.encodeToString(digest, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);

            String redirectUri = buildReversedRedirectUri(clientId);

            pendingPkceCall = call;
            pendingPkceVerifier = verifier;
            pendingPkceClientId = clientId;
            pendingPkceRedirectUri = redirectUri;
            pendingPkceState = state;
            pendingPkceFallbackReason = fallbackReason;
            pkceLaunchedAtMs = System.currentTimeMillis();
            // Persist ephemeral PKCE parameters briefly so low-RAM Android Activity recreation still succeeds
            prefs().edit()
                    .putString(KEY_PKCE_VERIFIER, verifier)
                    .putString(KEY_PKCE_STATE, state)
                    .putString(KEY_PKCE_CLIENT_ID, clientId)
                    .putString(KEY_PKCE_REDIRECT_URI, redirectUri)
                    .putLong(KEY_PKCE_TS, pkceLaunchedAtMs)
                    .apply();
            getBridge().saveCall(call);

            String scopeParam = URLEncoder.encode(SCOPE_DRIVE_FILE + " " + SCOPE_PROFILE + " " + SCOPE_EMAIL, "UTF-8");
            String authUrl = "https://accounts.google.com/o/oauth2/v2/auth"
                    + "?client_id=" + URLEncoder.encode(clientId, "UTF-8")
                    + "&redirect_uri=" + URLEncoder.encode(redirectUri, "UTF-8")
                    + "&response_type=code"
                    + "&scope=" + scopeParam
                    + "&code_challenge=" + challenge
                    + "&code_challenge_method=S256"
                    + "&state=" + URLEncoder.encode(state, "UTF-8")
                    + "&access_type=offline"
                    + "&prompt=consent";

            Log.i(TAG, "Launching Chrome Custom Tabs OAuth PKCE. clientId=" + clientId + " redirectUri=" + redirectUri);
            Uri parsedAuthUri = Uri.parse(authUrl);
            try {
                CustomTabsIntent tabsIntent = new CustomTabsIntent.Builder().build();
                tabsIntent.launchUrl(getActivity(), parsedAuthUri);
            } catch (Exception tabsEx) {
                Log.w(TAG, "CustomTabs unavailable, falling back to system browser ACTION_VIEW: " + tabsEx.getMessage());
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, parsedAuthUri);
                browserIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                getActivity().startActivity(browserIntent);
            }
        } catch (Exception e) {
            clearPendingPkce();
            call.reject("Không thể mở Chrome Custom Tabs OAuth: " + e.getMessage(), e);
        }
    }

    private void clearPendingPkce() {
        pendingPkceCall = null;
        pendingPkceVerifier = null;
        pendingPkceClientId = null;
        pendingPkceRedirectUri = null;
        pendingPkceState = null;
        pendingPkceFallbackReason = null;
        pkceLaunchedAtMs = 0L;
        prefs().edit()
                .remove(KEY_PKCE_VERIFIER)
                .remove(KEY_PKCE_STATE)
                .remove(KEY_PKCE_CLIENT_ID)
                .remove(KEY_PKCE_REDIRECT_URI)
                .remove(KEY_PKCE_TS)
                .apply();
    }

    private void onPkceRedirectUri(Uri uri) {
        PluginCall call = pendingPkceCall;
        String verifier = pendingPkceVerifier;
        String clientId = pendingPkceClientId;
        String redirectUri = pendingPkceRedirectUri;
        String expectedState = pendingPkceState;

        // Recover persisted ephemeral PKCE state if Android recreated MainActivity while Chrome Custom Tabs was open
        if ((verifier == null || verifier.isEmpty())
                && System.currentTimeMillis() - prefs().getLong(KEY_PKCE_TS, 0L) < 10 * 60 * 1000L) {
            verifier = prefs().getString(KEY_PKCE_VERIFIER, null);
            expectedState = prefs().getString(KEY_PKCE_STATE, null);
            clientId = prefs().getString(KEY_PKCE_CLIENT_ID, getActiveClientId());
            redirectUri = prefs().getString(KEY_PKCE_REDIRECT_URI, buildReversedRedirectUri(clientId));
        }
        clearPendingPkce();

        if (verifier == null || verifier.isEmpty()) {
            if (call != null) {
                call.reject("Phiên đăng nhập Google OAuth PKCE đã hết hạn. Vui lòng bấm Đăng nhập lại.");
            }
            return;
        }

        String returnedState = uri.getQueryParameter("state");
        if (expectedState != null && !expectedState.equals(returnedState)) {
            if (call != null) {
                call.reject("Phiên OAuth không hợp lệ (sai mã bảo vệ state). Vui lòng thử đăng nhập lại.");
            }
            return;
        }

        String error = uri.getQueryParameter("error");
        if (error != null) {
            if (call != null) {
                if ("access_denied".equalsIgnoreCase(error)) {
                    call.reject("Người dùng đã từ chối cấp quyền Google Drive.");
                } else {
                    call.reject("Google OAuth từ chối (" + error + "). Lưu ý: OAuth PKCE qua trình duyệt cần bật 'Enable custom URI scheme' trong mục Advanced settings của Android OAuth Client trên Google Cloud Console.");
                }
            }
            return;
        }

        String code = uri.getQueryParameter("code");
        if (code == null || code.isEmpty()) {
            if (call != null) {
                call.reject("Không nhận được mã xác thực OAuth từ Google.");
            }
            return;
        }

        final String finalVerifier = verifier;
        final String finalClientId = clientId;
        final String finalRedirectUri = redirectUri;
        executor.execute(() -> {
            try {
                // OAuth 2.0 PKCE public Android client exchange — ZERO Client Secret!
                String form = "code=" + URLEncoder.encode(code, "UTF-8")
                        + "&client_id=" + URLEncoder.encode(finalClientId, "UTF-8")
                        + "&redirect_uri=" + URLEncoder.encode(finalRedirectUri, "UTF-8")
                        + "&grant_type=authorization_code"
                        + "&code_verifier=" + URLEncoder.encode(finalVerifier, "UTF-8");

                HttpURLConnection conn = (HttpURLConnection) new URL("https://oauth2.googleapis.com/token").openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(form.getBytes(StandardCharsets.UTF_8));
                }
                int rc = conn.getResponseCode();
                String body = readStreamText(rc >= 200 && rc < 300 ? conn.getInputStream() : conn.getErrorStream());
                if (rc < 200 || rc >= 300) {
                    String errSummary = "HTTP " + rc;
                    try {
                        JSONObject errJson = new JSONObject(body);
                        String codeStr = errJson.optString("error", "");
                        String descStr = errJson.optString("error_description", "");
                        if (!codeStr.isEmpty()) {
                            errSummary = codeStr + (descStr.isEmpty() ? "" : ": " + descStr);
                        }
                    } catch (Exception ignored) {
                    }
                    if (call != null) {
                        call.reject("Đổi token Google PKCE thất bại (" + errSummary + ").");
                    }
                    return;
                }
                JSONObject json = new JSONObject(body);
                String accessToken = json.getString("access_token");
                String refreshToken = json.optString("refresh_token", null);
                long expiresIn = json.optLong("expires_in", 3600L);
                String scopeStr = json.optString("scope", "");

                List<String> grantedScopes = new ArrayList<>();
                if (!scopeStr.trim().isEmpty()) {
                    for (String s : scopeStr.trim().split("\\s+")) {
                        if (!s.isEmpty()) grantedScopes.add(s);
                    }
                }
                if (!grantedScopes.isEmpty() && !grantedScopes.contains(SCOPE_DRIVE_FILE)) {
                    if (call != null) {
                        call.reject("Bạn chưa tích chọn quyền Google Drive (drive.file). Vui lòng đăng nhập lại và cấp đủ quyền.");
                    }
                    return;
                }
                if (grantedScopes.isEmpty()) {
                    grantedScopes = Arrays.asList(SCOPE_DRIVE_FILE, SCOPE_PROFILE, SCOPE_EMAIL);
                }

                completeWithAccessToken(call, accessToken, refreshToken, expiresIn, "custom_tabs_pkce", grantedScopes, null);
            } catch (Exception e) {
                if (call != null) {
                    call.reject("Lỗi trao đổi mã OAuth PKCE: " + e.getMessage(), e);
                }
            }
        });
    }

    private void completeWithAccessToken(
            PluginCall call,
            String token,
            String refreshToken,
            long expiresInSec,
            String method,
            List<String> grantedScopes,
            GoogleSignInAccount fallbackAccount
    ) {
        if (token == null || token.isEmpty()) {
            if (call != null) {
                call.reject("Access token trống.");
            }
            return;
        }
        executor.execute(() -> {
            try {
                long expiresAt = System.currentTimeMillis() + Math.max(300L, expiresInSec - 60L) * 1000L;
                JSONObject user = fetchGoogleUserInfo(token, fallbackAccount);

                synchronized (tokenLock) {
                    encryptToPrefs(KEY_ENC_TOKEN, token);
                    encryptToPrefs(KEY_ENC_USER, user.toString());
                    if (refreshToken != null && !refreshToken.isEmpty()) {
                        encryptToPrefs(KEY_ENC_REFRESH_TOKEN, refreshToken);
                    } else if ("play_services".equals(method)) {
                        prefs().edit().remove(KEY_ENC_REFRESH_TOKEN).apply();
                    }

                    StringBuilder scopesJoined = new StringBuilder();
                    for (int i = 0; i < grantedScopes.size(); i++) {
                        if (i > 0) scopesJoined.append(' ');
                        scopesJoined.append(grantedScopes.get(i));
                    }

                    prefs().edit()
                            .putLong(KEY_TOKEN_EXPIRY, expiresAt)
                            .putString(KEY_AUTH_METHOD, method)
                            .putString(KEY_GRANTED_SCOPES, scopesJoined.toString())
                            .apply();
                }

                JSObject ret = new JSObject();
                ret.put("isConnected", true);
                ret.put("user", JSObject.fromJSONObject(user));
                ret.put("method", method);
                ret.put("expiresAt", expiresAt);
                ret.put("grantedScopes", new JSArray(grantedScopes));
                notifyListeners("auth-changed", ret);
                if (call != null) {
                    call.resolve(ret);
                }
            } catch (Exception e) {
                if (call != null) {
                    call.reject("Lỗi lưu thông tin đăng nhập mã hóa: " + e.getMessage(), e);
                }
            }
        });
    }

    /**
     * Thread-safe silent token retrieval with automatic silent refresh.
     * Ensures user is NEVER prompted to re-login while Google authorization remains valid.
     */
    private String getValidAccessTokenInternal(boolean forceRefresh) {
        synchronized (tokenLock) {
            try {
                String cachedToken = decryptFromPrefs(KEY_ENC_TOKEN);
                long expiry = prefs().getLong(KEY_TOKEN_EXPIRY, 0L);
                if (!forceRefresh
                        && cachedToken != null && !cachedToken.isEmpty()
                        && (expiry == 0L || System.currentTimeMillis() < expiry - TOKEN_REFRESH_BUFFER_MS)) {
                    return cachedToken;
                }

                if (!isNetworkConnected()) {
                    return null;
                }

                String method = prefs().getString(KEY_AUTH_METHOD, "");
                if ("custom_tabs_pkce".equals(method)) {
                    String refreshed = refreshPkceTokenSilently();
                    if (refreshed != null && !refreshed.isEmpty()) {
                        return refreshed;
                    }
                } else if ("google_signin".equals(method)) {
                    String refreshed = refreshGoogleSignInTokenSilently(cachedToken, forceRefresh);
                    if (refreshed != null && !refreshed.isEmpty()) {
                        return refreshed;
                    }
                } else if ("play_services".equals(method)) {
                    String refreshed = refreshPlayServicesTokenSilently();
                    if (refreshed != null && !refreshed.isEmpty()) {
                        return refreshed;
                    }
                }
            } catch (Exception ignored) {
            }
            return null;
        }
    }

    private String refreshGoogleSignInTokenSilently(String oldToken, boolean forceRefresh) {
        try {
            String userJson = decryptFromPrefs(KEY_ENC_USER);
            String savedEmail = null;
            if (userJson != null && !userJson.isEmpty()) {
                savedEmail = new JSONObject(userJson).optString("email", "");
            }
            if (savedEmail == null || !savedEmail.contains("@")) return null;
            if (forceRefresh && oldToken != null && !oldToken.isEmpty()) {
                try {
                    GoogleAuthUtil.clearToken(getContext(), oldToken);
                } catch (Exception ignored) {
                }
            }
            Account account = new Account(savedEmail.trim(), "com.google");
            String freshToken = GoogleAuthUtil.getToken(getContext(), account, "oauth2:" + SCOPE_DRIVE_FILE);
            if (freshToken != null && !freshToken.isEmpty()) {
                long expiresAt = System.currentTimeMillis() + 3500L * 1000L;
                encryptToPrefs(KEY_ENC_TOKEN, freshToken);
                prefs().edit().putLong(KEY_TOKEN_EXPIRY, expiresAt).apply();
                return freshToken;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String refreshPlayServicesTokenSilently() {
        Activity activity = getActivity();
        if (activity == null) return null;
        try {
            String userJson = decryptFromPrefs(KEY_ENC_USER);
            String savedEmail = null;
            if (userJson != null && !userJson.isEmpty()) {
                savedEmail = new JSONObject(userJson).optString("email", "");
            }

            List<Scope> scopes = Collections.singletonList(new Scope(SCOPE_DRIVE_FILE));
            AuthorizationRequest.Builder builder = AuthorizationRequest.builder()
                    .setRequestedScopes(scopes);
            if (savedEmail != null && !savedEmail.trim().isEmpty() && savedEmail.contains("@")) {
                builder.setAccount(new Account(savedEmail.trim(), "com.google"));
            }

            AuthorizationResult res = Tasks.await(
                    Identity.getAuthorizationClient(activity).authorize(builder.build()),
                    15,
                    TimeUnit.SECONDS
            );
            if (res != null && !res.hasResolution() && res.getAccessToken() != null && !res.getAccessToken().isEmpty()) {
                long expiresAt = System.currentTimeMillis() + 3500L * 1000L;
                encryptToPrefs(KEY_ENC_TOKEN, res.getAccessToken());
                prefs().edit().putLong(KEY_TOKEN_EXPIRY, expiresAt).apply();
                return res.getAccessToken();
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String refreshPkceTokenSilently() {
        try {
            String refreshToken = decryptFromPrefs(KEY_ENC_REFRESH_TOKEN);
            if (refreshToken == null || refreshToken.isEmpty()) return null;

            String clientId = getActiveClientId();
            String form = "client_id=" + URLEncoder.encode(clientId, "UTF-8")
                    + "&refresh_token=" + URLEncoder.encode(refreshToken, "UTF-8")
                    + "&grant_type=refresh_token";

            HttpURLConnection conn = (HttpURLConnection) new URL("https://oauth2.googleapis.com/token").openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            try (OutputStream os = conn.getOutputStream()) {
                os.write(form.getBytes(StandardCharsets.UTF_8));
            }
            int rc = conn.getResponseCode();
            if (rc >= 200 && rc < 300) {
                JSONObject json = new JSONObject(readStreamText(conn.getInputStream()));
                String newToken = json.optString("access_token", "");
                if (!newToken.isEmpty()) {
                    long expiresIn = json.optLong("expires_in", 3600L);
                    long expiresAt = System.currentTimeMillis() + Math.max(300L, expiresIn - 60L) * 1000L;
                    encryptToPrefs(KEY_ENC_TOKEN, newToken);
                    String rotatedRefresh = json.optString("refresh_token", "");
                    if (!rotatedRefresh.isEmpty()) {
                        encryptToPrefs(KEY_ENC_REFRESH_TOKEN, rotatedRefresh);
                    }
                    prefs().edit().putLong(KEY_TOKEN_EXPIRY, expiresAt).apply();
                    return newToken;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private JSONObject fetchGoogleUserInfo(String token, GoogleSignInAccount fallbackAccount) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL("https://www.googleapis.com/oauth2/v3/userinfo").openConnection();
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            if (conn.getResponseCode() == 200) {
                JSONObject raw = new JSONObject(readStreamText(conn.getInputStream()));
                JSONObject u = new JSONObject();
                u.put("name", raw.optString("name", raw.optString("email", "Google Inspector")));
                u.put("email", raw.optString("email", ""));
                if (raw.has("picture")) u.put("picture", raw.optString("picture"));
                return u;
            }
        } catch (Exception ignored) {
        }

        // Fallback: when minimal drive.file scope is granted without userinfo scopes,
        // fetch real displayName & emailAddress directly from Google Drive API /about!
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(
                    "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)").openConnection();
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            if (conn.getResponseCode() == 200) {
                JSONObject raw = new JSONObject(readStreamText(conn.getInputStream()));
                JSONObject driveUser = raw.optJSONObject("user");
                if (driveUser != null) {
                    JSONObject u = new JSONObject();
                    String email = driveUser.optString("emailAddress", "");
                    String name = driveUser.optString("displayName", !email.isEmpty() ? email : "Google Inspector");
                    u.put("name", name);
                    u.put("email", email);
                    if (driveUser.has("photoLink")) u.put("picture", driveUser.optString("photoLink"));
                    return u;
                }
            }
        } catch (Exception ignored) {
        }

        JSONObject fallback = new JSONObject();
        try {
            if (fallbackAccount != null) {
                String email = fallbackAccount.getEmail() != null ? fallbackAccount.getEmail() : "";
                String name = fallbackAccount.getDisplayName() != null ? fallbackAccount.getDisplayName()
                        : (!email.isEmpty() ? email : "Google Inspector");
                fallback.put("name", name);
                fallback.put("email", email);
                if (fallbackAccount.getPhotoUrl() != null) {
                    fallback.put("picture", fallbackAccount.getPhotoUrl().toString());
                }
                return fallback;
            }
            fallback.put("name", "Google Inspector");
            fallback.put("email", "");
        } catch (Exception ignored) {
        }
        return fallback;
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        executor.execute(() -> {
            synchronized (tokenLock) {
                try {
                    String oldToken = decryptFromPrefs(KEY_ENC_TOKEN);
                    if (oldToken != null && !oldToken.isEmpty()) {
                        try {
                            GoogleAuthUtil.clearToken(getContext(), oldToken);
                        } catch (Exception ignored) {
                        }
                    }
                } catch (Exception ignored) {
                }
                try {
                    Tasks.await(buildGoogleSignInClient(getContext()).signOut(), 5, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                }
                revokeTokenBestEffort(KEY_ENC_REFRESH_TOKEN);
                revokeTokenBestEffort(KEY_ENC_TOKEN);
                prefs().edit()
                        .remove(KEY_ENC_TOKEN)
                        .remove(KEY_ENC_REFRESH_TOKEN)
                        .remove(KEY_TOKEN_EXPIRY)
                        .remove(KEY_ENC_USER)
                        .remove(KEY_AUTH_METHOD)
                        .remove(KEY_GRANTED_SCOPES)
                        .apply();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    private void revokeTokenBestEffort(String prefKey) {
        try {
            String token = decryptFromPrefs(prefKey);
            if (token != null && !token.isEmpty()) {
                HttpURLConnection conn = (HttpURLConnection) new URL(
                        "https://oauth2.googleapis.com/revoke?token=" + URLEncoder.encode(token, "UTF-8")).openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(5000);
                conn.getResponseCode();
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * Native streaming upload directly from disk to Google Drive (Resumable Upload API).
     * Strictly non-destructive: ALWAYS creates a NEW file (POST) — NEVER overwrites or deletes existing Drive files!
     * Automatically refreshes access token silently on HTTP 401 and retries once.
     */
    @PluginMethod
    public void uploadFileToDrive(PluginCall call) {
        String localFilePath = call.getString("localFilePath");
        String folderId = call.getString("folderId");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "application/zip");

        if (localFilePath == null || folderId == null || fileName == null) {
            call.reject("Thiếu tham số upload Google Drive.");
            return;
        }

        executor.execute(() -> {
            try {
                File file = new File(localFilePath);
                if (!file.exists()) {
                    call.reject("File sao lưu không tồn tại trên thiết bị.");
                    return;
                }

                String token = getValidAccessTokenInternal(false);
                if (token == null || token.isEmpty()) {
                    call.reject("Phiên đăng nhập Google Drive đã hết hạn. Vui lòng đăng nhập lại.");
                    return;
                }

                JSONObject uploaded = performResumableUpload(file, folderId, fileName, mimeType, token, true);
                JSObject ret = new JSObject();
                ret.put("fileId", uploaded.getString("id"));
                ret.put("name", uploaded.optString("name", fileName));
                ret.put("size", uploaded.optLong("size", file.length()));
                if (uploaded.has("md5Checksum")) ret.put("md5Checksum", uploaded.optString("md5Checksum"));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Lỗi mạng khi tải lên Google Drive.", e);
            }
        });
    }

    private JSONObject performResumableUpload(
            File file,
            String folderId,
            String fileName,
            String mimeType,
            String token,
            boolean allowRetry401
    ) throws Exception {
        // Step 1: Initiate resumable upload session (POST ONLY — never overwrites old backups!)
        JSONObject meta = new JSONObject();
        meta.put("name", fileName);
        meta.put("mimeType", mimeType);
        meta.put("parents", new JSONArray(Arrays.asList(folderId)));

        String initUrl = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,md5Checksum";

        HttpURLConnection initConn = (HttpURLConnection) new URL(initUrl).openConnection();
        initConn.setRequestMethod("POST");
        initConn.setDoOutput(true);
        initConn.setConnectTimeout(20000);
        initConn.setReadTimeout(30000);
        initConn.setRequestProperty("Authorization", "Bearer " + token);
        initConn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        initConn.setRequestProperty("X-Upload-Content-Type", mimeType);
        initConn.setRequestProperty("X-Upload-Content-Length", String.valueOf(file.length()));
        try (OutputStream os = initConn.getOutputStream()) {
            os.write(meta.toString().getBytes(StandardCharsets.UTF_8));
        }

        int initCode = initConn.getResponseCode();
        if (initCode == 401 && allowRetry401) {
            String refreshed = getValidAccessTokenInternal(true);
            if (refreshed != null && !refreshed.isEmpty()) {
                return performResumableUpload(file, folderId, fileName, mimeType, refreshed, false);
            }
        }
        if (initCode < 200 || initCode >= 300) {
            String errBody = readStreamText(initConn.getErrorStream());
            throw new IOException("Khởi tạo tải lên Google Drive thất bại (" + initCode + "): " + errBody);
        }

        String uploadUri = initConn.getHeaderField("Location");
        if (uploadUri == null || uploadUri.isEmpty()) {
            throw new IOException("Google Drive không trả về URL tải lên.");
        }

        // Step 2: Stream file bytes directly from disk
        HttpURLConnection putConn = (HttpURLConnection) new URL(uploadUri).openConnection();
        putConn.setRequestMethod("PUT");
        putConn.setDoOutput(true);
        putConn.setFixedLengthStreamingMode(file.length());
        putConn.setConnectTimeout(30000);
        putConn.setReadTimeout(120000);
        putConn.setRequestProperty("Content-Type", mimeType);
        try (FileInputStream fis = new FileInputStream(file);
             OutputStream os = putConn.getOutputStream()) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = fis.read(buf)) != -1) {
                os.write(buf, 0, n);
            }
            os.flush();
        }

        int putCode = putConn.getResponseCode();
        String resp = readStreamText(putCode >= 200 && putCode < 300 ? putConn.getInputStream() : putConn.getErrorStream());
        if (putCode < 200 || putCode >= 300) {
            throw new IOException("Tải file lên Google Drive thất bại (" + putCode + "): " + resp);
        }
        return new JSONObject(resp);
    }

    /**
     * Native streaming download directly from Google Drive to local staging file.
     * Automatically refreshes access token silently on HTTP 401 and retries once.
     */
    @PluginMethod
    public void downloadFileFromDrive(PluginCall call) {
        String fileId = call.getString("fileId");
        String targetName = call.getString("targetFileName", "drive_backup.zip");
        if (fileId == null || fileId.isEmpty()) {
            call.reject("Missing fileId");
            return;
        }
        executor.execute(() -> {
            try {
                String token = getValidAccessTokenInternal(false);
                if (token == null || token.isEmpty()) {
                    call.reject("Phiên đăng nhập Google Drive đã hết hạn. Vui lòng đăng nhập lại.");
                    return;
                }
                File outFile = performStreamingDownload(fileId, targetName, token, true);
                JSObject ret = new JSObject();
                ret.put("stagedPath", outFile.getAbsolutePath());
                ret.put("sizeBytes", outFile.length());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Lỗi tải dữ liệu từ Google Drive.", e);
            }
        });
    }

    private File performStreamingDownload(
            String fileId,
            String targetName,
            String token,
            boolean allowRetry401
    ) throws Exception {
        File stageDir = new File(getContext().getCacheDir(), "drive_stage");
        if (!stageDir.exists()) //noinspection ResultOfMethodCallIgnored
            stageDir.mkdirs();
        File outFile = new File(stageDir, "dl_" + System.currentTimeMillis() + "_" + targetName.replaceAll("[^a-zA-Z0-9._-]", "_"));

        HttpURLConnection conn = (HttpURLConnection) new URL(
                "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media").openConnection();
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(120000);
        int code = conn.getResponseCode();
        if (code == 401 && allowRetry401) {
            String refreshed = getValidAccessTokenInternal(true);
            if (refreshed != null && !refreshed.isEmpty()) {
                return performStreamingDownload(fileId, targetName, refreshed, false);
            }
        }
        if (code < 200 || code >= 300) {
            String errBody = readStreamText(conn.getErrorStream());
            throw new IOException("Tải file từ Google Drive thất bại (" + code + "): " + errBody);
        }
        try (InputStream is = conn.getInputStream();
             FileOutputStream fos = new FileOutputStream(outFile)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
            fos.flush();
        }
        return outFile;
    }

    // --- ANDROID KEYSTORE AES-256-GCM ENCRYPTION ---
    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        kg.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private void encryptToPrefs(String key, String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey());
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[1 + iv.length + ct.length];
        combined[0] = (byte) iv.length;
        System.arraycopy(iv, 0, combined, 1, iv.length);
        System.arraycopy(ct, 0, combined, 1 + iv.length, ct.length);
        prefs().edit().putString(key, Base64.encodeToString(combined, Base64.NO_WRAP)).apply();
    }

    private String decryptFromPrefs(String key) throws Exception {
        String encoded = prefs().getString(key, null);
        if (encoded == null || encoded.isEmpty()) return null;
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        if (combined.length < 14) return null;
        int ivLen = combined[0] & 0xFF;
        byte[] iv = Arrays.copyOfRange(combined, 1, 1 + ivLen);
        byte[] ct = Arrays.copyOfRange(combined, 1 + ivLen, combined.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
    }

    @SuppressWarnings("deprecation")
    private String getAppSigningSha1() {
        try {
            PackageManager pm = getContext().getPackageManager();
            Signature[] sigs;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                sigs = info.signingInfo != null ? info.signingInfo.getApkContentsSigners() : null;
            } else {
                PackageInfo info = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES);
                sigs = info.signatures;
            }
            if (sigs != null && sigs.length > 0) {
                MessageDigest md = MessageDigest.getInstance("SHA-1");
                byte[] digest = md.digest(sigs[0].toByteArray());
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < digest.length; i++) {
                    if (i > 0) sb.append(':');
                    sb.append(String.format(Locale.US, "%02X", digest[i]));
                }
                return sb.toString();
            }
        } catch (Exception ignored) {
        }
        return "UNKNOWN";
    }

    private String readStreamText(InputStream is) throws IOException {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
        }
    }
}
