// The plugin classpath is locked too (buildscript-gradle.lockfile): a new transitive plugin dependency fails the build.
buildscript {
    configurations.classpath {
        resolutionStrategy.activateDependencyLocking()
    }
}

plugins {
    id("com.android.application") version "9.5.3" apply false
}
