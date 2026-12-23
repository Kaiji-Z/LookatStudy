package com.lookatstudy.launcher

import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException

/**
 * 「打开 LookatStudy」:探测 127.0.0.1:17890 → Custom Tab 打开应用。
 *
 * 三态探活(2026-12-23):只做 TCP connect 会把「被挂起」误判成「可达」——冻结的进程
 * 由内核代答握手,连接照样成功,交给浏览器就是无限转圈。所以升级为两步:
 *  1) TCP 2s:连不上 = 「还没启动」
 *  2) HTTP GET 2s:有响应 = 打开;连上了但读不到响应 = 「被挂起」(回 Termux 点一下唤醒)
 * 「被挂起」卡给三个出口:回到 Termux / 允许后台运行(BatteryGuide)/ 重试;
 * 回到前台(onResume)自动重探——用户从 Termux 唤醒后切回来就自己好了。
 * token 由网页端令牌门处理,用户从 Termux 启动日志复制一次即长期有效(serve-token 落盘复用)。
 */
class WebUiActivity : AppCompatActivity() {

    companion object {
        private const val PORT = 17890
        private const val BG = "#0B1F0E"
        private const val BRAND = "#58CC02"
        private const val INK_DIM = "#8FB99B"
        private const val INK = "#F2FFF4"
    }

    /** 探活结论:活着(可打开)/ 还没启动(TCP 拒绝)/ 被挂起(TCP 通、HTTP 无响应) */
    private enum class Probe { ALIVE, NOT_STARTED, SUSPENDED }

    private lateinit var loadingView: View
    private var lastProbe: Probe? = null
    @Volatile
    private var probing = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showLoading()
        probeAsync()
    }

    override fun onResume() {
        super.onResume()
        // 回到前台自动重探:用户按挂起卡指引回 Termux 唤醒服务后,切回来无需手动找「重试」
        if (lastProbe != null && lastProbe != Probe.ALIVE) {
            showLoading()
            probeAsync()
        }
    }

    private fun showLoading() {
        loadingView = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor(BG))
            addView(ProgressBar(this@WebUiActivity).apply {
                indeterminateTintList = ColorStateList.valueOf(Color.parseColor(BRAND))
            })
            addView(TextView(this@WebUiActivity).apply {
                text = "正在连接学习服务…"
                setTextColor(Color.parseColor(INK_DIM))
                textSize = 14f
                setPadding(0, 48, 0, 0)
            })
        }
        setContentView(loadingView)
    }

    private fun probeAsync() {
        if (probing) return
        probing = true
        Thread {
            val result = probeOnce()
            lastProbe = result
            probing = false
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                when (result) {
                    Probe.ALIVE -> launchBrowser()
                    Probe.NOT_STARTED, Probe.SUSPENDED -> showError(result)
                }
            }
        }.start()
    }

    /** 两步探活:TCP 2s 判「还没启动」;HTTP 2s 判「活着 / 被挂起」 */
    private fun probeOnce(): Probe {
        try {
            val socket = Socket()
            try {
                socket.connect(InetSocketAddress("127.0.0.1", PORT), 2000)
            } finally {
                socket.close()
            }
        } catch (_: Exception) {
            return Probe.NOT_STARTED
        }
        val conn = try {
            val c = (java.net.URL("http://127.0.0.1:$PORT/").openConnection() as HttpURLConnection)
            c.connectTimeout = 2000
            c.readTimeout = 2000
            c.useCaches = false
            c.connect()
            c
        } catch (_: SocketTimeoutException) {
            // TCP 通了但 HTTP 无响应:内核代答了握手,服务进程没在跑 —— 正是「被挂起」
            return Probe.SUSPENDED
        } catch (_: Exception) {
            return Probe.NOT_STARTED
        }
        try {
            conn.inputStream.use { it.read() }
            return Probe.ALIVE
        } catch (_: SocketTimeoutException) {
            return Probe.SUSPENDED
        } catch (_: Exception) {
            return Probe.NOT_STARTED
        } finally {
            conn.disconnect()
        }
    }

    private fun launchBrowser() {
        try {
            // 标准浏览器意图(vivo 真机实测:Custom Tab 会话在这个上下文里栈开了但内容不跟,
            // 落到 about:blank;ACTION_VIEW 打普通标签最可靠,代价只是全工具条)
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("http://127.0.0.1:$PORT/"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
            // 不能紧跟 finish():activity 切换是异步的,vivo 真机实测 finish 抢在切换完成前
            // 会把挂起的浏览器启动整个取消,退回主屏。延迟一拍让浏览器先落前台。
            loadingView.postDelayed({ finish() }, 500)
        } catch (_: android.content.ActivityNotFoundException) {
            Toast.makeText(this, "未找到可用的浏览器", Toast.LENGTH_LONG).show()
            finish()
        } catch (e: Exception) {
            Toast.makeText(this, "无法打开 LookatStudy: ${e.message}", Toast.LENGTH_LONG).show()
            finish()
        }
    }

    private fun launchTermux() {
        try {
            val pm = packageManager
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getLaunchIntentForPackage("com.termux")
            } else {
                @Suppress("DEPRECATION")
                pm.getLaunchIntentForPackage("com.termux")
            }
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
            } else {
                Toast.makeText(this, "未找到 Termux", Toast.LENGTH_SHORT).show()
            }
        } catch (_: Exception) {
        }
    }

    /** 状态卡(「还没启动」/「被挂起」两态共用;挂起态多两个出口) */
    private fun showError(state: Probe) {
        val dp = { v: Int -> (v * resources.displayMetrics.density).toInt() }
        val suspended = state == Probe.SUSPENDED

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor(BG))
            setPadding(dp(24), 0, dp(24), 0)
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(18), dp(18), dp(18))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#143518"))
                cornerRadius = dp(14).toFloat()
            }
        }

        card.addView(TextView(this).apply {
            text = if (suspended) "学习服务被挂起了" else "学习服务还没启动"
            setTextColor(Color.parseColor(INK))
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, 0, 0, dp(10))
        })

        card.addView(TextView(this).apply {
            text = if (suspended) {
                "手机可能把 Termux 挂起了——连接还在,但服务不再响应(切后台后被系统冻结的典型表现)。\n\n" +
                    "回 Termux 点一下屏幕即可唤醒;长期解决:允许 Termux 在后台运行。\n\n" +
                    BatteryGuide.vendorHint(Build.MANUFACTURER)
            } else {
                "回到「常用操作」点「启动服务」，或回到 Termux 执行：\n\nbash ~/lookatstudy/start.sh\n\n首次启动打印的链接里有 token，浏览器打开一次即可。"
            }
            setTextColor(Color.parseColor(INK_DIM))
            textSize = 13f
            setLineSpacing(dp(3).toFloat(), 1f)
        })

        if (suspended) {
            card.addView(button("回到 Termux") { launchTermux() }, layoutParams(dp(8)))
            card.addView(button("允许后台运行") { BatteryGuide.openAllowFlow(this) }, layoutParams(dp(4)))
        }
        card.addView(button("重试") { recreate() }, layoutParams(dp(8)))

        root.addView(card, LinearLayout.LayoutParams(-1, -2))
        setContentView(root)
    }

    private fun button(text: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        background = obtainStyledAttributes(intArrayOf(android.R.attr.selectableItemBackground)).getDrawable(0)
        setTextColor(Color.parseColor(BRAND))
        textSize = 15f
        typeface = Typeface.DEFAULT_BOLD
        setOnClickListener { onClick() }
    }

    private fun layoutParams(topDp: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(-2, -2).apply { topMargin = topDp }
}
