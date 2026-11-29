# R8's rules beyond the defaults (proguard-android-optimize.txt keeps native methods, as Core.startNode, which
# start.cpp's Java_io_github_diercohen_foxhole_Core_startNode is; and @JavascriptInterface methods, as the sign-in
# page's postMessage). The tunnel's library finds its class by name (hev/htproxy/TProxyService): its AAR keeps it, and
# so does this, as a file's AAR.
-keep class hev.htproxy.** { *; }
