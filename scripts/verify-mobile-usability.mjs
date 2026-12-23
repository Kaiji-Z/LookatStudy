/**
 * verify-mobile-usability.mjs —— 手机端可用性守卫(2026-12,feat/mobile-usability)。
 *
 * 起因:作者在手机上实测两件事——①Termux 里的学习服务被系统后台冻结时,产品零解释(点设置很久才出现 /
 * 点「管理模型」没反应 / 关掉网页窗口再开打不开);②窄屏(<768)下模型管理窗口不可用:服务商列表是横向
 * 滚动条,总滚动宽 7090px≈19 屏、每个按钮 350px=整行宽,一屏只看得见 1 家;「新建自定义」在第 18 屏外。
 * 全部源码级/纯函数断言(真 GUI 断言在 ui-test.ts 的 mobile-usability 块;web 模式行为另用 Playwright
 * 对 serve 实测)。每条断言都先在未修代码上证过红(变异闭环)。
 *
 *   T1  modal-nav 纯函数:窄屏两级导航状态机(列表→详情 / 新建)+ 窄屏判定(767 窄 / 768 不窄)
 *   T2  modal-history 纯函数:安卓系统返回键守卫的逐级判定 + 守卫三件接线(pushState/popstate/history.back)
 *   T3  模型管理窄屏分支接线:useMediaQuery(MODAL_NARROW_QUERY) + nextView( / viewDepth( 调用点 +
 *       返回钮 / 正在使用卡 / 列表滚动容器(都必须是真元素)
 *   T4  窄屏服务商列表必须纵向:横滚列表(overflow-x-auto)不得回来,model-manager-list 容器恒为 flex-col
 *   T5  窄屏全屏:遮罩/面板 mobile-first 全屏(<768),md: 起才回居中卡片;z 令牌不丢;三态共用同一遮罩类
 *   T6  详情字段窄屏全宽 44px:w-full + min-h-11,md: 回原尺寸(桌面零变化靠 md: 前缀,不改桌面类)
 *   T7  旧 testid 一个不丢(改版前 27 个静态 testid 全部在场)
 *   T8  Esc 逐级退:useEscapeKey(handleEscape, true, panelRef)——子页先回列表,根页才关窗
 *   T9  系统返回键守卫限 web 模式:useModalHistory( 的 enabled 必须是 isNarrow && isWebRuntime();
 *       组件不得静态 import api-web(它只在 web 模式动态加载)
 *   T10 子页转场尊重 reduce-motion:动画类必须带 motion-safe: 前缀
 *   T11 自定义 provider 表单窄屏纵向堆叠(flex-col md:flex-row)+ 输入控件全宽 44px
 *   T12 i18n 双语键(新增文案 zh-CN / en 各一条)
 *   T13 真 GUI 断言在场(ui-test.ts 的 mobile-usability 五条)+ 本套件自注册进 verify:core
 *   —— 批次 A-web(serve 看门狗 + 服务健康横幅;2026-12-23)——
 *   T14 serve-health 纯函数:健康状态机 + 探活超时 3.5s / 前台轮询 20s / 退避 2s→15s
 *   T15 android-bg-guide 品牌表:≥5 品牌(vivo 必须在列,点私有「后台高耗电」开关)+ 通用兜底 + UA 检测
 *   T16 api-web 看门狗接线:settings:has 探活 / visibilitychange·online·失败触发 / 退避重连 / 健康事件
 *   T17 ServiceHealthBanner:isWebRuntime 把门、重试/指引/唤醒三出口、i18n 双语、永不碰 key/token
 *   —— 批次 A-launcher(引导器 + 安装脚本 + README;2026-12-23)——
 *   T18 引导器:BatteryGuide 三路放行链(vivo 等厂商表)+ 主屏状态行 + WebUi HTTP 三态探活
 *       (TCP 握手内核代答会误判冻结为可达)+ Help 兜底包名修复 + 清单 REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
 *   T19 安装脚本第 6 步:系统弹窗 ≠ 厂商开关、冻结后果、用户可见症状;bash -n
 *   T20 README 手机节:冻结故障条目 + 放行样例 + ADB 直达命令
 *
 * 跑法: npx tsx scripts/verify-mobile-usability.mjs (也被 verify:core 调用;tsx 是为了直测
 *       modal-nav / modal-history 两个纯函数模块)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RENDERER = join(ROOT, "src/renderer");
const read = (p) => readFileSync(p, "utf8");

let total = 0;
let passed = 0;
const test = (name, fn) => {
  total++;
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`✗ ${name}: ${e.message}`);
    process.exitCode = 1;
  }
};

/** 行级去注释(与 verify-ui-polish 同款;那边的是带副作用的套件,不能 import) */
function stripComments(src) {
  let blk = false;
  return src.split("\n").map((l) => {
    if (blk) {
      const e = l.indexOf("*/");
      if (e < 0) return "";
      blk = false;
      l = l.slice(e + 2);
    }
    if (l.trimStart().startsWith("//")) return "";
    let o = "";
    let i = 0;
    while (i < l.length) {
      const b = l.indexOf("/*", i);
      if (b < 0) return o + l.slice(i);
      o += l.slice(i, b) + " ";
      const e = l.indexOf("*/", b + 2);
      if (e < 0) {
        blk = true;
        return o;
      }
      i = e + 2;
    }
    return o;
  }).join("\n");
}
const code = (p) => stripComments(read(p));

