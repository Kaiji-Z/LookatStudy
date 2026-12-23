package com.lookatstudy.launcher

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream

/**
 * 引导器主屏:状态卡 + 主操作三态
 *  1. Termux 未装 → 主按钮 = 安装 Termux(内置安装包)
 *  2. Termux 已装 → 主按钮 = 复制安装命令 + 跳 Termux
 *  「打开 LookatStudy」常驻(装完 Termux 才可用)
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusDot: android.view.View
    private lateinit var statusText: TextView
    private lateinit var actionButton: Button
    private lateinit var openWebButton: Button
    private lateinit var batteryRow: android.view.View
    private lateinit var batteryDot: android.view.View
    private lateinit var batteryText: TextView

    companion object {
        private const val TAG = "LookatStudy"
        private const val TERMUX_PACKAGE = "com.termux"
        private const val INSTALLER_URL =
            "https://github.com/Kaiji-Z/LookatStudy/releases/latest/download/install-termux.sh"

        /**
         * 一行安装(KaijiBot 式):预装 curl 直接拉脚本执行,直连失败走 ghproxy 回退
         * (脚本内部还会再做镜像/依赖/下载回退/保活配置)。
         *
         * 不碰 pkg/apt 装新 curl——预装 curl+libssl 是自洽快照,主动升级在不稳网络下会
         * 半升级出新 libcurl+旧 libssl 的断裂(v0.118.3 bootstrap 实测 CANNOT LINK
         * SSL_set_quic_tls_early_data_enabled)。仅当预装 curl 已断时才走修复分支
         * (TUNA 源 + full-upgrade 拉齐)。
         *
         * 脚本先落 $PREFIX/tmp 再 bash 执行,两跳下载全败时收尾 echo 指引——旧
         * (A || B) | bash 形态双败 = bash 吃空 stdin 静默退出 0,用户只见 curl 报错无去向。
         */
        private const val INSTALL_CMD =
            "curl --version >/dev/null 2>&1 || { echo \"deb https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main/ stable main\" > \$PREFIX/etc/apt/sources.list; " +
                "export DEBIAN_FRONTEND=noninteractive; apt-get update -y; " +
                "apt-get full-upgrade -y -o Dpkg::Options::=--force-confold; }; " +
                "S=\$PREFIX/tmp/lookatstudy-install.sh; " +
                "(curl -fsSL --connect-timeout 10 $INSTALLER_URL -o \$S || " +
                "curl -fsSL --connect-timeout 10 https://gh-proxy.com/$INSTALLER_URL -o \$S) " +
                "&& bash \$S || echo '下载/执行失败:网络问题直接重试本命令;若上方有 CANNOT LINK,按 README「手机上也能跑」节处理'"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusDot = findViewById(R.id.statusDot)
        statusText = findViewById(R.id.statusText)
        actionButton = findViewById(R.id.actionButton)
        openWebButton = findViewById(R.id.openWebButton)
        batteryRow = findViewById(R.id.batteryRow)
        batteryDot = findViewById(R.id.batteryDot)
        batteryText = findViewById(R.id.batteryText)

        openWebButton.setOnClickListener {
            startActivity(Intent(this, WebUiActivity::class.java))
        }

        findViewById<TextView>(R.id.helpButton).setOnClickListener {
            startActivity(Intent(this, HelpActivity::class.java))
        }

        // 后台权限状态行:点开引导(原因 + 厂商路径 + 三层放行链)
        batteryRow.setOnClickListener { showBatteryGuide() }

        updateState()
    }

    override fun onResume() {
        super.onResume()
        updateState()
    }

    private fun isTermuxInstalled(): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(TERMUX_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(TERMUX_PACKAGE, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
    }

    private fun updateState() {
        openWebButton.isEnabled = isTermuxInstalled()
        if (isTermuxInstalled()) showTermuxReady() else showInstallTermux()
        updateBatteryRow()
    }

    /** 后台权限状态行:绿 = AOSP 白名单已含 Termux;灰 = 待放行(注意厂商开关另行指引,这里只是 AOSP 层) */
    private fun updateBatteryRow() {
        val allowed = BatteryGuide.isIgnoring(this)
        (batteryDot.background.mutate() as? GradientDrawable)?.setColor(
            Color.parseColor(if (allowed) "#58CC02" else "#5E8266")
        )
        batteryText.text = if (allowed) {
            "后台运行权限:已允许(Termux 在电池优化白名单)"
        } else {
            "后台运行权限:待放行 —— 否则切走后服务会被冻结(点这里处理)"
        }
    }

    /** 放行引导弹层:一句原因 + 厂商一句话 + [去放行](三层链)+ [知道了] */
    private fun showBatteryGuide() {
        val message = buildString {
            append("手机系统可能在后台冻结 Termux,表现为网页打不开、点了没反应。\n\n")
            append(BatteryGuide.vendorHint(android.os.Build.MANUFACTURER))
            append("\n\n先走系统弹窗允许「忽略电池优化」,再按上面的品牌路径检查厂商开关。")
        }
        androidx.appcompat.app.AlertDialog.Builder(this)
            .setTitle("允许后台运行")
            .setMessage(message)
            .setPositiveButton("去放行") { _, _ -> BatteryGuide.openAllowFlow(this) }
            .setNegativeButton("知道了", null)
            .show()
    }

    /** 状态点换色:shape drawable mutate 后 setColor */
    private fun setDotColor(color: Int) {
        (statusDot.background.mutate() as? GradientDrawable)?.setColor(color)
    }

    private fun showInstallTermux() {
        setDotColor(Color.parseColor("#5E8266"))
        statusText.text = getString(R.string.status_no_termux)
        actionButton.text = "安装 Termux(内置安装包)"
        actionButton.setOnClickListener { installBundledTermux() }
    }

    private fun installBundledTermux() {
        actionButton.isEnabled = false
        actionButton.text = "正在准备…"

        Thread {
            try {
                val apkFile = File(cacheDir, "termux.apk")
                resources.openRawResource(R.raw.termux).use { input ->
                    FileOutputStream(apkFile).use { output -> input.copyTo(output) }
                }

                runOnUiThread {
                    statusText.text = "正在安装 Termux…"
                    val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    try {
                        startActivity(intent)
                    } catch (e: Exception) {
                        Toast.makeText(this, "无法启动安装器: ${e.message}", Toast.LENGTH_LONG).show()
                        Log.e(TAG, "startActivity failed", e)
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    statusText.text = "安装失败: ${e.message}"
                    Toast.makeText(this, "安装失败: ${e.message}", Toast.LENGTH_LONG).show()
                    Log.e(TAG, "installBundledTermux failed", e)
                }
            } finally {
                runOnUiThread {
                    actionButton.isEnabled = true
                    actionButton.text = "安装 Termux(内置安装包)"
                }
            }
        }.start()
    }

    private fun showTermuxReady() {
        setDotColor(Color.parseColor("#58CC02"))
        statusText.text = getString(R.string.status_termux_ready)
        actionButton.text = "复制安装命令并打开 Termux"
        actionButton.setOnClickListener {
            copyToClipboard()
            launchTermux()
        }
    }

    private fun copyToClipboard() {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("LookatStudy", INSTALL_CMD))
        Toast.makeText(this, "安装命令已复制，请在 Termux 里长按粘贴并回车", Toast.LENGTH_LONG).show()
    }

    private fun launchTermux() {
        try {
            val intent = packageManager.getLaunchIntentForPackage(TERMUX_PACKAGE)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
            }
        } catch (_: Exception) {
        }
    }
}
