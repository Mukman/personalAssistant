import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mukman.assistant"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.mukman.assistant"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0.${System.getenv("GITHUB_RUN_NUMBER") ?: "0"}"
        ndk {
            // Real phones only, keeps the APK small.
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    // Optional fixed signing key (GitHub secrets), so a new APK installs over the
    // old one. Without it, the build uses the standard debug key.
    val keystoreFile = System.getenv("ANDROID_KEYSTORE_FILE")
    signingConfigs {
        if (!keystoreFile.isNullOrBlank()) {
            create("fixed") {
                storeFile = file(keystoreFile)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "assistant"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("fixed") ?: signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
    packaging {
        jniLibs.useLegacyPackaging = false
    }
}

dependencies {
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
}

// openWakeWord models (free; code Apache-2.0, pre-trained models CC BY-NC-SA 4.0,
// fine for personal use). Downloaded once at build time instead of stored in git.
val fetchWakeWordModels by tasks.registering {
    val dir = layout.projectDirectory.dir("src/main/assets/wakeword").asFile
    val base = "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/"
    val files = mapOf(
        "melspectrogram.onnx" to "melspectrogram.onnx",
        "embedding_model.onnx" to "embedding_model.onnx",
        "hey_jarvis.onnx" to "hey_jarvis_v0.1.onnx",
        "alexa.onnx" to "alexa_v0.1.onnx",
        "hey_mycroft.onnx" to "hey_mycroft_v0.1.onnx",
        "hey_rhasspy.onnx" to "hey_rhasspy_v0.1.onnx",
    )
    outputs.dir(dir)
    doLast {
        dir.mkdirs()
        for ((name, remote) in files) {
            val target = File(dir, name)
            if (target.exists() && target.length() > 0) continue
            logger.lifecycle("Downloading wake-word model $remote")
            URI(base + remote).toURL().openStream().use { input ->
                target.outputStream().use { input.copyTo(it) }
            }
        }
    }
}
tasks.named("preBuild") { dependsOn(fetchWakeWordModels) }