/** 从 idx 往前找到所在开标签,返回 [标签名, 开标签全文](跳过引号/花括号内部;"=>" 不算标签结束) */
function enclosingOpenTag(src, idx) {
  const at = src.slice(0, idx).lastIndexOf("<");
  let q = null;
  let depth = 0;
  for (let i = at + 1; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === q && src[i - 1] !== "\\") q = null;
    } else if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0 && src[i - 1] !== "=") {
      const tag = src.slice(at, i + 1);
      return [tag.match(/^<([A-Za-z][\w.]*)/)?.[1] ?? null, tag];
    }
  }
  return [null, ""];
}
/** 源码里某 testid 所在标签的 className 字面量(字符串或模板串都取得到) */
function classOf(src, testidAttr) {
  const i = src.indexOf(testidAttr);
  assert.ok(i >= 0, `找不到 ${testidAttr}`);
  const [name, tag] = enclosingOpenTag(src, i);
  const cls = tag.match(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})/);
  assert.ok(cls, `${testidAttr} 所在的 <${name}> 没有字面量 className`);
  return cls[1] ?? cls[2] ?? cls[3];
}
function tagOf(src, testidAttr) {
  const i = src.indexOf(testidAttr);
  assert.ok(i >= 0, `找不到 ${testidAttr}`);
  return enclosingOpenTag(src, i)[0];
}

// 纯函数模块:未修代码上不存在 → 记 null,由各条断言报出来(套件不因缺模块直接崩)
const load = (rel) => import(new URL(`../src/renderer/lib/${rel}`, import.meta.url).href).catch(() => null);
const nav = await load("modal-nav.ts");
const hist = await load("modal-history.ts");
const sh = await load("serve-health.ts");
const guide = await load("android-bg-guide.ts");

const mm = code(join(RENDERER, "components/ModelManagerModal.tsx"));
const cpf = code(join(RENDERER, "components/CustomProviderForm.tsx"));

/* ───────────────────────── T1 ───────────────────────── */
test("T1 modal-nav 纯函数:窄屏两级导航状态机 + 窄屏判定(767 窄 / 768 不窄,与 Tailwind md 断点同界)", () => {
  assert.ok(nav, "lib/modal-nav.ts 不存在(窄屏导航状态机)");
  const list = { kind: "list" };
  assert.deepEqual(nav.nextView(list, { type: "open", id: "deepseek" }), { view: { kind: "detail", id: "deepseek" }, exit: false }, "列表点行 → 详情");
  assert.deepEqual(nav.nextView({ kind: "detail", id: "deepseek" }, { type: "back" }), { view: { kind: "list" }, exit: false }, "详情返回 → 列表(不关窗)");
  assert.deepEqual(nav.nextView(list, { type: "add-custom" }), { view: { kind: "add-custom" }, exit: false }, "列表 → 新建自定义");
  assert.deepEqual(nav.nextView({ kind: "add-custom" }, { type: "back" }), { view: { kind: "list" }, exit: false }, "新建取消 → 列表");
  assert.deepEqual(nav.nextView({ kind: "add-custom" }, { type: "saved", id: "custom-abc" }), { view: { kind: "detail", id: "custom-abc" }, exit: false }, "新建保存 → 落到它的详情");
  assert.deepEqual(nav.nextView(list, { type: "back" }), { exit: true }, "列表页再返回 = 关窗");
  assert.equal(nav.viewDepth(list), 0);
  assert.equal(nav.viewDepth({ kind: "detail", id: "x" }), 1);
  assert.equal(nav.viewDepth({ kind: "add-custom" }), 1);
  assert.equal(nav.MODAL_NARROW_QUERY, "(max-width: 767.98px)", "窄屏查询必须与 Tailwind md 断点(768)同界");
  assert.ok(nav.isNarrowWidth(767) && nav.isNarrowWidth(360) && nav.isNarrowWidth(0), "767 及以下是窄屏");
  assert.ok(!nav.isNarrowWidth(768) && !nav.isNarrowWidth(1280) && !nav.isNarrowWidth(NaN), "768 及以上(以及非数)不是窄屏");
});

