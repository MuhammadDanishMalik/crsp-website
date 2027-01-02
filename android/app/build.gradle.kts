plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val apiUrl = providers.gradleProperty("CRSP_API_URL")

android {
    namespace = "pk.crsp.app"
    compileSdk = 37
    defaultConfig {
        applicationId = "pk.crsp.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }
    buildTypes {
        // 10.0.2.2 is "this computer" as seen from the emulator
        debug { buildConfigField("String", "API_URL", "\"${apiUrl.getOrElse("http://10.0.2.2:3000")}\"") }
        release {
            // must be https; pass -PCRSP_API_URL=https://… when building a release
            buildConfigField("String", "API_URL", "\"${apiUrl.getOrElse("https://set-CRSP_API_URL.invalid")}\"")
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
    implementation("io.coil-kt.coil3:coil-compose:3.6.2")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.6.2")
}
