package dev.cuffcode

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build

/**
 * Keeps the watch's Wi-Fi radio out of its power-save mode while a dictation records and uploads in
 * conversation mode (the screen dimmed), and no longer: [release] when it ends. A dimmed watch lets the
 * radio sleep between bursts, which can make each write of the audio wait for it. The lock changes
 * nothing if the audio isn't going over Wi-Fi; [state] says what it held and what the network was,
 * for the mic log, so a test shows whether it did anything.
 *
 * API 29 and up: a low-latency lock (the system honours that one only while the app is in front, which
 * it is) and, beside it, the older high-performance lock (not honoured on the newest releases, where
 * it costs nothing); before that, the high-performance one. Neither is reference counted: one release ends it.
 */
class WifiHold(context: Context) {
    private val app = context.applicationContext
    private val wifi: WifiManager? = app.getSystemService(WifiManager::class.java)
    private val locks = java.util.concurrent.CopyOnWriteArrayList<Pair<String, WifiManager.WifiLock>>()

    fun acquire() {
        val wm = wifi ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= 29) locks.add("low-latency" to wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, TAG))
            @Suppress("DEPRECATION")
            locks.add("high-perf" to wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, TAG))
            for ((_, l) in locks) { l.setReferenceCounted(false); l.acquire() }
        }
    }

    /** Whether any lock is held now. */
    fun held(): Boolean = locks.any { it.second.isHeld }

    fun release() {
        for ((_, l) in locks) runCatching { if (l.isHeld) l.release() }
        locks.clear()
    }

    /** What is held, and the Wi-Fi the watch is on, in one line for the mic log. */
    fun state(): String {
        val held = if (locks.isEmpty()) "none" else locks.joinToString("+") { (name, l) -> "$name=${if (l.isHeld) "held" else "released"}" }
        val link = runCatching {
            @Suppress("DEPRECATION")
            val i = wifi?.connectionInfo
            if (i == null || i.networkId < 0) "off" else "rssi=${i.rssi}dBm ${i.linkSpeed}Mbps ${i.frequency}MHz"
        }.getOrDefault("?")
        val cm = app.getSystemService(ConnectivityManager::class.java)
        val nets = runCatching {
            cm.allNetworks.mapNotNull { n ->
                val c = cm.getNetworkCapabilities(n) ?: return@mapNotNull null
                listOf(
                    NetworkCapabilities.TRANSPORT_WIFI to "wifi", NetworkCapabilities.TRANSPORT_CELLULAR to "lte",
                    NetworkCapabilities.TRANSPORT_BLUETOOTH to "bt",
                ).firstOrNull { c.hasTransport(it.first) }?.second
            }.distinct().joinToString(",").ifEmpty { "none" }
        }.getOrDefault("?")
        val active = runCatching {
            val c = cm.getNetworkCapabilities(cm.activeNetwork)
            when {
                c == null -> "none"
                c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "lte"
                c.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH) -> "bt"
                else -> "other"
            }
        }.getOrDefault("?")
        return "wifilock=$held wifi=[$link] networks=$nets active=$active"
    }

    private companion object { const val TAG = "cuffcode:listen" }
}
