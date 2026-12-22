import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
}

dependencyLocking {
    lockAllConfigurations()
}

// The wallet's web parts, made by `node build.mjs --phone` at the repository's root.
val webParts = rootDir.resolve("../dist-phone")

android {
    namespace = "com.cairnsubstrate.wallet"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.cairnsubstrate.wallet"
        minSdk = 29
        targetSdk = 37
        versionCode = 1
        // One version for both shells: the wallet's.
        versionName = (JsonSlurper().parse(rootDir.resolve("../package.json")) as Map<*, *>)["version"] as String
    }

    sourceSets {
        getByName("main").assets.directories.add(webParts.path)
        // The measuring app's own pages (`node android/measure/build.mjs`), in the debug build alone.
        getByName("debug").assets.directories.add(rootDir.resolve("../dist-phone-measure").path)
    }

    // Android's classes do nothing in the unit tests, where they would throw.
    testOptions { unitTests.isReturnDefaultValues = true }

    // AGP otherwise puts an encrypted dependency list into the APK signing block; the encryption is randomised, so two
    // builds of the same source would differ, and only Google can read it.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

tasks.named("preBuild") {
    doFirst { check(webParts.resolve("content-policy.txt").isFile) { "no web parts in $webParts: run `node build.mjs --phone` first" } }
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}
