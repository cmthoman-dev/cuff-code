// Patched versions of libraries the build plugins above pull in for themselves (AGP, mostly). They
// run only while building, and none of them goes into an APK, but the plugins still ask for versions
// with published advisories. A constraint only raises a version; drop a line once the plugins ask
// for that version or newer.
buildscript {
    dependencies {
        constraints {
            classpath("org.bouncycastle:bcprov-jdk18on:1.85")
            classpath("org.bouncycastle:bcpkix-jdk18on:1.85")
            classpath("org.bouncycastle:bcutil-jdk18on:1.85")
            classpath("com.google.guava:guava:33.7.2-jre")
            classpath("org.bitbucket.b_c:jose4j:0.9.6")
            classpath("org.jdom:jdom2:2.0.6.1")
            classpath("org.apache.commons:commons-lang3:3.18.0")
            classpath("org.apache.httpcomponents:httpclient:4.5.14")
        }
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
