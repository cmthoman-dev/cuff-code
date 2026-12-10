package dev.cuffcode

/** The phone app's Versions section: a line for each part. */
object VersionLines {
    /** [mine]: this app's version. [got]: what the bridge said, null while it is being asked. */
    fun of(mine: String, got: Versions?): String {
        val phone = "Phone app: " + mine.ifEmpty { Versions.NOT_KNOWN }
        if (got == null) return "$phone\nWatch app: looking…\nBridge: looking…"
        val watch = "Watch app: " + got.watch.ifEmpty { if (got.bridge.isEmpty()) Versions.NOT_KNOWN else "the bridge has not heard from it yet" }
        val bridge = "Bridge: " + got.bridgeLine("not reachable, or not paired yet")
        return "$phone\n$watch\n$bridge"
    }
}
