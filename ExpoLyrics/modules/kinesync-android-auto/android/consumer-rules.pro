# Android Auto car screen: kept whole in release builds (R8, the app's
# android.enableMinifyInReleaseBuilds). The Car App Library sends templates,
# actions and icons to Android Auto by reflection over its model classes, and
# Android Auto starts the service and session by name, so shrinking them
# breaks the car screen as it opens.
-keep class androidx.car.app.** { *; }
-keep interface androidx.car.app.** { *; }
-keep class androidx.core.graphics.drawable.IconCompat { *; }
-keep class dev.kineticron.kinesync.androidauto.** { *; }
-dontwarn androidx.car.app.**
