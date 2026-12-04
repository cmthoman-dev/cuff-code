// Release signing for both apps (applied from app/ and mobile/ build.gradle.kts).
//
// The watch app and the phone app must be signed with the SAME key, or the Wear Data Layer will not
// deliver messages between them. This script reads one release keystore from local.properties
// (git-ignored) or from environment variables:
//
//   local.properties            environment variable
//   release.storeFile           CUFF_STORE_FILE        path to the keystore (.jks)
//   release.storePassword       CUFF_STORE_PASSWORD
//   release.keyAlias            CUFF_KEY_ALIAS
//   release.keyPassword         CUFF_KEY_PASSWORD
//
// local.properties wins over the environment. With none of the four set, release builds fall back to
// the debug key (and print a warning), which is fine on your own machine. See docs/SETUP.md,
// "Signing key".

val localProperties = java.util.Properties().also { properties ->
    val file = rootProject.file("local.properties")
    if (file.isFile) file.inputStream().use { properties.load(it) }
}

fun setting(property: String, variable: String): String? =
    (localProperties.getProperty(property) ?: System.getenv(variable))?.trim()?.takeIf { it.isNotEmpty() }

val storeFile = setting("release.storeFile", "CUFF_STORE_FILE")
val storePassword = setting("release.storePassword", "CUFF_STORE_PASSWORD")
val keyAlias = setting("release.keyAlias", "CUFF_KEY_ALIAS")
val keyPassword = setting("release.keyPassword", "CUFF_KEY_PASSWORD")

val given = listOf(storeFile, storePassword, keyAlias, keyPassword)
if (given.any { it != null } && given.any { it == null }) {
    throw GradleException(
        "Release signing is half configured: set all of release.storeFile, release.storePassword, " +
            "release.keyAlias and release.keyPassword (local.properties) or CUFF_STORE_FILE, " +
            "CUFF_STORE_PASSWORD, CUFF_KEY_ALIAS and CUFF_KEY_PASSWORD, or none of them."
    )
}

// The module reads this: null means "use the debug key".
extra["releaseKeystore"] = if (storeFile == null) {
    null
} else {
    val keystore = rootProject.file(storeFile)
    if (!keystore.isFile) throw GradleException("Release keystore not found: $keystore")
    mapOf("storeFile" to keystore, "storePassword" to storePassword, "keyAlias" to keyAlias, "keyPassword" to keyPassword)
}

if (storeFile == null) {
    gradle.taskGraph.whenReady {
        if (allTasks.any { it.project == project && it.name == "packageRelease" }) {
            logger.warn(
                "WARNING: ${project.path} release build is signed with the DEBUG key: no release keystore is " +
                    "configured (see docs/SETUP.md, \"Signing key\"). Fine for your own devices; do not publish this APK."
            )
        }
    }
}
