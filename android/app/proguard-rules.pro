# R8 rules for the release build.
#
# Capacitor finds plugins, their methods and their permission declarations by
# reflection, and its own consumer rules do not keep the annotation defaults:
# without these rules the app starts and then crashes in getPermissionStates().
# Keep the bridge, every plugin and Ditto's native code whole, and let R8 shrink
# the libraries underneath them, which ship their own rules.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep class com.getcapacitor.** { *; }
-keep @interface com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep class io.capawesome.capacitorjs.** { *; }
-keep class com.revenuecat.purchases.capacitor.** { *; }
-keep class com.revenuecat.purchases.hybridcommon.** { *; }
-keep class ai.omniaura.ditto.** { *; }

# A plugin from a new package needs a line above. This keeps one that was missed
# loadable, because Capacitor's plugin list names classes in a JSON asset.
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }

# Keep Play Console stack traces readable next to the uploaded mapping file.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# @capacitor-firebase/authentication compiles against the Facebook SDK but Ditto
# does not ship that provider (rgcfaIncludeFacebook is off).
-dontwarn com.facebook.**
