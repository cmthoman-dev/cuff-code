// Open-source licence report for an app, built from the libraries that really go into it.
// Applied from app/ and mobile/ build.gradle.kts. For the debug and the release build it adds a task that:
//   - takes the build's resolved runtime classpath (what the APK is made from),
//   - reads each library's POM (and its parent POMs) for the licence it declares,
//   - writes one plain-text file, which the module bundles in the APK as the asset
//     open_source_licences.txt (see the androidComponents block in the module's build file).
// The apps show that file (Settings > Licences), and the release workflow attaches the release one.
// No plugin and no runtime dependency: the work is done here, at build time, from the Maven POMs.
//
// Layout of the file: blocks separated by a blank line. The title, the project's own notice
// (gradle/licences/NOTICE-header.txt), one line of explanation, then one block per library
// ("group:artifact version", its licence, the licence's link), then the full text of the Apache
// License 2.0 once (gradle/licences/Apache-2.0.txt).

import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.ListProperty
import org.gradle.api.tasks.*
import org.w3c.dom.Element
import javax.xml.parsers.DocumentBuilderFactory

abstract class LicenceReport : DefaultTask() {
    @get:Input abstract val libraries: ListProperty<String>
    @get:InputFile abstract val header: RegularFileProperty
    @get:InputFile abstract val apacheText: RegularFileProperty
    /** A text file for each library whose licence must be reproduced in full: <group>_<artifact>.txt. */
    @get:InputDirectory abstract val libraryTexts: DirectoryProperty
    @get:OutputDirectory abstract val assetsDir: DirectoryProperty

    /** A POM's own <licenses>, or the nearest parent's when it has none. */
    private fun pomLicences(coordinates: String, seen: MutableSet<String> = mutableSetOf()): List<Pair<String, String>> {
        if (!seen.add(coordinates) || seen.size > 6) return emptyList()
        val pom = try {
            project.configurations.detachedConfiguration(project.dependencies.create("$coordinates@pom"))
                .also { it.isTransitive = false }.singleFile
        } catch (e: Exception) {
            return emptyList()
        }
        val builder = DocumentBuilderFactory.newInstance().apply {
            // A POM is data from the network: no DTDs, no external entities.
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            isNamespaceAware = false
        }.newDocumentBuilder()
        val root = builder.parse(pom).documentElement
        fun child(parent: Element, name: String): Element? {
            val nodes = parent.childNodes
            for (i in 0 until nodes.length) (nodes.item(i) as? Element)?.takeIf { it.tagName == name }?.let { return it }
            return null
        }
        fun text(parent: Element?, name: String) = parent?.let { child(it, name) }?.textContent?.trim().orEmpty()
        val found = child(root, "licenses")?.let { list ->
            val out = mutableListOf<Pair<String, String>>()
            for (i in 0 until list.childNodes.length) {
                val licence = list.childNodes.item(i) as? Element ?: continue
                val name = text(licence, "name")
                val url = text(licence, "url")
                if (name.isNotEmpty() || url.isNotEmpty()) out += name to url
            }
            out
        }.orEmpty()
        if (found.isNotEmpty()) return found
        val parent = child(root, "parent") ?: return emptyList()
        val group = text(parent, "groupId")
        val artifact = text(parent, "artifactId")
        val version = text(parent, "version")
        if (group.isEmpty() || artifact.isEmpty() || version.isEmpty() || version.contains('$')) return emptyList()
        return pomLicences("$group:$artifact:$version", seen)
    }

    /** Terms the POMs name that are not open-source licences: Google's SDK and ML Kit terms. The link is shown. */
    private val linkOnly = setOf("Android Software Development Kit License", "ML Kit Terms of Service")

    private fun isApache(name: String, url: String) =
        name.contains("Apache", ignoreCase = true) || url.contains("apache.org/licenses/LICENSE-2.0", ignoreCase = true)

    @TaskAction
    fun write() {
        val newline = "\n"
        val blocks = mutableListOf<String>()
        blocks += "Open-source licences"
        blocks += header.get().asFile.readText().trim().replace("\r\n", newline)
        blocks += "This app is built with the open-source libraries below. Each is used under the licence it " +
            "declares. The full text of the Apache License 2.0, which covers most of them, follows the list."
        var missing = 0
        val texts = mutableListOf<String>()
        for (coordinates in libraries.get()) {
            val licences = pomLicences(coordinates)
            val lines = StringBuilder(coordinates.replaceFirst(Regex(":([^:]*)$"), " $1"))
            if (licences.isEmpty()) {
                missing++
                lines.append(newline).append("Licence: not declared in its POM")
            }
            val own = libraryTexts.get().asFile.resolve(coordinates.substringBeforeLast(':').replace(':', '_') + ".txt")
            for ((name, url) in licences) {
                val label = if (isApache(name, url)) "Apache-2.0" else name.ifEmpty { "see link" }
                lines.append(newline).append("Licence: ").append(label)
                when {
                    // Apache-2.0's text is in the file once.
                    label == "Apache-2.0" -> {}
                    // A licence that asks for its notice to travel with the binary: the text follows the list.
                    own.isFile -> lines.append(" (text below)")
                    // Terms that are not open-source licences: the POM's link is all there is.
                    label in linkOnly -> if (url.isNotEmpty()) lines.append(newline).append(url)
                    else -> throw GradleException(
                        "$coordinates declares the licence \"$label\", which this report does not know. Read it, then either " +
                            "put its text in ${own.relativeTo(project.rootDir)} or add the name to linkOnly in gradle/licences.gradle.kts."
                    )
                }
            }
            if (own.isFile && licences.none { isApache(it.first, it.second) }) {
                texts += coordinates.substringBeforeLast(':') + " licence" + newline + own.readText().trim().replace("\r\n", newline)
            }
            blocks += lines.toString()
        }
        blocks += "Apache License 2.0" + newline + apacheText.get().asFile.readText().trim().replace("\r\n", newline)
        blocks += texts
        val dir = assetsDir.get().asFile
        dir.mkdirs()
        dir.resolve("open_source_licences.txt").writeText(blocks.joinToString(newline + newline) + newline, Charsets.UTF_8)
        if (missing > 0) logger.warn("$missing libraries declare no licence in their POM; the list says so.")
    }
}

val licenceDir = rootProject.file("gradle/licences")

// One task per build type; the module wires the output in as an asset.
for (variant in listOf("debug", "release")) {
    val capital = variant.replaceFirstChar { it.uppercase() }
    tasks.register<LicenceReport>("generateLicences$capital") {
        group = "documentation"
        description = "Writes the open-source licence list of the $variant build (bundled in the APK as an asset)."
        // The library list is an input, so the file is rewritten when a dependency changes.
        libraries.set(provider {
            configurations.getByName("${variant}RuntimeClasspath").incoming.resolutionResult.allComponents.map { it.id }
                .filterIsInstance<ModuleComponentIdentifier>().map { "${it.group}:${it.module}:${it.version}" }.distinct().sorted()
        })
        header.set(licenceDir.resolve("NOTICE-header.txt"))
        apacheText.set(licenceDir.resolve("Apache-2.0.txt"))
        libraryTexts.set(licenceDir.resolve("libraries"))
        // The module wires this output in as an asset directory (AGP picks the folder); the property is handed over by name.
        assetsDir.convention(layout.buildDirectory.dir("generated/licences/$variant/assets"))
        extensions.extraProperties.set("assetsDir", assetsDir)
        // The POMs are read through the project's repositories while the task runs.
        notCompatibleWithConfigurationCache("reads library POMs through the project's repositories")
    }
}
