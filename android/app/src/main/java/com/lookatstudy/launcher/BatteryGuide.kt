package com.lookatstudy.launcher

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast

/**
 * 后台放行引导(2026-12-23):检测 Termux 的 AOSP 忽略电池优化状态 + 三层放行链 + 厂商一句话。
 *
 * 背景(作者真机 vivo V2068A 实测):Termux 早就在 AOSP 白名单里照样被冻结——决定性的是
 * 厂商私有的电源开关(vivo「后台高耗电」等)。所以除了系统弹窗,每层都补厂商路径。
 * 主屏状态行 / WebUi 挂起卡 / Help 电池卡共用这一份,口径与安装脚本第 6 步一致。
 */
object BatteryGuide {

    private const val TERMUX = "com.termux"

    /** Termux 是否已在 AOSP 忽略电池优化白名单(注意:这只覆盖 AOSP 层,厂商开关另行指引) */
    fun isIgnoring(ctx: Context): Boolean =
        (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(TERMUX)

    /**
     * 依次尝试,弹出第一路能用的:
     *  1. Termux 定向豁免弹窗(系统级「忽略电池优化」)——**只在还没进 AOSP 白名单时发**:
     *     已放行时这一步在真机上不弹任何界面(vivo V2068A 实测:startActivity 不抛错、屏幕无变化),
     *     链若不跳过它,用户点「去放行」就永远停在无害的第一步;而剩下的正是厂商层,该去应用信息页。
     *  2. Termux 应用信息页(「电池」里选不受限制;厂商开关也大多从这里进)
     *  3. 系统电池优化列表(老设备兜底)
     */
    fun openAllowFlow(activity: Activity) {
        val flags = Intent.FLAG_ACTIVITY_NEW_TASK
        val chain = buildList {
            if (!isIgnoring(activity)) {
                add {
                    val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$TERMUX"))
                    activity.startActivity(i.addFlags(flags))
                }
            }
            add {
                val i = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$TERMUX"))
                activity.startActivity(i.addFlags(flags))
            }
            add {
                val i = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                activity.startActivity(i.addFlags(flags))
            }
        }
        val trace = StringBuilder()
        for (step in chain) {
            try {
                step()
                return
            } catch (e: Exception) {
                // 该路不可用(无对应 Activity / 被厂商裁剪):试下一路;全灭时把每步异常带出来(用户可截图反馈)
                trace.append(e.javaClass.simpleName).append(": ").append(e.message ?: "").append("; ")
            }
        }
        Toast.makeText(activity, "无法打开电池设置,请在系统设置里搜索「电池优化」| $trace", Toast.LENGTH_LONG).show()
    }

    /** 厂商一句话路径(小写匹配 Build.MANUFACTURER;与 install-termux.sh 第 6 步同口径) */
    fun vendorHint(manufacturer: String): String = when (manufacturer.lowercase()) {
        "vivo", "iqoo" -> "vivo/iQOO:设置 → 电池 → 后台功耗管理 → Termux 允许后台高耗电(i 管家 → 应用管理里也有)"
        "huawei", "honor" -> "华为/荣耀:设置 → 电池 → 应用启动 → Termux 手动管理,三个开关全开"
        "xiaomi", "redmi" -> "小米/红米:安全中心 → 应用管理 → Termux → 省电策略选「无限制」,并开自启动"
        "oppo", "realme", "oneplus" -> "OPPO/realme/一加:应用信息 → 耗电管理 → 允许后台运行,并允许自启动"
        "samsung" -> "三星:设置 → 电池 → 后台使用限制 → 把 Termux 加入「永不休眠」"
        else -> "其他品牌:系统设置 → 应用 → Termux → 电池 → 不受限制/不优化"
    }
}