/* ───────────────────────── T2 ───────────────────────── */
test("T2 modal-history 纯函数:系统返回键逐级判定 + 守卫三件接线(pushState / popstate / history.back)", () => {
  assert.ok(hist, "lib/modal-history.ts 不存在(系统返回键守卫)");
  const d = hist.decideOnPop;
  assert.equal(d({ stateIsOwn: true, closing: false, depth: 0 }), "ignore", "回到自己的守卫项(前进键)不动作");
  assert.equal(d({ stateIsOwn: false, closing: true, depth: 0 }), "ignore", "自己撤守卫项触发的 popstate 不动作(否则关窗被记两次)");
  assert.equal(d({ stateIsOwn: false, closing: false, depth: 1 }), "back", "子页在场 = 退一级");
  assert.equal(d({ stateIsOwn: false, closing: false, depth: 2 }), "back");
  assert.equal(d({ stateIsOwn: false, closing: false, depth: 0 }), "close", "已在根页 = 关窗");
  assert.equal(hist.isOwnEntry(hist.ownEntryState("mm"), "mm"), true);
  assert.equal(hist.isOwnEntry(hist.ownEntryState("other"), "mm"), false, "别的弹层压的守卫项不算自己的");
  assert.equal(hist.isOwnEntry(null, "mm"), false);
  assert.equal(hist.isOwnEntry(undefined, "mm"), false);
  const src = code(join(RENDERER, "lib/modal-history.ts"));
  for (const s of ['addEventListener("popstate"', "history.back()", "decideOnPop("]) {
    assert.ok(src.includes(s), `modal-history.ts 缺 ${s}`);
  }
  // pushState 必须有两处调用:挂载时压守卫项 + 用户按返回键退了一级之后重新压回(只压一次的话,
  // 第二次返回键就交回浏览器 = 直接关标签页——「逐级退」只退得动一级)
  assert.equal([...src.matchAll(/history\.pushState\(/g)].length, 2, "modal-history.ts 必须恰有两处 history.pushState( 调用(挂载 + 退级后重压)");
});

/* ───────────────────────── T3 ───────────────────────── */
test("T3 模型管理窄屏分支接线:窄屏判定 + 状态机调用点 + 返回钮/正在使用卡/列表滚动容器", () => {
  assert.ok(/useMediaQuery\(MODAL_NARROW_QUERY\)/.test(mm), "必须 useMediaQuery(MODAL_NARROW_QUERY) 判窄屏");
  assert.ok(/nextView\(/.test(mm), "必须调用 nextView( 走导航状态机");
  assert.ok(/viewDepth\(view\)/.test(mm), "必须 viewDepth(view) 给返回键守卫喂层级");
  // 子页在场时列表层整层 inert(Tab / 读屏 / 点击都摸不到被盖住的行);真渲染断言在 ui-test 第 2 条
  assert.ok(/inert=\{view\.kind !== "list"\}/.test(mm), "列表层必须 inert={view.kind !== \"list\"}(子页在场时整层不可交互)");
  assert.equal(tagOf(mm, 'data-testid="mm-narrow-back"'), "button", "窄屏返回钮 mm-narrow-back 必须是 <button>");
  assert.equal(tagOf(mm, 'data-testid="mm-active-card"'), "button", "「正在使用」状态卡 mm-active-card 必须是 <button>");
  assert.equal(tagOf(mm, 'data-testid="mm-narrow-scroll"'), "div", "窄屏列表滚动容器 mm-narrow-scroll 必须在场");
  const mq = code(join(RENDERER, "lib/useMediaQuery.ts"));
  assert.ok(/export function useMediaQuery\(/.test(mq) && mq.includes("matchMedia(") && mq.includes('addEventListener("change"'), "lib/useMediaQuery.ts:必须用 matchMedia 并订阅 change");
  const wr = code(join(RENDERER, "lib/web-runtime.ts"));
  assert.ok(/export function isWebRuntime\(/.test(wr) && wr.includes("__lookatstudyWeb"), "lib/web-runtime.ts:isWebRuntime() 必须读 installWebApi 落的标记");
});

/* ───────────────────────── T4 ───────────────────────── */
test("T4 窄屏服务商列表必须纵向:横滚列表(overflow-x-auto)不得回来,model-manager-list 容器恒为 flex-col", () => {
  // 病根:列表容器 `flex flex-row md:flex-col … overflow-x-auto md:overflow-y-auto` + 行按钮 `w-full shrink-0`
  //       → <md 时每个按钮占满整行宽,20 家排成 7090px 的横向滚动条,且没有任何可滑提示。
  assert.ok(!/overflow-x-auto/.test(mm), "ModelManagerModal 里不许再有 overflow-x-auto 的服务商列表");
  const lists = [...mm.matchAll(/<div\s+className="([^"]*)" data-testid="model-manager-list"/g)];
  assert.ok(lists.length >= 1, "找不到 model-manager-list 容器");
  for (const l of lists) {
    assert.ok(/\bflex-col\b/.test(l[1]), `model-manager-list 容器必须 flex-col(纵向),实际「${l[1]}」`);
    assert.ok(!/\bflex-row\b/.test(l[1]), `model-manager-list 容器不得 flex-row,实际「${l[1]}」`);
  }
});

/* ───────────────────────── T5 ───────────────────────── */
test("T5 窄屏全屏:遮罩/面板 mobile-first 全屏,md: 起才回居中卡片;z 令牌不丢;三态共用同一遮罩类", () => {
  const ov = mm.match(/const OVERLAY_CLS = "([^"]*)"/);
  assert.ok(ov, "缺遮罩类常量 OVERLAY_CLS");
  assert.ok(ov[1].includes("z-[var(--z-modal)]"), "遮罩必须用 z 令牌");
  assert.ok(ov[1].includes("bg-surface-0") && ov[1].includes("md:bg-black/50"), "窄屏遮罩不透明(bg-surface-0),md 起才是半透明压暗");
  assert.ok(ov[1].includes("md:p-4") && ov[1].includes("md:items-center") && ov[1].includes("md:justify-center"), "md 起才留边并居中");
  assert.ok(!/(^|\s)p-4(\s|$)/.test(ov[1]), "窄屏不得有裸 p-4(全屏页要贴边)");
  const pc = mm.match(/const panelCls = [\s\S]*?`([^`]*)`/);
  assert.ok(pc, "缺面板类构造器 panelCls");
  assert.ok(pc[1].includes("w-full") && pc[1].includes("h-[100dvh]"), "窄屏面板必须 w-full h-[100dvh](占满视口)");
  assert.ok(pc[1].includes("md:max-h-[86dvh]") && pc[1].includes("md:rounded-2xl") && pc[1].includes("md:shadow-elevated"), "md 起才回到 86dvh 封顶 + 圆角 + 投影");
  assert.equal([...mm.matchAll(/className=\{OVERLAY_CLS\}/g)].length, 3, "三态(加载 / 失败 / 正常)都必须用 OVERLAY_CLS");
  assert.equal([...mm.matchAll(/z-\[\d+\]|z-\[var\(--z-(?!modal\))/g)].length, 0, "模型管理只许用 z-modal 令牌,不得出现数字 z 或别的层级令牌");
});

/* ───────────────────────── T6 ───────────────────────── */
test("T6 详情字段窄屏全宽 44px:w-full + min-h-11,md: 回原尺寸(桌面类不动)", () => {
  const fields = [
    "mm-key-input", "mm-key-input-custom", "mm-model-select", "mm-model-select-custom",
    "mm-model-input-custom",
  ];
  for (const id of fields) {
    const cls = classOf(mm, `data-testid="${id}"`);
    assert.ok(/\bw-full\b/.test(cls) && /\bmin-h-11\b/.test(cls), `${id} 窄屏必须 w-full + min-h-11,实际「${cls}」`);
    assert.ok(/\bmd:min-h-0\b/.test(cls), `${id} 桌面必须回到原高度(md:min-h-0),实际「${cls}」`);
    assert.ok(/\bmd:flex-1\b/.test(cls) || /\bmd:w-auto\b/.test(cls), `${id} 桌面必须回弹性宽度,实际「${cls}」`);
  }
  for (const id of ["mm-test-btn", "mm-test-btn-custom"]) {
    const cls = classOf(mm, `data-testid="${id}"`);
    assert.ok(/\bw-full\b/.test(cls) && /\bmin-h-11\b/.test(cls) && /\bmd:w-auto\b/.test(cls) && /\bmd:min-h-0\b/.test(cls), `${id} 窄屏必须 w-full min-h-11,md 起 w-auto min-h-0,实际「${cls}」`);
  }
  // 例外:上下文窗口是个短数字输入,窄屏与「保存」同行(说明文字紧跟在输入框下面,不被按钮隔开)——
  // 不要求 w-full,但两个控件都 44px 高、输入框吃掉剩余宽度,md 起恢复原 min-w-[10rem]。
  {
    const cls = classOf(mm, 'data-testid="mm-context-window-input"');
    assert.ok(/\bflex-1\b/.test(cls) && /\bmin-h-11\b/.test(cls) && /\bmd:min-h-0\b/.test(cls) && /\bmd:min-w-\[10rem\]/.test(cls), `mm-context-window-input 窄屏 flex-1 + min-h-11,md 起 min-h-0 + min-w-[10rem],实际「${cls}」`);
    const save = classOf(mm, 'data-testid="mm-context-window-save"');
    assert.ok(/\bmin-h-11\b/.test(save) && /\bmd:min-h-0\b/.test(save), `mm-context-window-save 窄屏必须 44px 高,实际「${save}」`);
  }
  // 测试结果行仍可换行(verify-pane-tiers 的同一条契约)
  assert.ok(mm.includes("flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0"), "测试结果行必须保留可换行类");
});

/* ───────────────────────── T7 ───────────────────────── */
test("T7 旧 testid 一个不丢(改版前 27 个静态 testid + 3 个模板 testid 全部在场)", () => {
  const staticIds = [
    "mm-add-custom", "mm-context-window-input", "mm-context-window-save", "mm-delete-custom",
    "mm-discover-toggle", "mm-discover-toggle-custom", "mm-key-input", "mm-key-input-custom",
    "mm-model-input-custom", "mm-model-select", "mm-model-select-custom", "mm-test-btn",
    "mm-test-btn-custom", "mm-vision-toggle", "model-manager-close", "model-manager-detail",
    "model-manager-empty", "model-manager-error", "model-manager-list", "model-manager-modal",
    "model-manager-retry", "model-manager-search", "model-manager-skeleton",
  ];
  for (const id of staticIds) assert.ok(mm.includes(`data-testid="${id}"`), `ModelManagerModal 丢了 testid: ${id}`);
  for (const tpl of ["mm-provider-${", "model-manager-tab-${"]) assert.ok(mm.includes(`data-testid={\`${tpl}`), `ModelManagerModal 丢了模板 testid: ${tpl}`);
  assert.ok(mm.includes('testid="model-manager-delete-confirm"'), "ModelManagerModal 丢了 testid: model-manager-delete-confirm");
});

/* ───────────────────────── T8 ───────────────────────── */
test("T8 Esc 逐级退:useEscapeKey(handleEscape, true, panelRef)——子页先回列表,根页才关窗", () => {
  assert.ok(/useEscapeKey\(handleEscape,\s*true,\s*panelRef\)/.test(mm), "模型管理必须 useEscapeKey(handleEscape, true, panelRef)(仍走 Esc 栈:叠在抽屉上时先关弹窗)");
  const body = mm.match(/const handleEscape = useCallback\(([\s\S]*?)\n\s*\}, \[/);
  assert.ok(body, "找不到 handleEscape");
  assert.ok(/setView\(\{ kind: "list" \}\)/.test(body[1]), "handleEscape 在子页必须 setView({ kind: \"list\" })(退一级)");
  assert.ok(/onClose\(\)/.test(body[1]), "handleEscape 在根页必须 onClose()");
  assert.ok(!/useEscapeKey\(onClose/.test(mm), "模型管理不得再直接 useEscapeKey(onClose …)(那会一次关两层)");
  assert.ok(!/window\.addEventListener\("keydown"/.test(mm), "模型管理不得另挂 window keydown 监听(一次 Esc 两处响应)");
});

/* ───────────────────────── T9 ───────────────────────── */
test("T9 系统返回键守卫限 web 模式:useModalHistory( 的 enabled 必须是 isNarrow && isWebRuntime()", () => {
  const call = mm.match(/useModalHistory\(\{([\s\S]*?)\}\);/);
  assert.ok(call, "模型管理必须调用 useModalHistory({ … })");
  assert.ok(/enabled:\s*isNarrow\s*&&\s*isWebRuntime\(\)/.test(call[1]), "enabled 必须是 isNarrow && isWebRuntime()(Electron 与桌面浏览器零行为变化)");
  assert.ok(/onBack:/.test(call[1]) && /onClose,/.test(call[1]), "必须同时给 onBack(退一级)与 onClose(关窗)");
  assert.ok(!/from "\.\.\/lib\/api-web\.js"/.test(mm), "ModelManagerModal 不得静态 import api-web(它只在 web 模式动态加载)");
});

/* ───────────────────────── T10 ───────────────────────── */
test("T10 子页转场尊重 reduce-motion:动画类必须带 motion-safe: 前缀", () => {
  // 变体前缀带冒号(motion-safe:animate-…):必须整串认,否则裸 \w 匹配会把前缀吃掉、漏判没加前缀的动画类
  const anims = mm.match(/(?:[\w-]+:)*animate-[\w-]+/g) ?? [];
  assert.ok(anims.length > 0, "窄屏子页应有进场转场");
  for (const a of anims) assert.ok(a.startsWith("motion-safe:animate-"), `动画类 ${a} 必须写成 motion-safe:${a}`);
});

/* ───────────────────────── T11 ───────────────────────── */
test("T11 自定义 provider 表单窄屏纵向堆叠(flex-col md:flex-row)+ 输入控件全宽 44px", () => {
  // 改前:名称+协议、模型+密钥 两行并排 → 390 宽下占位符被邻列挤到截断(实测看图 tab)
  assert.equal([...cpf.matchAll(/className="flex gap-2"/g)].length, 0, "CustomProviderForm 里不许再有裸 flex gap-2 并排行");
  assert.equal([...cpf.matchAll(/className="flex flex-col md:flex-row gap-2"/g)].length, 2, "「名称+协议」「模型+密钥」两行必须 flex-col md:flex-row gap-2");
  assert.equal([...cpf.matchAll(/className="flex flex-wrap gap-2"/g)].length, 1, "按钮行必须可换行(flex-wrap)");
  // 「看图能力」复选框不算输入控件(它的命中区由整行 label 负责):只数 名称 / 协议 / Base URL / 模型 / 密钥。
  // 每个控件的类 = 从它的开标签起到下一个 className= 为止(不能用「到第一个 > 为止」切标签——
  // onChange={(e) => …} 的箭头自带 >,会把 className 切丢;T6 的 classOf 走的是带引号/花括号深度的扫描器)。
  const controls = [...cpf.matchAll(/<(input|select)\b/g)]
    .map((m) => ({ tag: m[1], head: cpf.slice(m.index, m.index + 600) }))
    .filter((c) => !/type="checkbox"/.test(c.head.slice(0, 120)));
  assert.equal(controls.length, 5, "CustomProviderForm 应有 5 个输入控件(名称 / 协议 / Base URL / 模型 / 密钥)");
  for (const c of controls) {
    const cls = c.head.match(/className=(?:"([^"]*)"|\{`([^`]*)`\})/);
    assert.ok(cls, `<${c.tag}> 没有字面量 className`);
    const all = (cls?.[1] ?? cls?.[2] ?? "").replace(/\$\{fieldCls\}/g, "fieldCls");
    assert.ok(/\bmin-h-11\b/.test(all) && /\bmd:min-h-0\b/.test(all), `<${c.tag}> 窄屏必须 min-h-11、md 起 min-h-0,实际「${all}」`);
    assert.ok(/\bw-full\b/.test(all) || /\bflex-1\b/.test(all), `<${c.tag}> 必须撑满列宽,实际「${all}」`);
  }
  for (const id of ["label", "baseurl", "model", "apikey"]) {
    assert.ok(cpf.includes(`data-testid={\`\${testPrefix}-${id}\`}`), `CustomProviderForm 丢了 testid: ${id}`);
  }
});

/* ───────────────────────── T12 ───────────────────────── */
test("T12 i18n 双语键(新增文案 zh-CN / en 各一条)", () => {
  const src = read(join(RENDERER, "lib/i18n.ts"));
  for (const k of ["model.manager.back", "model.manager.group_presets", "model.manager.model_unselected"]) {
    const n = (src.match(new RegExp(k.replace(/\./g, "\\.") + '":', "g")) ?? []).length;
    assert.equal(n, 2, `i18n 键 ${k} 应恰有 zh-CN / en 两条,实际 ${n}`);
  }
});

/* ───────────────────────── T13 ───────────────────────── */
test("T13 真 GUI 断言在场(ui-test.ts 的 mobile-usability 五条)+ 本套件自注册进 verify:core", () => {
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  for (const name of [
    "mobile-usability: model manager narrow list is a full-screen vertical list",
    "mobile-usability: model manager narrow detail is full-screen with full-width 44px fields",
    "mobile-usability: model manager back returns to the list with scroll and focus restored; Esc closes one level at a time",
    "mobile-usability: model manager API key input stays fully visible with the keyboard up (420x500)",
    "mobile-usability: model manager desktop two-pane geometry is unchanged at 1280",
  ]) {
    assert.ok(ui.includes(name), `ui-test.ts 缺真 GUI 断言:${name}`);
  }
  const pkg = JSON.parse(read(join(ROOT, "package.json")));
  assert.ok(pkg.scripts["verify:core"].includes("tsx scripts/verify-mobile-usability.mjs"), "verify:core 链里没有本套件");
});

/* ═════════════════ 批次 A-web(2026-12-23):serve 看门狗 + 服务健康横幅 ═════════════════
 * 起因:Termux 被系统后台冻结时(作者真机复现),产品零解释——WS 只连不答时 invoke 静默挂 300s、
 * 断线只单发重连一次(注释写「指数退避」实现没有),用户只看到「点了没反应」。 */

/* ───────────────────────── T14 ───────────────────────── */
test("T14 serve-health 纯函数:健康状态机 + 探活超时/轮询/退避常量", () => {
  assert.ok(sh, "lib/serve-health.ts 不存在(看门狗状态机)");
  assert.equal(sh.PROBE_TIMEOUT_MS, 3500, "探活超时必须 3.5s(用户点完就该有反馈,不该等 invoke 的 300s)");
  assert.equal(sh.PROBE_INTERVAL_MS, 20000, "前台定时探活必须 20s(冻结是静默的,靠轮询发现)");
  // 退避序列:首次 2s,翻倍,封顶 15s(替换旧「单发 2s 重连一次」)
  assert.deepEqual([null, 2000, 4000, 8000, 15000, 15000].map((p) => sh.nextBackoffMs(p)), [2000, 4000, 8000, 15000, 15000, 15000], "退避必须是 2s→4s→8s→15s 封顶");
  // 状态机:初始 ok;probe_fail → down(退避起步);连续 fail 退避翻倍;probe_ok → 恢复 + 退避清零
  let s = sh.initialHealthState();
  assert.equal(s.health, "ok");
  assert.equal(s.backoffMs, null);
  s = sh.reduceHealth(s, { type: "probe_fail" });
  assert.equal(s.health, "down");
  assert.equal(s.backoffMs, 2000);
  s = sh.reduceHealth(s, { type: "probe_fail" });
  assert.equal(s.health, "down");
  assert.equal(s.backoffMs, 4000);
  s = sh.reduceHealth(s, { type: "probe_ok" });
  assert.equal(s.health, "ok", "probe_ok 必须恢复 ok");
  assert.equal(s.backoffMs, null, "恢复后退避必须清零(下次故障从 2s 重新起步)");
  // reset(WS 重新拨通)同样恢复
  s = sh.reduceHealth(sh.reduceHealth(sh.initialHealthState(), { type: "probe_fail" }), { type: "reset" });
  assert.equal(s.health, "ok");
  assert.equal(s.backoffMs, null);
});

/* ───────────────────────── T15 ───────────────────────── */
test("T15 android-bg-guide 品牌表:≥5 品牌 + 通用兜底,vivo 在列;每品牌 zh/en 步骤非空;UA 检测", () => {
  assert.ok(guide, "lib/android-bg-guide.ts 不存在(品牌指引表)");
  const brands = guide.BG_GUIDE_BRANDS;
  assert.ok(Array.isArray(brands) && brands.length >= 5, "品牌表至少 5 家(实测冻结发生在 OEM 私有后台管理,AOSP 白名单不够)");
  for (const b of brands) {
    assert.ok(b.id && b.label, `品牌缺 id/label: ${JSON.stringify(b.id)}`);
    assert.ok(Array.isArray(b.stepsZh) && b.stepsZh.length >= 2, `品牌 ${b.id} 的中文步骤必须 ≥2 条`);
    assert.ok(Array.isArray(b.stepsEn) && b.stepsEn.length >= 2, `品牌 ${b.id} 的英文步骤必须 ≥2 条`);
    for (const s of [...b.stepsZh, ...b.stepsEn]) assert.ok(typeof s === "string" && s.length >= 6, `品牌 ${b.id} 有空步骤`);
  }
  // vivo 必须在列且步骤点到私有开关(AOSP 的忽略电池优化真机实测拦不住冻结)
  const vivo = brands.find((b) => b.id === "vivo");
  assert.ok(vivo, "vivo 必须在品牌表里(作者的机器,实测后台耗电开关才是决定性的)");
  assert.ok(/后台耗电|后台高耗电/.test(vivo.stepsZh.join(";")), "vivo 中文步骤必须提到「后台高耗电」开关");
  assert.ok(/battery|power/i.test(vivo.stepsEn.join(";")), "vivo 英文步骤必须提到 battery/power");
  // UA 检测:各品牌命中 + 未知 UA 落通用
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (Linux; Android 11; V2068A) AppleWebKit/537.36").id, "vivo", "vivo UA(V2068A)必须命中 vivo");
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (Linux; Android 12; PGT-AL10) AppleWebKit/537.36").id, "huawei", "huawei UA 必须命中 huawei");
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (Linux; Android 13; 2201123G) AppleWebKit/537.36").id, "xiaomi", "小米 UA 必须命中 xiaomi");
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (Linux; Android 13; PJE110) AppleWebKit/537.36").id, "oppo", "OPPO/realme UA 必须命中 oppo");
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36").id, "samsung", "三星 UA(SM-)必须命中 samsung");
  assert.equal(guide.detectBgGuideBrand("Mozilla/5.0 (X11; Linux) Gecko").id, "generic", "未知 UA 必须落通用指引");
  assert.ok(guide.openTermuxIntent.length > 10 && /intent:/i.test(guide.openTermuxIntent), "必须提供唤醒 Termux 的 intent:// 链接");
});

/* ───────────────────────── T16 ───────────────────────── */
test("T16 api-web 看门狗接线:探活通道/触发时机/退避重连/健康事件,Electron 零成本", () => {
  const aw = code(join(RENDERER, "lib/api-web.ts"));
  assert.ok(aw.includes('"settings:has"'), "探活必须走轻量通道 settings:has(现成、无副作用)");
  assert.ok(/visibilitychange/.test(aw), "必须监听 visibilitychange(回到前台时探活——冻结多发生在切走之后)");
  assert.ok(/addEventListener\("online"/.test(aw), "必须监听 online(网络恢复时探活)");
  // 重连/重探的节奏必须来自 serve-health 状态机(reduceHealth 算出 backoffMs、传输层消费它),
  // 不许本地写死秒数(红证时原写法要求 api-web 直调 nextBackoffMs——实现是状态机内算,契约以状态机为准)
  assert.ok(/reduceHealth\(/.test(aw), "必须走 reduceHealth 状态机(不许散装布尔)");
  assert.ok(/backoffMs/.test(aw), "重探节奏必须消费状态机的 backoffMs(不许本地另造退避)");
  assert.ok(/lookatstudy-serve-health/.test(aw), "必须广播 lookatstudy-serve-health 事件(横幅的唯一数据源)");
  // 横幅的「重试」不许直接调 invoke(它 300s 才超时):发事件让传输层跑 3.5s 有界探活。
  // 守卫认「监听接线」而非字符串本体(变异闭环抓过:只查字符串时,常量定义还在、监听被删也能过)
  assert.ok(/addEventListener\(SERVE_PROBE_EVENT/.test(aw), "必须监听 lookatstudy-serve-probe 事件(横幅重试 = 请求一次有界探活)");
  // 看门狗必须真的上膛:installWebApi 里要调用 startPolling(变异闭环抓过:只查类方法在,装调用被删也能过)
  assert.ok((aw.match(/startPolling\(/g) ?? []).length >= 2, "startPolling 必须有定义 + installWebApi 里的实调用(否则看门狗永远不启动)");
  assert.ok(/PROBE_INTERVAL_MS/.test(aw) && /PROBE_TIMEOUT_MS/.test(aw), "必须引用 serve-health 的探活常量(不许本地另造数字)");
  // 旧的「只重连一次」必须消失(close 里固定 2000ms 单发)
  assert.ok(!/setTimeout\(\(\) => void this\.connect\(\)\.catch\(\(\) => \{\}\), 2000\)/.test(aw), "旧的单发 2s 重连必须被退避调度替换");
  // 动态 import:看门狗模块不得静态进桌面执行路径(serve-health 可以,它零依赖;api-web 本身只在 web 模式加载)
  assert.ok(!/from "\.\/ServiceHealthBanner/.test(aw), "api-web 不得静态 import 横幅组件(横幅归 App 挂)");
});

/* ───────────────────────── T17 ───────────────────────── */
test("T17 ServiceHealthBanner:只在 web 运行时挂载;重试/品牌指引/唤醒三出口;i18n 双语", () => {
  const bannerPath = join(RENDERER, "components/ServiceHealthBanner.tsx");
  let banner = "";
  assert.doesNotThrow(() => { banner = code(bannerPath); }, "components/ServiceHealthBanner.tsx 不存在(服务健康横幅)");
  const app = code(join(ROOT, "src/renderer/App.tsx"));
  assert.ok(app.includes("ServiceHealthBanner"), "App 必须挂 ServiceHealthBanner");
  // 挂载点必须被 isWebRuntime 把门(Electron 桌面永不出横幅)
  assert.ok(/isWebRuntime\(\)/.test(app), "App 里的横幅挂载必须 isWebRuntime() 把门");
  // 守卫认「监听接线」而非字符串本体(变异闭环抓过:常量定义还在、监听被删也能过)
  assert.ok(/addEventListener\(HEALTH_EVENT/.test(banner), "横幅必须监听 lookatstudy-serve-health 事件");
  assert.ok(/detectBgGuideBrand/.test(banner), "横幅必须用 detectBgGuideBrand 预选品牌");
  assert.ok(/data-testid="serve-health-retry"/.test(banner), "缺重试钮 testid serve-health-retry");
  assert.ok(/data-testid="serve-health-guide"/.test(banner), "缺指引入口 testid serve-health-guide");
  assert.ok(/openTermuxIntent/.test(banner), "横幅必须有「唤醒 Termux」出口(intent://)");
  // 密钥红线:横幅永远不该碰 token/key
  assert.ok(!/api[_-]?key|token/i.test(banner.replace(/lookatstudy-serve-health/g, "")), "横幅源码不得出现 key/token 字样(红线)");
  const i18nSrc = read(join(RENDERER, "lib/i18n.ts"));
  for (const k of ["serve.down_title", "serve.wake_termux", "serve.fix_guide", "serve.retry"]) {
    const n = (i18nSrc.match(new RegExp(k.replace(/\./g, "\\.") + '":', "g")) ?? []).length;
    assert.equal(n, 2, `i18n 键 ${k} 应恰有 zh-CN / en 两条,实际 ${n}`);
  }
});

/* ═════════════════ 批次 A-launcher(2026-12-23):引导器可知可修 + 安装脚本/README ═════════════════ */

/* ───────────────────────── T18 ───────────────────────── */
test("T18 引导器:后台放行三路链 + 主屏状态行 + HTTP 三态探活 + 兜底包名修复 + 清单权限", () => {
  const LR = join(ROOT, "android/app/src/main/java/com/lookatstudy/launcher");
  const bg = code(join(LR, "BatteryGuide.kt"));
  assert.ok(/isIgnoringBatteryOptimizations\(/.test(bg), "BatteryGuide 必须用 PowerManager.isIgnoringBatteryOptimizations 检测 Termux");
  for (const s of [
    "ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    "ACTION_APPLICATION_DETAILS_SETTINGS",
    "ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS",
  ]) {
    assert.ok(bg.includes(s), `BatteryGuide 放行链缺 ${s}(定向弹窗 → Termux 应用信息页 → 系统电池优化列表)`);
  }
  // 定向豁免弹窗必须以「还没进白名单」为前提(真机 vivo 实测:已放行时 startActivity 不抛错但
  // 系统弹窗不出现,无条件发它会把链钉死在无害第一步)
  assert.ok(/if \(!isIgnoring\(activity\)\)/.test(bg), "BatteryGuide 第 1 路必须 isIgnoring 门控(已放行时直接走应用信息页)");
  assert.ok(/package:\$TERMUX/.test(bg), "定向弹窗 / 应用信息页必须带 package:com.termux(兜底 bug 的教训:别指到启动器自己)");
  // 厂商指引必须是真 when 分支(注释里提一嘴不算——变异闭环教训:弱 includes 会被注释救活)
  for (const b of ["vivo", "huawei", "xiaomi", "oppo", "samsung"]) {
    assert.ok(new RegExp(`^ *"(${b})"`, "m").test(bg), `BatteryGuide 厂商表缺 ${b} 的 when 分支(与安装脚本第 6 步 / 网页品牌表同口径)`);
  }
  const main = code(join(LR, "MainActivity.kt"));
  assert.ok(/BatteryGuide\.isIgnoring/.test(main), "MainActivity 必须检测并显示后台权限状态行");
  assert.ok(/batteryRow\.setOnClickListener/.test(main), "后台权限状态行必须可点(点了才有引导对话框——接线守卫锚调用点)");
  assert.ok(/BatteryGuide\.openAllowFlow/.test(main), "主屏「去放行」必须走 BatteryGuide.openAllowFlow");
  const layout = read(join(ROOT, "android/app/src/main/res/layout/activity_main.xml"));
  assert.ok(layout.includes('android:id="@+id/batteryText"'), "主屏布局缺后台权限状态行 batteryText");
  const help = code(join(LR, "HelpActivity.kt"));
  assert.ok(!/package:\$packageName/.test(help), "HelpActivity 兜底不得再指向启动器自己(旧 bug;「指向 Termux」由共享的 BatteryGuide 承担,那边的 package:\$TERMUX 已单独守)");
  assert.ok(/BatteryGuide\.openAllowFlow/.test(help), "HelpActivity 电池卡必须复用 BatteryGuide.openAllowFlow");
  const web = code(join(LR, "WebUiActivity.kt"));
  assert.ok(/HttpURLConnection/.test(web), "WebUi 探活必须升级为 HTTP 真请求(TCP 握手由内核代答,冻结的进程照样「可达」)");
  assert.ok((web.match(/\b2000\b/g) ?? []).length >= 3, "探活三处超时都必须 ~2s(TCP connect + HTTP connect + HTTP read;单独一处被改长其余仍要守住)");
  assert.ok(/挂起/.test(web), "WebUi 必须有「被挂起」状态文案(连得上但不回话)");
  assert.ok(/还没启动/.test(web), "WebUi 保留「还没启动」状态");
  assert.ok(/回到 Termux/.test(web) && /允许后台运行/.test(web), "挂起卡必须有「回到 Termux」「允许后台运行」两个出口");
  // 出口必须是真调用点(只留按钮文案不接放行链 = 假出口;锚调用点的教训与 api-web T16 同源)
  assert.ok(/允许后台运行"\) \{ BatteryGuide\.openAllowFlow/.test(web), "挂起卡的「允许后台运行」必须真接 BatteryGuide.openAllowFlow");
  assert.ok(/onResume/.test(web), "WebUi 回到前台必须自动重探");
  assert.ok(/BatteryGuide\./.test(web), "挂起卡必须接 BatteryGuide(放行链 / 厂商一句话)");
  const mf = read(join(ROOT, "android/app/src/main/AndroidManifest.xml"));
  assert.ok(mf.includes("android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS"), "清单必须声明 REQUEST_IGNORE_BATTERY_OPTIMIZATIONS(定向豁免弹窗需要)");
});

/* ───────────────────────── T19 ───────────────────────── */
test("T19 安装脚本第 6 步:讲清「系统弹窗 ≠ 厂商开关」与冻结后果;bash -n 仍过", () => {
  const sh = read(join(ROOT, "scripts/install-termux.sh"));
  assert.ok(/冻结/.test(sh), "必须讲清不放行的后果(切走后服务被系统冻结)");
  assert.ok(/后台耗电|后台高耗电/.test(sh), "必须点名厂商私有的后台耗电开关(真机实测 AOSP 白名单拦不住)");
  assert.ok(/打不开|没反应/.test(sh), "必须写明用户可见的症状(网页打不开 / 点了没反应)");
  assert.ok(/电池优化/.test(sh), "系统弹窗路径仍在");
  const r = spawnSync("bash", ["-n", join(ROOT, "scripts/install-termux.sh")], { encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(r.status, 0, `bash -n 语法必须过:${r.stderr}`);
});

/* ───────────────────────── T20 ───────────────────────── */
test("T20 README 手机节:冻结故障条目 + 放行路径样例 + ADB 直达命令", () => {
  const rm = read(join(ROOT, "README.md"));
  assert.ok(/后台耗电|冻结/.test(rm), "README 缺冻结 / 后台耗电故障条目");
  assert.ok(/adb shell am start/.test(rm), "README 缺 ADB 直达命令(插线用户一键到设置)");
  assert.ok(/后台高耗电/.test(rm), "README 缺 vivo 路径样例(作者实测的机型)");
});

console.log(`\n${passed === total ? "ALL PASS" : "FAILED"}: ${passed}/${total}`);
if (passed !== total) process.exit(1);
