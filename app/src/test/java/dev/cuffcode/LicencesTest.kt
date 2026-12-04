package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The licence list built into the app (written at build time from the libraries it is made of). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LicencesTest {
    private val text get() = Licences.read(ApplicationProvider.getApplicationContext<Context>())

    @Test fun theAssetIsThereAndStartsWithTheProjectsOwnNotice() {
        val blocks = Licences.blocks(text)
        assertEquals("Open-source licences", blocks[0])
        assertTrue(blocks.take(4).any { it.contains("Licensed under the Apache License, Version 2.0") })
    }

    @Test fun itNamesTheMainLibraries() {
        val t = text
        for (library in listOf(
            "androidx.wear.compose:compose-material",
            "androidx.wear.compose:compose-foundation",
            "androidx.wear.tiles:tiles",
            "com.google.android.gms:play-services-wearable",
            "org.jetbrains.kotlin:kotlin-stdlib",
            "org.jetbrains.kotlinx:kotlinx-coroutines-android",
        )) assertTrue("$library is missing", t.contains(library))
    }

    @Test fun aLicenceThatAsksForItsNoticeToTravelWithTheAppHasItsTextIncluded() {
        // ProtoLayout bundles protobuf, which is BSD-3-Clause: its copyright line and conditions must be in the app.
        val t = text
        assertTrue(t.contains("protolayout-external-protobuf 1.4.2\nLicence: BSD-3-Clause (text below)"))
        assertTrue(t.contains("Copyright 2008 Google Inc.  All rights reserved."))
    }

    @Test fun everyLibraryStatesALicenceAndTheFullApacheTextIsIncluded() {
        val t = text
        assertFalse("a library without a licence", t.contains("not declared in its POM"))
        assertTrue(t.contains("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION"))
        // Every block that names a library also names its licence.
        val libraries = Licences.blocks(t).filter { Regex("^[\\w.-]+:[\\w.-]+ \\d\\S*\n").containsMatchIn(it) }
        assertTrue(libraries.size > 30)
        for (block in libraries) assertTrue(block, block.contains("\nLicence: "))
    }
}
