# ProGuard / R8 rules for Ride Report Notes Android (Capacitor 6 + Native Plugins + Google Sign-In)
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Capacitor core & JavaScript bridge reflection
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }

# Keep MainActivity and all Ride Report Notes native plugins, storage, LAN & update classes
-keep class com.sungroup.ridereportnotes.MainActivity { *; }
-keep class com.sungroup.ridereportnotes.plugins.** { *; }
-keep class com.sungroup.ridereportnotes.lan.** { *; }
-keep class com.sungroup.ridereportnotes.storage.** { *; }
-keep class com.sungroup.ridereportnotes.update.** { *; }

# Keep WebView JS interface methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Google Play Services Auth & Sign-In reflection safety
-keep class com.google.android.gms.auth.** { *; }
-keep class com.google.android.gms.common.** { *; }
-dontwarn com.google.android.gms.**

# AndroidX SplashScreen, CustomTabs, DocumentFile, ExifInterface
-keep class androidx.core.splashscreen.** { *; }
-keep class androidx.browser.customtabs.** { *; }
-keep class androidx.documentfile.** { *; }
-keep class androidx.exifinterface.** { *; }
