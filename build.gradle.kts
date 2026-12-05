// Patched versions of libraries the build tools pull in for themselves: the plugins below (AGP,
// mostly) and Android lint, which each module downloads on its own (androidLintTool). They run only
// while building, and none of them goes into an APK, but the tools still ask for versions with
// published advisories. The list is gradle/patched-libraries.txt. A constraint only raises a version;
// drop a line once the tools ask for that version or newer.
buildscript {
    dependencies {
        constraints {
            File(sourceFile!!.parentFile, "gradle/patched-libraries.txt").readLines().filter { it.isNotBlank() }
                .forEach { classpath(it.trim()) }
        }
    }
}
val patchedLibraries = file("gradle/patched-libraries.txt").readLines().filter { it.isNotBlank() }.map { it.trim() }
subprojects {
    configurations.matching { it.name == "androidLintTool" }.configureEach {
        patchedLibraries.forEach { dependencyConstraints.add(project.dependencies.constraints.create(it)) }
    }
}

// One version for the whole product: the VERSION file at the root (also what the bridge, the plugin and
// the release tag follow; scripts/check-version.js checks them). Both apps take versionName from it and
// versionCode = major*10000 + minor*100 + patch, so it only ever goes up. A release build passes the tag's
// version explicitly (-PappVersionName=2.1.0 -PappVersionCode=20100), and that wins; it has to be the same.
val productVersion = file("VERSION").readText().trim()
val versionParts = Regex("""(\d+)\.(\d+)\.(\d+)""").matchEntire(productVersion)?.destructured
    ?: throw GradleException("VERSION holds \"$productVersion\": it must look like 2.1.0.")
val (versionMajor, versionMinor, versionPatch) = versionParts.toList().map { it.toInt() }
if (versionMinor > 99 || versionPatch > 99) throw GradleException("VERSION $productVersion is out of range: minor and patch are 0 to 99.")
if (!project.hasProperty("appVersionName")) extra["appVersionName"] = productVersion
if (!project.hasProperty("appVersionCode")) extra["appVersionCode"] = (versionMajor * 10000 + versionMinor * 100 + versionPatch).toString()

plugins {
    id("com.android.application") version "9.5.3" apply false
    // The Kotlin compiler comes with AGP's built-in Kotlin (there is no kotlin.android plugin any
    // more); declaring the Compose compiler plugin here pins that Kotlin version for every module.
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    // Renders the watch screens on the PC for the user guide (app/src/test/.../GuideScreens.kt).
    id("io.github.takahirom.roborazzi") version "1.80.0" apply false
}
