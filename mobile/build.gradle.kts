plugins {
    id("com.android.application")
}

// The release key (local.properties or environment; the debug key when unset). Shared with :app.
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

// Phone-side relay. It must share the watch app's applicationId and signing key,
// or the Wear Data Layer will not deliver the watch's requests to it.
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
        // Signed with the same key as the watch app's release build: the release key if one is
        // configured, else the debug key.
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_25
        targetCompatibility = JavaVersion.VERSION_25
    }
}

// The licence test reads the generated list (see gradle/licences.gradle.kts).
tasks.matching { it.name == "testDebugUnitTest" }.configureEach { dependsOn("generateLicencesDebug") }

dependencies {
    implementation("com.google.android.gms:play-services-wearable:20.0.1")
    // Scans the pairing code on the bridge's setup page. Google's scanner runs in Play services, so
    // the app needs no camera permission.
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    testImplementation("junit:junit:4.13.2")
    // The relay's bridge and pin, kept in SharedPreferences (BridgeTest).
    testImplementation("org.robolectric:robolectric:4.18.1")
}
