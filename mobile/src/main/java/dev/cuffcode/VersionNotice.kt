package dev.cuffcode

/**
 * One version for the whole product: the apps, the bridge and the plugin are released together and
 * carry the same number. The bridge says its own (the `version` of `GET /api/settings`); when it differs
 * from this app's, the phone says so, gently, where it pairs: nothing stops working, the two just
 * work best at the same version.
 */
object VersionNotice {
    /** `major.minor.patch` as numbers, or null. */
    fun parse(text: String?): List<Int>? {
        val m = Regex("""(\d+)\.(\d+)\.(\d+)""").matchEntire(text.orEmpty().trim().removePrefix("v")) ?: return null
        return m.groupValues.drop(1).map { it.toIntOrNull() ?: return null }
    }

    /**
     * What to tell the user about [bridge] (the version the bridge reported, empty from an older bridge
     * that does not report one) against [app] (this app's versionName), or null when there is nothing to
     * say: the same version, or this app's own version is not one (a local build).
     */
    fun mismatch(app: String?, bridge: String?): String? {
        val mine = parse(app) ?: return null
        val theirs = parse(bridge)
        val update = "Update the bridge with  node bridge/bridge.js --update  on the computer."
        if (theirs == null) {
            return "This app is version $app. The bridge did not report a version, so it is an older release (versions are reported from 2.1.0 on). $update"
        }
        if (theirs == mine) return null
        val order = (0..2).map { mine[it].compareTo(theirs[it]) }.firstOrNull { it != 0 } ?: 0
        val head = "This app is version $app and the bridge is ${theirs.joinToString(".")}; they work best when they match. "
        return head + if (order > 0) update else "Update the apps: the same release has the watch and phone apps."
    }
}
