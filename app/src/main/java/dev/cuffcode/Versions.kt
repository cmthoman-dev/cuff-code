package dev.cuffcode

import org.json.JSONObject

/**
 * The version of every part, for the About lists: the bridge's own and how it is updated, and the watch and phone
 * apps' as they last said them to the bridge (the `version`, `candidate`, `channel` and `apps` of `GET /api/settings`).
 * Empty where not known: an app the bridge has not heard from, or a bridge from before it kept them.
 */
data class Versions(val bridge: String = "", val candidate: String = "", val channel: String = "", val watch: String = "", val phone: String = "") {
    /** "2.2.0-rc.4 · release candidate", "2.2.0 · git checkout", "2.2.0", or [unknown]. */
    fun bridgeLine(unknown: String = NOT_KNOWN): String = when {
        bridge.isEmpty() -> unknown
        candidate.isNotEmpty() -> "$bridge-$candidate · release candidate"
        channel == "git" -> "$bridge · git checkout"
        else -> bridge
    }

    companion object {
        const val NOT_KNOWN = "Not known yet"

        fun of(settings: JSONObject): Versions {
            val apps = settings.optJSONObject("apps")
            return Versions(settings.optString("version"), settings.optString("candidate"), settings.optString("channel"), apps?.optString("watch").orEmpty(), apps?.optString("phone").orEmpty())
        }
    }
}
