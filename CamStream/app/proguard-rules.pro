# ──────────────────────────── OkHttp / Okio ────────────────────────────
# OkHttp references optional Conscrypt/BouncyCastle/Animal-Sniffer classes that are absent
# at runtime on Android; without these R8 fails the release build on missing references.
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn javax.annotation.**
-dontwarn kotlin.Unit
-dontwarn org.codehaus.mojo.animal_sniffer.*

# Platform-specific TLS provider lookups are reflective.
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase
-dontwarn okhttp3.internal.platform.**

# ──────────────────────────── Kotlin coroutines ────────────────────────────
-keepclassmembers class kotlinx.coroutines.** { volatile <fields>; }
-dontwarn kotlinx.coroutines.**

# ──────────────────────────── CameraX ────────────────────────────
# CameraX resolves camera2 interop and extension implementations reflectively.
-keep class androidx.camera.camera2.** { *; }
-keep interface androidx.camera.core.** { *; }
-dontwarn androidx.camera.**

# ──────────────────────────── Compose ────────────────────────────
# Compose ships its own consumer rules; this only silences the reflective preview tooling.
-dontwarn androidx.compose.**
