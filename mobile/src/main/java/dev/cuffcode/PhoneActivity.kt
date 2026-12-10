package dev.cuffcode

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/**
 * Opened once after install so the relay service can start. Pairs the watch with the bridge
 * (scan the code on the bridge's setup page, or paste its link), and is where you turn on
 * Notification access, which is what lets Android keep this app running in the background so the
 * computer can reach the watch through it. No notification is read.
 */
class PhoneActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var button: Button
    private lateinit var pairStatus: TextView
    private lateinit var versions: TextView
    private lateinit var paste: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        status = TextView(this).apply { textSize = 16f }
        button = Button(this).apply {
            setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
        }
        pairStatus = TextView(this).apply { textSize = 16f }
        versions = TextView(this).apply { textSize = 16f }
        paste = EditText(this).apply {
            hint = "cuffcode://pair?url=…"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
        }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
            addView(TextView(this@PhoneActivity).apply {
                text = "Cuff Code relay is installed.\n\nThe watch app sends its requests through this phone, " +
                    "so they use whatever network the phone is on.\n"
                textSize = 16f
            })
            addView(TextView(this@PhoneActivity).apply {
                text = "Pair the watch\n"
                textSize = 20f
            })
            addView(TextView(this@PhoneActivity).apply {
                text = "On the computer, open the bridge's setup page (http://localhost:8477/setup), press " +
                    "Show pairing code, then scan it here. This sends the bridge's address and token to the watch; " +
                    "no adb or typing needed.\n"
                textSize = 16f
            })
            addView(Button(this@PhoneActivity).apply {
                text = "Scan pairing code"
                setOnClickListener { scan() }
            })
            addView(TextView(this@PhoneActivity).apply {
                text = "\nNo camera, or the scan fails? Paste the pairing link instead:"
                textSize = 14f
            })
            addView(paste)
            addView(Button(this@PhoneActivity).apply {
                text = "Pair with this link"
                setOnClickListener { pair(paste.text.toString(), false) }
            })
            addView(Button(this@PhoneActivity).apply {
                text = "Paste from clipboard"
                setOnClickListener {
                    val clip = getSystemService(ClipboardManager::class.java).primaryClip
                    paste.setText(clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this@PhoneActivity)?.toString().orEmpty())
                }
            })
            addView(pairStatus)
            addView(TextView(this@PhoneActivity).apply { text = "\n"; textSize = 16f })
            addView(status)
            addView(button)
            addView(TextView(this@PhoneActivity).apply { text = "\n"; textSize = 16f })
            addView(TextView(this@PhoneActivity).apply { text = "Versions"; textSize = 20f })
            addView(versions)
            addView(TextView(this@PhoneActivity).apply { text = "\n"; textSize = 16f })
            addView(Button(this@PhoneActivity).apply {
                text = "Open-source licences"
                setOnClickListener { showLicences() }
            })
        }
        setContentView(ScrollView(this).apply {
            addView(column)
            // Targeting Android 15+ draws this screen edge to edge; keep it clear of the status and navigation bars.
            if (Build.VERSION.SDK_INT >= 30) {
                clipToPadding = false
                setOnApplyWindowInsetsListener { view, insets ->
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                    WindowInsets.CONSUMED
                }
            }
        })
        // Not again when the screen turns: the link that opened the app has been dealt with.
        if (savedInstanceState == null) pairFrom(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        pairFrom(intent)
    }

    /** Opened from a pairing link (a tap on it, or the camera app): ask before sending it on. */
    private fun pairFrom(intent: Intent?) {
        val text = intent?.dataString ?: return
        paste.setText(text)
        pair(text, true)
    }

    /**
     * The licences of the libraries in this app: the project's own notice, then each library and its licence
     * (a file written at build time, bundled as an asset; see gradle/licences.gradle.kts).
     */
    private fun showLicences() {
        val text = try {
            assets.open("open_source_licences.txt").use { it.readBytes().toString(Charsets.UTF_8) }
        } catch (e: Exception) {
            "The licence list is missing from this build."
        }
        val pad = (16 * resources.displayMetrics.density).toInt()
        val body = TextView(this).apply {
            this.text = text
            textSize = 13f
            setTextIsSelectable(true)
            setPadding(pad, pad, pad, pad)
        }
        AlertDialog.Builder(this)
            .setTitle("Open-source licences")
            .setView(ScrollView(this).apply { addView(body) })
            .setPositiveButton("Close", null)
            .show()
    }

    private fun scan() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { code -> paste.setText(code.rawValue.orEmpty()); pair(code.rawValue, false) }
            .addOnCanceledListener { pairStatus.text = "\nScan cancelled." }
            .addOnFailureListener { pairStatus.text = "\nThe scanner could not start (${it.message}). Paste the pairing link instead." }
    }

    /**
     * Sends the link's address and token to the watch. [confirm] asks first, for a link that came
     * from outside this app: another app could otherwise point the watch at a bridge of its own.
     */
    private fun pair(text: String?, confirm: Boolean) {
        val link = Pairing.parse(text)
        if (link == null) {
            pairStatus.text = if (Pairing.isOld(text)) {
                "\nThat code is from a bridge that did not use https yet (no pin in it). Update the bridge, restart it, and scan the new code on its setup page."
            } else {
                "\nThat is not a pairing link. It starts with cuffcode://pair and comes from the bridge's setup page."
            }
            paste.setText("") // it may hold a token
            return
        }
        // Where the watch would be pointed, as parsed (not as written in the link).
        val where = link.address.hostPort
        if (confirm) {
            AlertDialog.Builder(this)
                .setTitle("Pair the watch?")
                .setMessage("The watch will use the bridge at $where, with the key whose pin starts ${link.pinStart}… (the bridge's setup page shows it under Checks). Only continue if you opened this link from your own bridge's setup page.")
                .setPositiveButton("Pair") { _, _ -> send(link) }
                .setNegativeButton("Cancel") { _, _ -> paste.setText("") } // the link holds the token
                .setOnCancelListener { paste.setText("") }
                .show()
        } else {
            send(link)
        }
    }

    private fun send(link: BridgeUrl.Link) {
        pairStatus.text = "\nPairing with ${link.address.hostPort}…"
        Thread {
            val result = try { Pairing.run(this, link) } catch (e: Exception) { "Pairing failed: ${e.message ?: e.javaClass.simpleName}" }
            runOnUiThread {
                pairStatus.text = "\n$result"
                // The link holds the token: don't leave it in the box once it has been used.
                paste.setText("")
            }
        }.start()
    }

    override fun onResume() {
        super.onResume()
        val on = KeepAliveListener.isEnabled(this)
        status.text = if (on) {
            "Stay connected: on. Android keeps this app running, so the computer can reach the watch through it. No notification is read."
        } else {
            "Stay connected: off. Android stops this app in the background, so news from the computer reaches the watch late. " +
                "Allow Notification access for Cuff Code to keep it running. No notification is read."
        }
        button.text = if (on) "Notification access settings" else "Allow notification access"
        showVersions()
    }

    /** This app's version at once; the bridge's and the watch app's once the bridge has said them. */
    private fun showVersions() {
        val mine = AppVersion.of(this)
        versions.text = VersionLines.of(mine, null)
        val origin = Bridge.origin(this)
        val token = Poll.token(this)
        if (origin.isEmpty() || token.isEmpty()) { versions.text = VersionLines.of(mine, Versions()); return }
        Thread {
            val got = try {
                val conn = Bridge.open(this, "$origin/api/settings")
                try {
                    conn.connectTimeout = 5_000
                    conn.readTimeout = 8_000
                    conn.setRequestProperty("Authorization", "Bearer $token")
                    if (conn.responseCode == 200) Versions.of(org.json.JSONObject(conn.inputStream.use { it.readBytes().take(64 * 1024).toByteArray().toString(Charsets.UTF_8) })) else Versions()
                } finally {
                    conn.disconnect()
                }
            } catch (e: Exception) {
                Versions()
            }
            runOnUiThread { versions.text = VersionLines.of(mine, got) }
        }.start()
    }

}
