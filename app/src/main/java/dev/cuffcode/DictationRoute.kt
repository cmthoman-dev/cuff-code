package dev.cuffcode

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

/**
 * Which way a dictation's audio goes to the PC. The words come back the same way it went up.
 *
 *  1. [DIRECT]: the watch streams it itself over its own Wi-Fi to the bridge. Nothing between: no
 *     phone, no Bluetooth, no Google cloud.
 *  2. [PHONE_BT]: through the phone app over the Wear Data Layer, the phone close by (Bluetooth).
 *  3. [PHONE_CLOUD]: the same, but the phone is only reachable through Google's cloud (the Bluetooth
 *     link is down): every write takes a trip there and back, and the audio stalls for seconds in
 *     bursts. The last resort, used only when the first two can't be.
 *
 * Direct goes first whenever the watch is on Wi-Fi and the bridge answers there (or the phone isn't
 * used at all, see [Settings.viaPhone]); a bridge that can't be reached from the watch's Wi-Fi (a
 * home address seen from another network) is remembered for a while, so the next dictation doesn't
 * wait on it again.
 */
object DictationRoute {
    const val DIRECT = "direct-wifi"
    const val PHONE_BT = "phone-bt"
    const val PHONE_CLOUD = "phone-cloud"

    /** How long a bridge that didn't answer on the watch's own Wi-Fi isn't tried again (unless it was reached lately). */
    const val BLOCK_MS = 120_000L

    /** Until when direct isn't tried, after the bridge didn't answer from the watch. */
    @Volatile var blockedUntil = 0L

    /**
     * Whether the bridge is worth trying straight from the watch. [knownDirect]: the watch has just
     * reached the bridge itself (what the sync uses, [Api.syncDirect]), so it is tried whatever happened since.
     */
    fun tryDirect(onWifi: Boolean, viaPhone: Boolean, hasBridge: Boolean, knownDirect: Boolean, now: Long, blockedUntil: Long = this.blockedUntil): Boolean {
        if (!hasBridge) return false
        if (!viaPhone) return true // the phone isn't used: direct is the only way the bridge is reached
        if (!onWifi) return false
        return knownDirect || now >= blockedUntil
    }

    /** The phone route's name: a node that is not nearby is reached through the cloud. */
    fun phone(nearby: Boolean): String = if (nearby) PHONE_BT else PHONE_CLOUD

    /** How long the first ask of the bridge may take: short for one not known to be reachable from the watch, so a miss costs little. */
    fun probeMs(knownDirect: Boolean): Int = if (knownDirect) 5_000 else 1_500

    fun failed(now: Long) { blockedUntil = now + BLOCK_MS }
    fun worked() { blockedUntil = 0 }

    fun onWifi(context: Context): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
        return cm.getNetworkCapabilities(cm.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    }
}
