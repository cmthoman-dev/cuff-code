package dev.cuffcode

/**
 * One version for the whole product: the apps, the bridge and the plugin are released together and
 * carry the same number. The bridge says its own (the `version` of `GET /api/settings`), and how it is
 * updated (`channel`: "release" for an install from a release bundle, "git" for a git checkout); when its
 * version differs from this app's, the phone says so, gently, where it pairs: nothing stops working, the
 * two just work best at the same version. The advice fits the channel: a checkout is updated with git, and
 * a checkout ahead of this app is the developer's own version, which no release has yet.
 */
object VersionNotice {
    /**
     * `major.minor.patch` as numbers, or null. A release candidate's app is named for its candidate
     * ("2.1.0-rc.3") and counts as the version it is a candidate for, which is what its bridge reports.
     */
    fun parse(text: String?): List<Int>? {
        val m = Regex("""(\d+)\.(\d+)\.(\d+)(?:-rc\.\d+)?""").matchEntire(text.orEmpty().trim().removePrefix("v")) ?: return null
        return m.groupValues.drop(1).take(3).map { it.toIntOrNull() ?: return null }
    }

    /**
     * What to tell the user about [bridge] (the version the bridge reported, empty from an older bridge
     * that does not report one) against [app] (this app's versionName), or null when there is nothing to
     * say: the same version, this app's own version is not one (a local build), or a git checkout that is
     * ahead of this app. [channel] is the bridge's "git" or "release" (empty from a bridge that does not say).
     */
    fun mismatch(app: String?, bridge: String?, channel: String? = ""): String? {
        val mine = parse(app) ?: return null
        val theirs = parse(bridge)
        val git = channel == "git"
        val update = when (channel) {
            "git" -> "The bridge runs from a git checkout: update it with  git pull  and restart it (node bridge/start.js --restart)."
            "release" -> "Update the bridge with  node bridge/bridge.js --update  on the computer."
            else -> "Update the bridge on the computer: node bridge/bridge.js --update for an install from a release, git pull for a git checkout."
        }
        if (theirs == null) {
            return "This app is version $app. The bridge did not report a version, so it is an older release (versions are reported from 2.1.0 on). $update"
        }
        if (theirs == mine) return null
        val order = (0..2).map { mine[it].compareTo(theirs[it]) }.firstOrNull { it != 0 } ?: 0
        // A checkout ahead of the app is a version in the making: there are no apps of it to install.
        if (order < 0 && git) return null
        val head = "This app is version $app and the bridge is ${theirs.joinToString(".")}; they work best when they match. "
        return head + if (order > 0) update else "Update the apps: the same release has the watch and phone apps."
    }
}
