package dev.cuffcode

/**
 * Where dictation goes on a watch that never chose. Before there was a setting, every dictation went to the
 * computer first, so a watch updated from then keeps doing that when the speech server is installed there; a new
 * install starts on the watch. Decided once and kept as the setting, which Settings, Dictation changes.
 */
object DictationUpgrade {
    /**
     * The setting to store, or null to decide later. [chosen]: it was decided before. [everPaired]: the watch has
     * a bridge address (an update; a new install has none). [installed]: what the bridge says of its speech
     * server, null when it cannot be asked yet (not paired again since https, or not reachable).
     */
    fun decide(chosen: Boolean, everPaired: Boolean, installed: Boolean?): Boolean? = when {
        chosen -> null
        !everPaired -> false
        else -> installed
    }

    suspend fun run(settings: Settings, api: Api) {
        if (settings.dictationChosen) return
        val everPaired = settings.url.isNotEmpty()
        val installed = if (everPaired && settings.configured) api.setup()?.dictation else null
        decide(false, everPaired, installed)?.let { settings.computerDictation = it }
    }
}
