plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("io.github.takahirom.roborazzi")
}

// The release key (local.properties or environment; the debug key when unset). Shared with :mobile.
apply(from = rootProject.file("gradle/release-signing.gradle.kts"))
@Suppress("UNCHECKED_CAST")
val releaseKeystore = extra["releaseKeystore"] as Map<String, Any?>?

// The open-source licence list of the libraries in the APK, bundled as an asset (gradle/licences.gradle.kts).
apply(from = rootProject.file("gradle/licences.gradle.kts"))
androidComponents {
    onVariants { variant ->
        val capital = variant.name.replaceFirstChar { it.uppercase() }
        variant.sources.assets?.addGeneratedSourceDirectory(tasks.named("generateLicences$capital")) { task ->
            task.extensions.extraProperties["assetsDir"] as org.gradle.api.file.DirectoryProperty
        }
    }
}

// Optional build-time defaults so you never have to type them on the watch:
//   ./gradlew assembleDebug -PbridgeUrl=https://... -PbridgeToken=...
fun prop(name: String) = (project.findProperty(name) as String? ?: "").replace("\\", "\\\\").replace("\"", "\\\"")

android {
    namespace = "dev.cuffcode"
    compileSdk = 37

    defaultConfig {
        applicationId = "dev.cuffcode"
        minSdk = 26
        targetSdk = 36
        // Both apps take the version from the VERSION file (build.gradle.kts), or -PappVersionName / -PappVersionCode.
        versionCode = rootProject.property("appVersionCode").toString().toInt()
        versionName = rootProject.property("appVersionName").toString()
        buildConfigField("String", "BRIDGE_URL", "\"${prop("bridgeUrl")}\"")
        buildConfigField("String", "BRIDGE_TOKEN", "\"${prop("bridgeToken")}\"")
    }
    signingConfigs {
        releaseKeystore?.let { key ->
            create("release") {
                storeFile = key["storeFile"] as File
                storePassword = key["storePassword"] as String
                keyAlias = key["keyAlias"] as String
                keyPassword = key["keyPassword"] as String
            }
        }
    }
    buildTypes {
        // Debug builds of Compose are slow to scroll; use release on the watch. It is signed with
        // the release key if one is configured, else with the debug key. Either way it must be the
        // same key as the phone app, so the two can talk over the Data Layer.
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_25
        targetCompatibility = JavaVersion.VERSION_25
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all { it.maxHeapSize = "4g" }
    }
    // The demo video's footage (demo/android): only with -Pdemo, never in the app's own test runs.
    if (project.hasProperty("demo")) sourceSets["test"].kotlin.directories.add("../demo/android")
    lint {
        // No FragmentActivity here: VoiceActivity's permission request runs on ComponentActivity.
        disable += "InvalidFragmentVersionForActivityResult"
    }
}

dependencies {
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.wear.compose:compose-material:1.7.2")
    implementation("androidx.wear.compose:compose-foundation:1.7.2")
    implementation("androidx.wear:wear-input:1.2.0")
    // Ambient mode: the chat stays on (dimmed) while the screen sleeps waiting for a voice reply.
    implementation("androidx.wear:wear:1.4.0")
    // ...kept in front past the first minute by an ongoing activity while the reply is awaited.
    implementation("androidx.wear:wear-ongoing:1.1.0")
    implementation("com.google.android.gms:play-services-wearable:20.0.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("androidx.wear.tiles:tiles:1.6.2")
    implementation("androidx.wear.protolayout:protolayout:1.4.2")
    implementation("androidx.wear.protolayout:protolayout-material:1.4.2")
    implementation("androidx.concurrent:concurrent-futures:1.3.0")
    // Installs the Compose libraries' baseline profiles, so lists scroll smoothly from the first run.
    implementation("androidx.profileinstaller:profileinstaller:1.4.1")

    // The user guide's pictures: the real screens drawn on the PC against a pretend bridge.
    //   ./gradlew :app:recordRoborazziDebug   (pictures land in docs/guide/screens)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.80.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.80.0")
    testImplementation("androidx.compose.ui:ui-test-junit4:1.10.0")
    testImplementation("org.mockito:mockito-core:5.25.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest:1.10.0")
}
