package dev.cuffcode

import android.content.Context
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DeviceParametersBuilders.DeviceParameters
import androidx.wear.protolayout.DimensionBuilders.degrees
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.protolayout.material.Chip
import androidx.wear.protolayout.material.ChipColors
import androidx.wear.protolayout.material.Colors
import androidx.wear.protolayout.material.CompactChip
import androidx.wear.protolayout.material.Text
import androidx.wear.protolayout.material.Typography
import androidx.wear.protolayout.material.layouts.PrimaryLayout
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The Claude tile: what's most recently active (your sessions and Claude Projects), with a
 * New chat button. Taps open the app at that session or project.
 */
class SessionsTileService : TileService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    override fun onTileRequest(requestParams: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> =
        CallbackToFutureAdapter.getFuture { completer ->
            val job = scope.launch {
                try {
                    val settings = Settings(this@SessionsTileService)
                    val api = Api(settings, applicationContext)
                    // The home list the phone left while the app was away: the bridge is then asked only
                    // whether that is still the one (a few bytes), not for the whole list.
                    if (settings.configured) kotlinx.coroutines.withContext(Dispatchers.IO) { Live.snapshot(applicationContext, api.homeSavedAt()) }
                    val fresh = if (settings.configured) withTimeoutOrNull(20_000) { runCatching { api.home() }.getOrNull() } else null
                    val home = fresh ?: api.savedHome()?.let { runCatching { Parse.home(it) }.getOrNull() }
                    val layout = layout(this@SessionsTileService, requestParams.deviceConfiguration, home, settings.configured, fresh != null, settings.weeklyRing)
                    completer.set(
                        TileBuilders.Tile.Builder()
                            .setResourcesVersion(RESOURCES)
                            .setFreshnessIntervalMillis(10 * 60_000L)
                            .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout))
                            .build(),
                    )
                } catch (e: Throwable) {
                    completer.setException(e)
                }
            }
            completer.addCancellationListener({ job.cancel() }, Runnable::run)
            "claude tile"
        }

    override fun onTileResourcesRequest(requestParams: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        CallbackToFutureAdapter.getFuture { completer ->
            completer.set(ResourceBuilders.Resources.Builder().setVersion(RESOURCES).build())
            "claude tile resources"
        }

    private data class Entry(val title: String, val detail: String, val updated: Long, val extras: Map<String, String>)

    private fun layout(context: Context, device: DeviceParameters, home: Home?, configured: Boolean, live: Boolean, ring: Boolean): LayoutElementBuilders.LayoutElement {
        val entries = home?.let { h ->
            val sessions = h.sessions.map {
                val extras = mapOf(
                    "open" to "chat", "project" to it.project, "session" to it.id, "title" to it.title,
                    "cloud" to it.cloud, "helpers" to (it.helpers + it.threads).toString(),
                )
                Entry(it.title, describe(it), it.updated, extras)
            }
            val projects = h.projects.map {
                Entry(it.name, describe(it), it.updated, mapOf("open" to "project", "id" to it.id, "title" to it.name))
            }
            (sessions + projects).sortedByDescending { it.updated }.take(2)
        }.orEmpty()
        val working = home?.let { h -> h.sessions.count { it.busy } + h.projects.count { it.busy } } ?: 0
        // Stopped on a question for you: that comes before what is working.
        val asking = home?.let { h -> h.sessions.count { it.asking } + h.projects.count { it.asking } } ?: 0

        val label = when {
            !configured -> "Set up the bridge"
            home == null -> "Can't reach bridge"
            asking > 0 -> if (asking == 1) "1 needs you" else "$asking need you"
            working > 0 -> "$working working"
            live -> "Cuff Code"
            else -> "Cuff Code offline"
        }
        val content = LayoutElementBuilders.Column.Builder().setWidth(expand())
        entries.forEachIndexed { i, e ->
            if (i > 0) content.addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(4f)).build())
            content.addContent(
                Chip.Builder(context, launch("open:${e.extras.values.joinToString(":")}", e.extras), device)
                    .setPrimaryLabelContent(e.title)
                    .setSecondaryLabelContent(e.detail)
                    .setChipColors(ChipColors.secondaryChipColors(TILE_COLORS))
                    .setWidth(expand())
                    .build(),
            )
        }
        if (entries.isEmpty()) {
            content.addContent(
                Text.Builder(context, if (configured) "Nothing yet" else "Open Cuff Code")
                    .setTypography(Typography.TYPOGRAPHY_CAPTION1)
                    .setColor(argb(TILE_COLORS.onSurface))
                    .build(),
            )
        }

        // New chat opens the app's chooser: a plain chat or a Claude Code session.
        val newChat = if (home != null) mapOf("open" to "new") else emptyMap()
        val body = PrimaryLayout.Builder(device)
            .setPrimaryLabelTextContent(
                Text.Builder(context, label)
                    .setTypography(Typography.TYPOGRAPHY_CAPTION1)
                    .setColor(argb(TILE_COLORS.primary))
                    // A tap on the title opens the app on Home, whatever was open in it before.
                    .setModifiers(
                        ModifiersBuilders.Modifiers.Builder()
                            .setClickable(launch("home", mapOf("open" to "home")))
                            .setPadding(ModifiersBuilders.Padding.Builder().setAll(dp(6f)).build())
                            .build(),
                    )
                    .build(),
            )
            .setContent(content.build())
            .setPrimaryChipContent(
                CompactChip.Builder(context, if (home != null) "New chat" else "Open", launch("new", newChat), device)
                    .setChipColors(ChipColors.primaryChipColors(TILE_COLORS))
                    .build(),
            )
            .build()

        // Weekly usage as a thin ring around the edge: a dim full circle, and the used share over
        // it starting from 12 o'clock. Drawn under the layout so it never takes a tap. The app's
        // Display options can turn it off.
        val weekly = if (ring) home?.weekly ?: -1 else -1
        if (weekly < 0) return body
        val ring = { sweep: Float, color: Int ->
            LayoutElementBuilders.Arc.Builder()
                .setAnchorAngle(degrees(0f))
                .setAnchorType(LayoutElementBuilders.ARC_ANCHOR_START)
                .addContent(
                    LayoutElementBuilders.ArcLine.Builder()
                        .setLength(degrees(sweep))
                        .setThickness(dp(3f))
                        .setColor(argb(color))
                        .build(),
                )
                .build()
        }
        val used = when {
            weekly >= 90 -> 0xFFE5484D.toInt() // nearly out
            weekly >= 75 -> 0xFFF5A524.toInt()
            else -> TILE_COLORS.primary
        }
        val box = LayoutElementBuilders.Box.Builder().setWidth(expand()).setHeight(expand())
            .addContent(ring(360f, 0x33FFFFFF))
        if (weekly > 0) box.addContent(ring(360f * weekly / 100f, used))
        // A dark dot every 5% of the ring, like the app's.
        for (i in 0 until 20) {
            box.addContent(
                LayoutElementBuilders.Arc.Builder()
                    .setAnchorAngle(degrees(i * 18f))
                    .setAnchorType(LayoutElementBuilders.ARC_ANCHOR_CENTER)
                    .addContent(
                        LayoutElementBuilders.ArcLine.Builder()
                            .setLength(degrees(0.3f))
                            .setThickness(dp(2.2f))
                            .setColor(argb(0xFF000000.toInt()))
                            .build(),
                    )
                    .build(),
            )
        }
        return box.addContent(body).build()
    }

    private fun launch(id: String, extras: Map<String, String>): ModifiersBuilders.Clickable {
        val activity = ActionBuilders.AndroidActivity.Builder()
            .setPackageName(packageName)
            .setClassName(MainActivity::class.java.name)
        extras.forEach { (k, v) -> activity.addKeyToExtraMapping(k, ActionBuilders.AndroidStringExtra.Builder().setValue(v).build()) }
        return ModifiersBuilders.Clickable.Builder()
            .setId(id)
            .setOnClick(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build())
            .build()
    }

    private companion object {
        const val RESOURCES = "1"

        /** Teal on dark slate, like the app (see [CuffPalette]); chip text on the teal is dark. */
        val TILE_COLORS = Colors(CuffPalette.TEAL.toInt(), CuffPalette.ON_TEAL.toInt(), CuffPalette.SLATE_RAISED.toInt(), 0xFFE6ECF2.toInt())
    }
}
