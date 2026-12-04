package dev.cuffcode

import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The licence list built into the phone app (written at build time; see gradle/licences.gradle.kts). */
class LicencesTest {
    // Unit tests run in the module's folder.
    private val text = File("build/generated/assets/generateLicencesDebug/open_source_licences.txt").readText()

    @Test fun theListStartsWithTheProjectsOwnNoticeAndNamesTheMainLibraries() {
        assertTrue(text.startsWith("Open-source licences\n"))
        assertTrue(text.contains("Licensed under the Apache License, Version 2.0"))
        for (library in listOf(
            "com.google.android.gms:play-services-wearable",
            "com.google.android.gms:play-services-code-scanner",
            "org.jetbrains.kotlin:kotlin-stdlib",
        )) assertTrue("$library is missing", text.contains(library))
    }

    @Test fun everyLibraryStatesALicenceAndTheFullApacheTextIsIncluded() {
        assertFalse(text.contains("not declared in its POM"))
        assertTrue(text.contains("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION"))
    }
}
