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

plugins {
    id("com.android.application") version "9.5.3" apply false
    // The Kotlin compiler comes with AGP's built-in Kotlin (there is no kotlin.android plugin any
    // more); declaring the Compose compiler plugin here pins that Kotlin version for every module.
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    // Renders the watch screens on the PC for the user guide (app/src/test/.../GuideScreens.kt).
    id("io.github.takahirom.roborazzi") version "1.80.0" apply false
}
