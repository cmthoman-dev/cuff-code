plugins {
    id("com.android.application") version "9.5.3" apply false
    // The Kotlin compiler comes with AGP's built-in Kotlin (there is no kotlin.android plugin any
    // more); declaring the Compose compiler plugin here pins that Kotlin version for every module.
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    // Renders the watch screens on the PC for the user guide (app/src/test/.../GuideScreens.kt).
    id("io.github.takahirom.roborazzi") version "1.80.0" apply false
}
