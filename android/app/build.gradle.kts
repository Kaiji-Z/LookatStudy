plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.lookatstudy.launcher"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.lookatstudy.launcher"
        minSdk = 26
        targetSdk = 34
        // CI 注入递增版本号(-PversionCode=run_number);本地默认历史基线 3(覆盖安装允许相等)
        versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 3
        versionName = (project.findProperty("versionName") as String?) ?: "0.11.0"
    }

    aaptOptions {
        // 内置 termux.apk 原样打进包(解压安装用),不要被 aapt 二次压缩
        noCompress("apk")
    }

    signingConfigs {
        create("release") {
            // 固定发布密钥随仓库提交(Termux 官方 GitHub Release 同款思路)。
            // 旧方案用 debug 签名:CI runner 每次全新 ~/.android/debug.keystore,签名次次不同,
            // Android 拒绝覆盖安装 = 用户每次升级都要卸载重装。keystore 本身公开,密码无保密价值;
            // 换来任何环境(CI/本地/fork)构建产物同签名,永久可覆盖升级。
            // 证书指纹 SHA256: 17:02:A3:FE:4C:E0:83:76:E6:C8:84:30:45:7E:DC:69:DF:0B:2A:87:27:4E:68:9D:27:52:A0:9D:EF:C2:0E:C1
            storeFile = rootProject.file("launcher.keystore")
            storePassword = "pW5hQR22c1wlUeuu"
            keyAlias = "lookatstudy"
            keyPassword = "pW5hQR22c1wlUeuu"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.browser:browser:1.8.0")
}
