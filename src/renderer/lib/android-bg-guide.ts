/**
 * android-bg-guide —— 安卓各品牌「允许后台运行」的指引表(纯数据 + UA 检测)。
 *
 * 背景(作者真机实测,vivo V2068A / Android 11):Termux 早已在 AOSP「忽略电池优化」白名单里,
 * 照样被冻结——决定性的是厂商私有的电源开关(vivo 的「后台高耗电」)。所以这份表按品牌给到
 * 私有开关的精确路径,而不是泛泛的「去设置里关电池优化」。步骤来源 dontkillmyapp.com 各品牌页
 * (2026-12 拉取)逐字改写;vivo 首位(作者设备,也是重灾区)。
 *
 * 双语:步骤在模块里自带 zh/en(横幅按当前界面语言取用),不进 i18n——品牌步骤是设备知识,
 * 不是界面文案,放一起便于核对来源。
 */

export interface BgGuideBrand {
  id: string;
  /** 品牌显示名(品牌名不翻译) */
  label: string;
  /** UA 片段匹配(小写源码上跑) */
  re: RegExp;
  stepsZh: string[];
  stepsEn: string[];
}

export const openTermuxIntent = "intent://launch#Intent;action=android.intent.action.MAIN;package=com.termux;end";

export const BG_GUIDE_BRANDS: BgGuideBrand[] = [
  {
    id: "vivo",
    label: "vivo / iQOO",
    re: /vivo|iqoo|;\s*v\d{4}[a-z]{0,2}\)/i,
    stepsZh: [
      "i 管家 → 应用管理 → 后台高耗电:把 Termux 设为允许",
      "设置 → 电池 → 后台功耗管理:把 Termux 设为允许后台高耗电",
      "最近任务界面:长按 Termux 卡片 → 加锁(防一键清理)",
    ],
    stepsEn: [
      "i Manager → App manager → Background high power consumption: allow Termux",
      "Settings → Battery → Background power consumption management: allow Termux",
      "Recent apps: long-press the Termux card → lock it",
    ],
  },
  {
    id: "huawei",
    label: "Huawei / Honor",
    re: /huawei|honor|pgt-|els-|lya-|vog-|anh-/i,
    stepsZh: [
      "设置 → 电池 → 应用启动:关掉「自动管理」,三项(自启动/关联启动/后台活动)全开",
      "设置 → 搜「电池优化」→ 全部应用 → Termux → 选「不允许」优化(即允许后台)",
    ],
    stepsEn: [
      "Settings → Battery → App launch: turn off Manage automatically, enable all three toggles",
      "Settings → search \"Battery optimisation\" → All apps → Termux → Don't optimise",
    ],
  },
  {
    id: "xiaomi",
    label: "Xiaomi / Redmi / POCO",
    re: /xiaomi|redmi|poco|miui|\b2[12]\d{4,5}[a-z]\b/i,
    stepsZh: [
      "安全中心(管家)→ 应用管理 → Termux → 省电策略 → 无限制",
      "安全中心 → 权限 → 自启动管理:允许 Termux",
      "最近任务界面:长按 Termux 卡片 → 加锁",
    ],
    stepsEn: [
      "Security app → Manage apps → Termux → Battery saver → No restrictions",
      "Security app → Permissions → Auto-start: enable Termux",
      "Recent apps: long-press the Termux card → lock it",
    ],
  },
  {
    id: "oppo",
    label: "OPPO / realme / OnePlus",
    re: /oppo|realme|oneplus|\brmx\d|\bpje\d|\bcph\d/i,
    stepsZh: [
      "应用信息(长按图标)→ 耗电管理 → 允许后台运行",
      "应用信息 → 允许自动启动",
      "最近任务界面:把 Termux 卡片下拉加锁",
    ],
    stepsEn: [
      "App info (long-press the icon) → Battery usage → Allow running in the background",
      "App info → Allow auto-startup",
      "Recent apps: pull the Termux card down to lock it",
    ],
  },
  {
    id: "samsung",
    label: "Samsung",
    re: /\bsm-[a-z]?\d|samsung|gt-i\d/i,
    stepsZh: [
      "设置 → 电池 → 后台使用限制 → 永不休眠应用:添加 Termux",
      "设置 → 应用程序 → Termux → 电池 → 选「无限制」",
    ],
    stepsEn: [
      "Settings → Battery → Background usage limits → Never-sleeping apps: add Termux",
      "Settings → Apps → Termux → Battery → Unrestricted",
    ],
  },
  {
    id: "generic",
    label: "Android",
    re: /./,
    stepsZh: [
      "设置 → 搜索「电池优化 / 后台运行」:把 Termux 设为不优化、允许后台",
      "设置 → 电池(或厂商自带的电源管家应用)里找每应用的后台限制开关",
      "最近任务界面:把 Termux 卡片加锁,防一键清理",
    ],
    stepsEn: [
      "Settings → search \"battery optimisation\": set Termux to Not optimised",
      "Check per-app background switches in Settings → Battery (or the vendor's power app)",
      "Recent apps: lock the Termux card so it survives clearing",
    ],
  },
];

/** 按 UA 选品牌(未知落 generic);ua 小写化后逐品牌试 re */
export function detectBgGuideBrand(ua: string): BgGuideBrand {
  const u = ua.toLowerCase();
  for (const b of BG_GUIDE_BRANDS) {
    if (b.id !== "generic" && b.re.test(u)) return b;
  }
  return BG_GUIDE_BRANDS.find((b) => b.id === "generic")!;
}
