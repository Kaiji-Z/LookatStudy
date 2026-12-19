/**
 * verify-ui-polish.mjs —— UI/UX 精修守卫(2026-12,feat/ui-polish)。
 *
 * 守的是一轮实机 + 代码审计里查实、且靠肉眼回归抓不住的东西。全部源码级/纯函数断言
 * (不依赖 GUI;真 GUI 断言在 ui-test.ts)。每条断言都先在未修代码上证过红(变异闭环)。
 *
 *   T1  会话标签页可键盘聚焦:标签本体必须是 <button role="tab">(此前是不可聚焦的 div,
 *       键盘用户只能靠 Ctrl+Tab)
 *   T2  焦点环不改元素几何:全局 :focus-visible 规则不得写 border-radius(未分层规则会压过
 *       所有 Tailwind 圆角——键盘聚焦时圆角按钮瞬间变方角)
 *   T3  CSS 自定义属性无"只在浅色主题定义":暗色(锚定主题)下生效的规则引用了仅在
 *       html.light 作用域定义的变量 → 整条声明失效(exam-locked-mix 即此类)
 *   T4  JS 平滑滚动尊重 prefers-reduced-motion:renderer 内禁止裸 behavior:"smooth",
 *       一律走 lib/scroll-motion.ts(CSS 全局 0.01ms 守卫管不到 JS 滚动)
 *   T5  复习自评不得静默吞错:失败必须有可见错误态 + 重试
 *   T6  工具调用失败不得把原始错误串直接当正文渲染(友好摘要 + 可展开原文)
 *   T7  输入控件去掉 outline 的同文件必须有替代焦点指示(focus:ring / focus-within:ring / focus:border)
 *   T8  流式对话区 role="log" + aria-live="polite"(读屏播报导师回复)
 *   T9  字形不得充当图标:✕ ✖ ✘ ✗ ✔ ★/☆ 全面禁(字体字形各平台长得不一样,且读屏逐个
 *       播字符名);✅ 只许测验/练习反馈正文里的行内状态符(文案项,待拍板)与原生 <option>
 *   T10 className 内同一变体前缀的 bg-* 工具类不得出现两个(迁移残留:后者生效,前者是死类)
 *   T11 颜色令牌 -rgb 与 oklch 源一致(:root / html.light / map-rail-scope 三个层逐对核对):
 *       Tailwind 工具类吃 -rgb,CSS 渐变吃 oklch 的 --x,两者必须是同一种颜色。口径 = 引擎实渲
 *       (Electron 44 canvas 逐个光栅化实测:越界 oklch 落在"原始换算值",不是降彩度映射值)
 *   T12 自注册与真 GUI 断言在场(verify:core 链含本套件;ui-test.ts 里 12 条 ui-polish 断言在场,
 *       其中「减少动效 + 真朗读」两条仅在本机 kokoro 就绪时产生)+ 朗读跟句探针的两个易错点
 *   T13 触屏命中区(批次 2):粗指针下 .touch-hit / .touch-box 在场且细指针零变化;清单内目标逐个挂了
 *       工具类;会话标签行只许伪元素外扩(盒子长宽会把「+」挤出屏)+ 行最小高度;头像让出净空;
 *       齿轮净空 / 「+」钉右端 / 栏宽手柄命中带避开顶行;设置药丸走 .touch-hit;pointer-coarse 变体有定义
 *   T14 移动 web 安全区:viewport-fit=cover + 标题栏避让上 inset + 中栏避让下 inset
 *   T15 字号入口:设置页「外观」有三档选择(单栏档没有标题栏 A-/A+,此前无入口)
 *   T16 批次 2 的真 GUI 断言在场(粗指针命中区 / 安全区 / 字号入口恢复原值)
 *
 * 跑法: npx tsx scripts/verify-ui-polish.mjs (也被 verify:core 调用;tsx 是为了直测
 *       roving-tab / scroll-motion 两个纯函数模块)
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, sep } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RENDERER = join(ROOT, "src/renderer");
const read = (p) => readFileSync(p, "utf8");
const rel = (p) => relative(RENDERER, p).split(sep).join("/");

/** 递归收集 renderer 下所有 .ts/.tsx */
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(RENDERER);

/** 行级去注释:整行行注释与块注释置空(不处理字符串内的注释符——本仓极少) */
export function stripComments(src) {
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

/** idx 之前最近的一个 JSX 开标签名(属性里含 => 不影响:只找 "<字母") */
function enclosingTag(src, idx) {
  const m = [...src.slice(0, idx).matchAll(/<([A-Za-z][\w.]*)/g)];
  return m.length ? m[m.length - 1][1] : null;
}

/** idx 之前最近一个开标签的完整文本(截到它自己的 `>`;跳过引号/反引号/花括号内部) */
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
    else if (c === ">" && depth === 0 && src[i - 1] !== "=") return src.slice(at, i + 1); // "=>" 的 > 不算标签结束
  }
  return src.slice(at, at + 400);
}

/**
 * 把 CSS 拆成块:{ chain, prelude, body, decl }。chain = 祖先 prelude 序列
 * (@media/@supports/@layer 等 at-rule 原样保留,用来判定作用域)。decl = 纯声明块。
 */
function cssBlocks(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const stack = [];
  let prelude = "";
  let bodyStart = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") {
      stack.push({ prelude: prelude.trim(), start: i + 1 });
      prelude = "";
    } else if (c === "}") {
      const top = stack.pop();
      if (!top) continue;
      const body = src.slice(top.start, i);
      const chain = stack.map((s) => s.prelude);
      out.push({ chain, prelude: top.prelude, body, decl: !body.includes("{") });
      // 块结束后,外层块的 prelude 重新累积
      prelude = "";
      bodyStart = i + 1;
    } else if (c === ";" && stack.length === 0) {
      prelude = "";
    } else {
      prelude += c;
    }
  }
  return out;
}

let passed = 0;
let total = 0;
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

/* ───────────────────────── T1 ───────────────────────── */
{
  const f = join(RENDERER, "components/ThreadSwitcher.tsx");
  const src = code(f);
  const idx = src.indexOf("data-testid={`thread-tab-");
  test("T1 会话标签页本体是 <button role=\"tab\">(键盘可聚焦)", () => {
    assert.ok(idx >= 0, "ThreadSwitcher.tsx: 找不到 thread-tab-* testid");
    const tag = enclosingTag(src, idx);
    assert.equal(tag, "button", `thread-tab-* 挂在 <${tag}> 上——必须是 <button>(div 不可聚焦)`);
    const tagText = enclosingOpenTag(src, idx);
    assert.ok(/\brole="tab"/.test(tagText), "thread-tab 按钮缺 role=\"tab\"");
    assert.ok(/\btype="button"/.test(tagText), "thread-tab 按钮缺 type=\"button\"(表单内会误提交)");
    assert.ok(/\btabIndex=\{/.test(tagText), "thread-tab 按钮缺计算式 tabIndex(ARIA Tabs 是漫游 tabindex:选中项 0,其余 -1)");
    assert.ok(/\baria-selected=\{/.test(tagText), "thread-tab 按钮缺 aria-selected={…}(读屏据此播报当前会话)");
  });
  test("T1 标签行是 role=\"tablist\" 且标签带 aria-selected", () => {
    assert.ok(src.includes('role="tablist"'), "ThreadSwitcher.tsx: 标签容器缺 role=\"tablist\"");
    // 重命名输入框不得嵌在 <button> 里(interactive content 互嵌是非法 HTML;回车会触发按钮)
    const inputAt = src.slice(0, src.indexOf('data-testid="thread-rename-input"')).lastIndexOf("<input");
    if (inputAt >= 0) {
      const lastOpen = src.slice(0, inputAt).lastIndexOf("<button");
      const lastClose = src.slice(0, inputAt).lastIndexOf("</button>");
      assert.ok(lastClose > lastOpen, "ThreadSwitcher.tsx: 重命名输入框嵌在 <button> 内,应移到标签按钮外侧(同组兄弟)");
    }
  });
  test("T1 标签行接了方向键漫游(tablist onKeyDown + nextTabIndex 纯函数)", () => {
    assert.ok(/role="tablist"[^>]*onKeyDown=|onKeyDown=[^>]*role="tablist"/s.test(src), "ThreadSwitcher.tsx: tablist 没有 onKeyDown(ARIA Tabs 要求方向键在标签间移动)");
    assert.ok(/import\s*\{[^}]*nextTabIndex[^}]*\}\s*from\s*"[^"]*lib\/roving-tab(\.js|\.ts)?"/.test(src), "ThreadSwitcher.tsx: 未从 lib/roving-tab 引入 nextTabIndex");
  });
  const roving = await import("../src/renderer/lib/roving-tab.ts").catch(() => null);
  test("T1 nextTabIndex 纯函数:左右环绕、Home/End 到端、非漫游键 -1", () => {
    assert.ok(roving, "缺 src/renderer/lib/roving-tab.ts");
    const { nextTabIndex } = roving;
    assert.equal(nextTabIndex(0, 3, "ArrowRight"), 1);
    assert.equal(nextTabIndex(2, 3, "ArrowRight"), 0, "末项右移应环绕到首项");
    assert.equal(nextTabIndex(0, 3, "ArrowLeft"), 2, "首项左移应环绕到末项");
    assert.equal(nextTabIndex(1, 3, "Home"), 0);
    assert.equal(nextTabIndex(1, 3, "End"), 2);
    assert.equal(nextTabIndex(1, 3, "Enter"), -1, "非漫游键返回 -1(调用方不拦截)");
    assert.equal(nextTabIndex(0, 1, "ArrowRight"), 0, "单标签原地");
    assert.equal(nextTabIndex(5, 3, "ArrowRight"), -1, "焦点不在标签上时 -1");
    assert.equal(nextTabIndex(0, 0, "ArrowRight"), -1, "空列表 -1");
  });
}

/* ───────────────────────── T2 ───────────────────────── */
{
  const css = read(join(RENDERER, "index.css"));
  const m = css.match(/:where\(button[^)]*\):focus-visible\s*\{([^}]*)\}/);
  test("T2 全局焦点环规则不改元素圆角", () => {
    assert.ok(m, "index.css: 找不到全局 :focus-visible 规则");
    assert.ok(!/border-radius/.test(m[1]), "index.css: :focus-visible 规则里写了 border-radius(未分层规则会压过所有 Tailwind 圆角)");
  });
}

/* ───────────────────────── T3 ───────────────────────── */
{
  const css = read(join(RENDERER, "index.css"));
  const blocks = cssBlocks(css);
  const isLight = (chain) => chain.some((p) => /^html\.light\b/.test(p));
  // JS/第三方运行时注入的变量(CSS 里本来就不该有定义)
  const JS_INJECTED = new Set([
    "--app-height", // lib/app-height.ts:visualViewport 高度
    "--cp-speed", "--cp-thrust-deg", "--cp-rest", // 伴学 rAF 逐帧写入
    "--bob-duration", "--bob-delay", // 空态图标浮动动画
    "--shiki-light", // shiki 高亮 HTML 的内联双主题变量
  ]);
  const darkDefs = new Set();
  for (const b of blocks) {
    if (!b.decl || isLight(b.chain) || isLight([b.prelude])) continue;
    for (const m of b.body.matchAll(/(--[\w-]+)\s*:/g)) darkDefs.add(m[1]);
  }
  const bad = [];
  for (const b of blocks) {
    if (isLight(b.chain) || isLight([b.prelude])) continue;
    for (const m of b.body.matchAll(/var\((--[\w-]+)/g)) {
      const v = m[1];
      if (!darkDefs.has(v) && !JS_INJECTED.has(v)) bad.push(`${v} ← ${[...b.chain, b.prelude].join(" › ").slice(0, 70)}`);
    }
  }
  test("T3 暗色主题下生效的规则不引用仅浅色主题定义的 CSS 变量", () => {
    assert.equal(bad.length, 0, `悬空引用 ${bad.length} 处: ${bad.join("; ")}`);
  });
  test("T3 --exam-locked-mix 在 :root 有定义(锁定考试球背景)", () => {
    assert.ok(darkDefs.has("--exam-locked-mix"), "index.css: --exam-locked-mix 只在 html.light 定义,暗色下 .exam-bubble-locked 背景整条失效");
  });
}

/* ───────────────────────── T4 ───────────────────────── */
{
  const helper = join(RENDERER, "lib/scroll-motion.ts");
  const offenders = [];
  for (const f of files) {
    if (f === helper) continue;
    if (/behavior:\s*["']smooth["']/.test(code(f))) offenders.push(rel(f));
  }
  test("T4 renderer 无裸 behavior:\"smooth\"(一律走 scroll-motion)", () => {
    assert.equal(offenders.length, 0, `仍有无条件平滑滚动: ${offenders.join(", ")}`);
  });
  test("T4 lib/scroll-motion.ts 存在且读 prefers-reduced-motion", () => {
    assert.ok(existsSync(helper), "缺 src/renderer/lib/scroll-motion.ts");
    assert.ok(/prefers-reduced-motion/.test(read(helper)), "scroll-motion.ts 未检测 prefers-reduced-motion");
  });
  // 审计时有裸平滑滚动的 5 个文件必须真的改走 helper——而不是把滚动删了来让上一条变绿
  const SITES = ["lib/highlightText.ts", "components/MapRail.tsx", "components/artifacts/CodeWalkthroughArtifact.tsx", "App.tsx", "components/ChatStream.tsx"];
  // (同目录引入是 "./scroll-motion.js",路径里没有 "lib/",按文件名匹配)
  const unwired = SITES.filter((f) => !/from\s*"[^"]*\/scroll-motion(\.js|\.ts)?"/.test(code(join(RENDERER, f))));
  test("T4 审计点名的 5 个文件都接上了 scroll-motion(滚动没丢,只是改为尊重媒体查询)", () => {
    assert.equal(unwired.length, 0, `未接 scroll-motion: ${unwired.join(", ")}`);
  });
  const motion = await import("../src/renderer/lib/scroll-motion.ts").catch(() => null);
  test("T4 scrollBehaviorFor 纯函数:减少动效 → auto,否则 smooth", () => {
    assert.ok(motion, "缺 src/renderer/lib/scroll-motion.ts");
    assert.equal(motion.scrollBehaviorFor(true), "auto", "减少动效时必须瞬时(auto)");
    assert.equal(motion.scrollBehaviorFor(false), "smooth");
    // 无 DOM 的 Node 环境:视为不减少(不抛)
    assert.equal(motion.prefersReducedMotion(), false);
  });
}

/* ───────────────────────── T5 ───────────────────────── */
{
  const src = code(join(RENDERER, "components/ReviewPanel.tsx"));
  test("T5 复习自评失败有可见错误态 + 重试,不再静默吞错", () => {
    assert.ok(!/catch\s*\{\s*\}/.test(src), "ReviewPanel.tsx: 仍有空 catch(自评失败静默)");
    assert.ok(src.includes('data-testid="self-rating-error"'), "ReviewPanel.tsx: 缺自评失败错误态 (self-rating-error)");
  });
}

/* ───────────────────────── T6 ───────────────────────── */
{
  const src = code(join(RENDERER, "components/ChatStream.tsx"));
  test("T6 工具调用失败不把原始错误串当正文渲染", () => {
    assert.ok(!/\{label\}:\s*\{error\}/.test(src), "ChatStream.tsx: 仍是 `{label}: {error}` 裸渲染");
    assert.ok(src.includes('data-testid="tool-error-detail"'), "ChatStream.tsx: 缺可展开的原始错误 (tool-error-detail)");
  });
}

/* ───────────────────────── T7 ───────────────────────── */
{
  const REPL = ["focus:ring", "focus-visible:ring", "focus-within:ring", "focus:border", "focus-within:border"];
  const offenders = [];
  for (const f of files) {
    const src = code(f);
    if (!src.includes("outline-none")) continue;
    let hit = false;
    for (const m of src.matchAll(/outline-none/g)) {
      const tag = enclosingTag(src, m.index);
      if (tag === "input" || tag === "textarea") hit = true;
    }
    if (hit && !REPL.some((k) => src.includes(k))) offenders.push(rel(f));
  }
  test("T7 去掉 outline 的输入控件同文件有替代焦点指示", () => {
    assert.equal(offenders.length, 0, `输入框去了 outline 但全文件无 focus(-visible/-within):ring|border: ${offenders.join(", ")}`);
  });
}

/* ───────────────────────── T8 ───────────────────────── */
{
  const src = code(join(RENDERER, "components/ChatStream.tsx"));
  test("T8 流式对话区 role=\"log\" + aria-live=\"polite\"", () => {
    assert.ok(src.includes('role="log"'), "ChatStream.tsx: 对话流容器缺 role=\"log\"");
    assert.ok(src.includes('aria-live="polite"'), "ChatStream.tsx: 对话流容器缺 aria-live=\"polite\"");
  });
}

/* ───────────────────────── T9 ───────────────────────── */
{
  // [字符, 说明, 放行判定]
  const GLYPHS = [
    [/\u2715|\u2716|\u2718/g, "✕/✖/✘(关闭钮替身)", () => false],
    [/\u2717|\u2714/g, "✗/✔(对错替身)", (f) => rel(f) === "companion-bot-lab/CompanionBotLab.tsx"], // 开发实验室纯文本
    [/\u2605|\u2606/g, "★/☆(地图考试星替身,应为 lucide Star)", () => false],
    [/\u2705/g, "✅(图标替身)", (f, line) =>
      // 原生 <option> 文本放不进图标组件;测验/练习的 ✅/❌ 成对反馈是文案(待拍板项)
      rel(f) === "components/ModelVisionTab.tsx" ||
      (rel(f) === "lib/i18n.ts" && /^(quiz\.|exercise\.)/.test((line.match(/"([^"]+)":\s*"/) || [])[1] || ""))],
  ];
  const bad = [];
  for (const f of files) {
    const lines = code(f).split("\n");
    lines.forEach((l, i) => {
      for (const [re, label, allow] of GLYPHS) {
        if (re.test(l) && !allow(f, l)) bad.push(`${label} @ ${rel(f)}:${i + 1}`);
      }
    });
  }
  test("T9 字形不得充当图标(✕ ✖ ✘ ✗ ✔ ★/☆ 全面禁;✅ 仅测验/练习反馈正文与原生 <option>)", () => {
    assert.equal(bad.length, 0, `字形图标 ${bad.length} 处: ${bad.join("; ")}`);
  });
}

/* ───────────────────────── T10 ───────────────────────── */
{
  // 一行内按 JSX/模板字面量边界切段,段内按空白切 token;同段内同变体前缀的 bg-* 只许一个
  const conflicts = [];
  for (const f of files) {
    code(f).split("\n").forEach((line, i) => {
      for (const seg of line.split(/["'`{}=<>;,]/)) {
        const groups = new Map();
        for (const tok of seg.trim().split(/\s+/)) {
          const m = tok.match(/^((?:[\w-]+:)*)(bg-[\w./%()[\]-]+)$/);
          if (!m) continue;
          const k = m[1] + "bg-";
          groups.set(k, (groups.get(k) || []).concat(tok));
        }
        for (const v of groups.values()) {
          if (v.length > 1) conflicts.push(`${rel(f)}:${i + 1} {${v.join(" | ")}}`);
        }
      }
    });
  }
  test("T10 className 内同变体 bg-* 工具类不重复(死类/后者生效)", () => {
    assert.equal(conflicts.length, 0, `冲突 ${conflicts.length} 处: ${conflicts.slice(0, 6).join("; ")}${conflicts.length > 6 ? " …" : ""}`);
  });
}

/* ───────────────────────── T11 ───────────────────────── */
{
  // OKLCH → sRGB 原始换算(CSS Color 4 矩阵 + sRGB 传递函数,越界通道钳制)。
  // 口径依据(2026-12-19 实测):Electron 44 / Chromium 152 的 canvas 把越界 oklch() 光栅化成
  // 原始换算值(逐通道钳制),不是 CSS Color 4 的降彩度映射。`--x-rgb` 供 Tailwind 工具类
  // rgb(var(--x-rgb)/a) 用,必须等于引擎对 `--x`(oklch)的实际渲染——否则同一个 token 在
  // 工具类(bg-brand)和 CSS 渐变(var(--brand))里是两种颜色。暗色层此前有 12 对、左栏锁定层
  // 2 对对不上(以 hex 回退值为准手填的)。没有 oklch 源的令牌退回 hex。
  function oklchToRgbRaw(L, C, h) {
    const hr = (h * Math.PI) / 180;
    const a = C * Math.cos(hr), b = C * Math.sin(hr);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
    const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    const enc = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
    return [r, g, bl].map((c) => Math.round(Math.max(0, Math.min(1, enc(c))) * 255)).join(" ");
  }
  test("T11 换算函数自检(锚点 = Electron 44 canvas 实渲值,防系数抄错)", () => {
    assert.equal(oklchToRgbRaw(0.748, 0.229, 137.6), "88 204 1", "brand(色域内)");
    assert.equal(oklchToRgbRaw(0.5, 0.16, 237.1), "0 108 177", "浅色 accent(越界:蓝通道钳到 0)");
    assert.equal(oklchToRgbRaw(0.92, 0.16, 90), "255 223 83", "gold-light(越界:红通道钳到 255)");
    assert.equal(oklchToRgbRaw(0.42, 0.06, 300), "82 69 105", "exam-locked(色域内)");
  });

  const css = read(join(RENDERER, "index.css"));
  const blocks = cssBlocks(css).filter((b) => b.decl);
  const inSupports = (b) => b.chain.some((p) => /^@supports/.test(p));
  const esc = (s) => s.replace(/-/g, "\\-");
  const mismatches = [];
  let pairs = 0;
  let oklchPairs = 0;
  for (const sel of [":root", "html.light", "html.light .map-rail-scope"]) {
    const bodyOf = (sup) => blocks.filter((b) => b.prelude === sel && inSupports(b) === sup).map((b) => b.body).join("\n");
    const base = bodyOf(false), sup = bodyOf(true);
    if (!base) continue;
    for (const m of base.matchAll(/(--[\w-]+)-rgb:\s*(\d+)\s+(\d+)\s+(\d+)/g)) {
      const name = m[1];
      const okM = sup.match(new RegExp(`${esc(name)}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)`));
      let want;
      if (okM) {
        want = oklchToRgbRaw(+okM[1], +okM[2], +okM[3]);
        oklchPairs++;
      } else {
        const hexM = base.match(new RegExp(`${esc(name)}:\\s*#([0-9A-Fa-f]{6})(?:[0-9A-Fa-f]{2})?\\s*;`));
        if (!hexM) continue; // 既无 oklch 源也无 hex(理论上不该有,T3 不覆盖这种)
        want = [0, 2, 4].map((i) => parseInt(hexM[1].slice(i, i + 2), 16)).join(" ");
      }
      pairs++;
      const got = `${m[2]} ${m[3]} ${m[4]}`;
      if (want !== got) mismatches.push(`${sel} ${name}: 应为 ${want}(${okM ? "oklch 源" : "hex"}) 实填 ${got}`);
    }
  }
  test(`T11 颜色令牌 -rgb 与 oklch 源的引擎实渲一致(核对 ${pairs} 对,其中 oklch 源 ${oklchPairs} 对)`, () => {
    assert.equal(mismatches.length, 0, `漂移 ${mismatches.length} 对: ${mismatches.join("; ")}`);
  });
  test("T11 令牌对账覆盖到三个层且以 oklch 源为主(防正则失配后空跑/全部退回 hex)", () => {
    assert.ok(pairs >= 60, `只核对到 ${pairs} 对(预期 ≥60),选择器或格式变了要同步本套件`);
    assert.ok(oklchPairs >= 50, `只有 ${oklchPairs} 对走 oklch 源(预期 ≥50),@supports 层解析失配了`);
  });
}

/* ───────────────────────── T12 ───────────────────────── */
{
  const pkg = JSON.parse(read(join(ROOT, "package.json")));
  test("T12 本套件已注册进 verify:core", () => {
    assert.ok(pkg.scripts["verify:core"].includes("verify-ui-polish.mjs"), "package.json: verify:core 链里没有 verify-ui-polish");
  });
  // 真 GUI 断言在 ui-test.ts(不在 CI 跑,本地门禁);这里只锁"断言在场",防被顺手删掉
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  const MARKERS = [
    "ui-polish a11y: thread tabs are <button role=tab>",
    "Tab key reaches the thread tab stop",
    "ArrowRight moves focus + activates next tab",
    "focus ring keeps element geometry",
    "collapsed raw detail",
    "chat stream is role=log with aria-live=polite",
    "jump-to-message scroll is instant",
    "still highlights sentence by sentence in content order and follow-scroll is a single-step jump",
    "control run without reduced-motion",
  ];
  test("T12 真 GUI 断言在场(ui-test:标签页键盘 / 焦点环几何 / 工具错误折叠 / 减少动效滚动)", () => {
    for (const m of MARKERS) assert.ok(ui.includes(m), `ui-test.ts: 缺断言「${m}」`);
  });
  // 朗读跟句探针的两个易错点(都是实测踩出来的,退化回去断言会假红/空转):
  // ① CSS.highlights.get() 返回 Highlight 对象,必须取其首个 Range 的原文(直接 String() =
  //    "[object Highlight]");② 讲解区朗读中的按钮 testid 是 node-content-speak-active
  //    (对话流的 speech-stop-btn 是另一个实例的)。
  test("T12 朗读跟句探针读 Highlight 的 Range 原文、按讲解区朗读态按钮判起播", () => {
    assert.ok(ui.includes('h.values().next()'), "ui-test.ts: 探针没有取 Highlight 的 Range(会读成 [object Highlight])");
    assert.ok(ui.includes('[data-testid="node-content-speak-active"]'), "ui-test.ts: 探针没有按 node-content-speak-active 判朗读态");
  });
}

/* ─────────────────── T13 – T15(批次 2:触屏与移动 web)─────────────────── */
{
  const css = read(join(RENDERER, "index.css"));
  const blocks = cssBlocks(css);
  const isCoarse = (b) => b.chain.some((c) => c.includes("(pointer: coarse)"));
  test("T13 触屏命中区:粗指针下 .touch-hit(伪元素外扩到 ≥44)与 .touch-box(盒子长到 ≥44)在场,细指针零变化", () => {
    const hit = blocks.filter((b) => isCoarse(b) && /\.touch-hit::after/.test(b.prelude));
    assert.equal(hit.length, 1, "index.css: (pointer: coarse) 里缺少 .touch-hit::after 规则");
    assert.ok(/width:\s*max\(100%,\s*44px\)/.test(hit[0].body) && /height:\s*max\(100%,\s*44px\)/.test(hit[0].body), ".touch-hit::after 命中盒必须是 max(100%, 44px) × max(100%, 44px)");
    assert.ok(/position:\s*absolute/.test(hit[0].body), ".touch-hit::after 必须 absolute(不占布局)");
    const box = blocks.filter((b) => isCoarse(b) && /\.touch-box/.test(b.prelude));
    assert.equal(box.length, 1, "index.css: (pointer: coarse) 里缺少 .touch-box 规则");
    assert.ok(/min-width:\s*44px/.test(box[0].body) && /min-height:\s*44px/.test(box[0].body), ".touch-box 必须 min-width/min-height: 44px");
    // 细指针零变化:两条规则不得出现在 coarse 媒体之外
    const outside = blocks.filter((b) => !isCoarse(b) && /\.touch-(hit|box)(::after)?\s*[,{]/.test(b.prelude) && b.body.trim() !== "");
    assert.equal(outside.length, 0, `细指针下也出现了 touch-hit/touch-box 规则: ${outside.map((b) => b.prelude).join(" | ")}`);
  });
  // [文件, 定位标记, 期望的工具类, 说明]。图标钮(紧挨着排 / 与标签文字同组)用 touch-box 长盒子——
  // 伪元素外扩会盖住邻居;带可见底色或四周有净空的用 touch-hit——视觉尺寸一个像素都不变。
  const TOUCH = [
    ["components/ThreadSwitcher.tsx", "thread-gear-${", "touch-hit", "会话齿轮(16px;盒子长宽会给每个标签加 27px,标签条膨胀把「+」滚出屏——实测踩过)"],
    ["components/ThreadSwitcher.tsx", 'data-testid="thread-new"', "touch-hit", "新建会话 +(24px,标签条末尾,右侧是行的内边距)"],
    ["components/Toast.tsx", 'aria-label={t("action.close")}', "touch-hit", "通知胶囊关闭钮(24px,带底色的胶囊内)"],
    ["App.tsx", 'data-testid="layout-toggle-left"', "touch-box", "标题栏左栏开关(28px,2px 间距成组)"],
    ["App.tsx", 'data-testid="layout-toggle-right"', "touch-box", "标题栏右栏开关(28px,2px 间距成组)"],
    ["App.tsx", 'data-testid="font-smaller"', "touch-box", "标题栏 A-(28px,2px 间距成组)"],
    ["App.tsx", 'data-testid="font-larger"', "touch-box", "标题栏 A+(28px,2px 间距成组)"],
    ["App.tsx", 'data-testid="header-settings"', "touch-box", "标题栏设置齿轮(32px;窄/宽两种标题栏各一处)"],
    ["App.tsx", 'data-testid="header-profile"', "touch-hit", "标题栏头像(36px 圆形,四周有净空)"],
    ["components/MapRail.tsx", 'data-testid="map-search-btn"', "touch-hit", "地图搜索药丸(约 22px 高)"],
    ["components/MapRail.tsx", "onClick={props.onOpenReview}", "touch-hit", "地图复习药丸(约 22px 高)"],
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomOut}", "touch-box", "图卡缩小钮(24px,4px 间距成组)"],
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomReset}", "touch-box", "图卡复位钮(24px)"],
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomIn}", "touch-box", "图卡放大钮(24px)"],
  ];
  test("T13 触屏命中区:批次 2 清单内的小目标都挂了命中区工具类", () => {
    for (const [f, marker, cls, label] of TOUCH) {
      const src = code(join(RENDERER, f));
      let idx = src.indexOf(marker);
      let n = 0;
      assert.ok(idx >= 0, `${f}: 找不到「${label}」的标记 ${marker}`);
      while (idx >= 0) {
        const tag = enclosingOpenTag(src, idx);
        assert.ok(/^<button\b/.test(tag), `${f}: 「${label}」的外层标签不是 <button>(${tag.slice(0, 40)})`);
        const cm = tag.match(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})/);
        assert.ok(cm, `${f}: 「${label}」没有静态 className`);
        const names = (cm[1] ?? cm[2] ?? cm[3] ?? "").split(/\s+/);
        assert.ok(names.includes(cls), `${f}: 「${label}」缺 .${cls}(实际 touch-* 类: ${names.filter((x) => x.startsWith("touch-")).join(" ") || "无"})`);
        n++;
        idx = src.indexOf(marker, idx + 1);
      }
      assert.ok(n >= 1, `${f}: 「${label}」出现次数为 0`);
    }
  });
  // 实测回归锁:会话标签行是横向滚动容器、「+」排在标签条末尾。齿轮/加号用 touch-box(盒子长到 44)
  // 会让每个标签宽 27px,三个标签就把「+」滚出可视区(390 宽下 x≈637)。所以这一行只许伪元素外扩;
  // 外扩的伪元素会被 overflow-x 滚动容器沿上下裁掉——行的最小高度保证 44 高放得下。
  test("T13 触屏命中区:会话标签条不因命中区变宽(齿轮/加号只走伪元素)+ 标签行最小高度 3rem + 头像让出右侧净空", () => {
    const ts = code(join(RENDERER, "components/ThreadSwitcher.tsx"));
    assert.ok(!ts.includes("touch-box"), "ThreadSwitcher.tsx: 出现 touch-box(会把标签条撑宽,把「+」挤出屏)");
    const row = blocks.filter((b) => isCoarse(b) && b.prelude.includes('[data-testid="thread-switcher"] > div'));
    assert.equal(row.length, 1, "index.css: (pointer: coarse) 里缺少标签行 [data-testid=\"thread-switcher\"] > div 规则");
    assert.ok(row[0].body.includes("min-height: 3rem"), "标签行粗指针下必须 min-height: 3rem(伪元素 44 高不被滚动容器裁)");
    const av = blocks.filter((b) => isCoarse(b) && b.prelude.includes('[data-testid="header-profile"]'));
    assert.equal(av.length, 1, "index.css: (pointer: coarse) 里缺少 [data-testid=\"header-profile\"] 规则");
    assert.ok(av[0].body.includes("margin-right: 6px"), "头像粗指针下必须让出右侧 6px(伪元素向右多 3px 会压住设置齿轮左缘)");
  });
  // 改后量测 + 主构建对照查实的四个触屏缺口(都不是细指针下的问题):
  // ① 齿轮伪元素右缘被下一个标签的包裹层(relative,DOM 在后)压掉 0.75px,真实命中宽 42.3;
  // ①' 末位标签的齿轮紧挨「+」(同为 touch-hit):两者中心只隔 36.5px,放不下两个 44px,「+」把齿轮右缘
  //     压掉 7.45px——36×44(单会话态 ui-test 同读数;只影响末位标签,多标签量测抓不到);
  // ② 「+」跟着标签条滚出可视区(390 宽 x≈632、1600 宽 x≈938——主构建同样),新建会话入口实际点不到;
  // ③ 栏宽手柄 44px 命中带盖住两侧顶行靠分界的各 22px(中栏「+」/ 右栏首个标签都被吃掉一截)。
  test("T13 触屏命中区:齿轮净空(标签包裹层右衬 0.65rem,末位 22px)/「+」钉在标签行右端(sticky + 不透明底)/栏宽手柄命中带从顶行之下开始", () => {
    const one = (needle, what) => {
      const b = blocks.filter((x) => isCoarse(x) && x.prelude === needle);
      assert.equal(b.length, 1, `index.css: (pointer: coarse) 里缺少(或重复)${what}规则`);
      return b[0].body;
    };
    assert.ok(one('[data-testid="thread-switcher"] [role="tablist"] > div', "标签包裹层").includes("padding-right: 0.65rem"), "标签包裹层粗指针下必须 padding-right: 0.65rem(齿轮伪元素 44 宽放得下,不压下一个标签)");
    assert.ok(one('[data-testid="thread-switcher"] [role="tablist"] > div:last-child', "末位标签包裹层").includes("padding-right: 22px"), "末位标签包裹层粗指针下必须 padding-right: 22px(齿轮与「+」两个 44px 命中区放得下:中心距 47.5px)");
    const plus = one('[data-testid="thread-new"]', "「+」");
    assert.ok(plus.includes("position: sticky") && plus.includes("right: 0.75rem"), "「+」粗指针下必须 position: sticky + right: 0.75rem(钉在标签行右端,不随标签条滚走)");
    assert.ok(plus.includes("background: rgb(var(--surface-1-rgb))"), "「+」钉住时标签从它下面滚过,必须有不透明底(与标签行同色)");
    assert.ok(one(".pane-resize-handle::before", "栏宽手柄命中带").includes("top: 3.5rem"), "栏宽手柄命中带粗指针下必须 top: 3.5rem(顶行让给会话标签行 / 笔记标签栏)");
  });
  // 触屏上「悬浮才出现」的控件:会话齿轮 / 代码块复制 / 课程卡导出删除都写了 pointer-coarse:opacity-100
  // (意图:触屏没有 hover,常显),但本仓从未定义这个 Tailwind 变体——构建产物里零条对应规则,三个类是死类,
  // 手机上这些控件一直不可见(齿轮不可见却有 44 命中区 = 看不见却点得到)。
  test("T13 触屏命中区:pointer-coarse / pointer-fine 变体在 Tailwind 配置里有定义(三处触屏常显的控件靠它)", () => {
    const cfg = read(join(ROOT, "tailwind.config.ts"));
    assert.ok(/addVariant\("pointer-coarse"/.test(cfg), "tailwind.config.ts: 没有 addVariant(\"pointer-coarse\", …)——TSX 里的 pointer-coarse:* 是死类");
    assert.ok(/addVariant\("pointer-fine"/.test(cfg), "tailwind.config.ts: 没有 addVariant(\"pointer-fine\", …)");
    const users = ["components/ThreadSwitcher.tsx", "components/CodeBlock.tsx", "components/MapRail.tsx"].filter((f) => code(join(RENDERER, f)).includes("pointer-coarse:"));
    assert.equal(users.length, 3, `pointer-coarse: 的使用点变了(${users.join(", ")});新增使用点请同步 ui-test 的粗指针断言`);
  });
  // 改后量测抓到的缺口:设置页药丸高 39px(新加的字号三档与主题/语言/引擎药丸同一模板),
  // 粗指针下不足 44。药丸四周有净空(行内 gap),用 touch-hit 只往上下扩。
  test("T13 触屏命中区:设置页药丸(主题/字号/语言/引擎共用 pill 类)走 .touch-hit——实测药丸高 39px", () => {
    const sv = code(join(RENDERER, "components/SettingsView.tsx"));
    for (const name of ["pillInactiveCls", "pillActiveCls"]) {
      const m = sv.match(new RegExp(`const ${name} =\\s*(?:\\n\\s*)?"([^"]*)"`));
      assert.ok(m, `SettingsView.tsx: 找不到 ${name} 字符串常量`);
      assert.ok(m[1].split(/\s+/).includes("touch-hit"), `SettingsView.tsx: ${name} 缺 .touch-hit`);
    }
    // 药丸模板只能经由这两个常量取类:直接在模板里写死类名的药丸会绕开命中区
    const parts = sv.split("px-4 py-2 rounded-xl text-body font-bold transition-all ${").slice(1);
    assert.ok(parts.length >= 10, `SettingsView.tsx: 药丸模板出现次数异常(${parts.length})`);
    for (const p of parts) assert.ok(/pill(?:Active|Inactive)Cls/.test(p.slice(0, 200)), `SettingsView.tsx: 有药丸模板没走 pill 类常量: ${p.slice(0, 60)}`);
  });
  test("T14 移动 web 安全区:viewport-fit=cover + 标题栏避让上 inset + 中栏避让下 inset(Electron 桌面 env()=0 零变化)", () => {
    const html = read(join(RENDERER, "index.html"));
    assert.ok(/viewport-fit=cover/.test(html), "index.html: viewport meta 缺 viewport-fit=cover");
    const top = blocks.filter((b) => /safe-area-inset-top/.test(b.body));
    assert.ok(top.some((b) => /\.app-header/.test(b.prelude)), "index.css: .app-header 没有 padding-top: env(safe-area-inset-top)");
    const bottom = blocks.filter((b) => /safe-area-inset-bottom/.test(b.body));
    assert.ok(bottom.some((b) => /chat-panel/.test(b.prelude)), "index.css: 中栏(chat-panel)没有 padding-bottom: env(safe-area-inset-bottom)");
  });
  test("T15 字号入口:useFontSize 暴露 set,设置页「外观」有三档选择(单栏档没有标题栏 A-/A+,此前无入口)", () => {
    const hook = code(join(RENDERER, "lib/useFontSize.ts"));
    assert.ok(/return \{[^}]*\bset\b[^}]*\}/.test(hook), "useFontSize.ts: 没有返回 set(size)");
    const sv = code(join(RENDERER, "components/SettingsView.tsx"));
    assert.ok(sv.includes('data-testid="settings-font-size"'), "SettingsView: 缺 settings-font-size 容器");
    assert.ok(sv.includes("data-testid={`settings-font-${size}`}"), "SettingsView: 三档按钮没有 data-testid=settings-font-<档>");
    assert.ok(sv.includes("onClick={() => onFontSet(size)}"), "SettingsView: 三档按钮没有调用 onFontSet(档)");
    assert.ok(sv.includes("aria-pressed={fontSize === size}"), "SettingsView: 三档按钮没有 aria-pressed 状态");
    for (const k of ["small", "medium", "large"]) {
      assert.ok(sv.includes(`{ size: "${k}" as FontSize, label: t("settings.fontSize.${k}") }`), `SettingsView: 缺 ${k} 档`);
    }
    const app = code(join(RENDERER, "App.tsx"));
    assert.ok(/<SettingsDrawer[\s\S]{0,800}?onFontSet=\{font\.set\}/.test(app), "App.tsx: SettingsDrawer 没接 onFontSet={font.set}");
    assert.ok(/<SettingsDrawer[\s\S]{0,800}?fontSize=\{font\.size\}/.test(app), "App.tsx: SettingsDrawer 没接 fontSize={font.size}");
    const drawer = app.slice(app.indexOf("function SettingsDrawer"));
    assert.ok(/<SettingsView[\s\S]{0,400}?fontSize=\{fontSize\}/.test(drawer) && /<SettingsView[\s\S]{0,400}?onFontSet=\{onFontSet\}/.test(drawer), "App.tsx: SettingsDrawer 没把 fontSize/onFontSet 透传给 SettingsView");
    const i18n = code(join(RENDERER, "lib/i18n.ts"));
    for (const k of ["label", "small", "medium", "large"]) {
      const n = (i18n.match(new RegExp(`"settings\\.fontSize\\.${k}":`, "g")) || []).length;
      assert.equal(n, 2, `i18n.ts: settings.fontSize.${k} 应中英各一条(实际 ${n})`);
    }
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    assert.ok(ui.includes("settings font-size entry sets the html font size"), "ui-test.ts: 缺字号入口的 GUI 断言");
  });
  // 真 GUI 断言在场:ui-test 窗口本身是细指针桌面窗,靠 CDP 把两件事仿真出来——
  //   Emulation.setTouchEmulationEnabled → (pointer: coarse) 成立,触屏命中区规则真的生效;
  //   Emulation.setSafeAreaInsetsOverride → env(safe-area-inset-*) 取非零值(刘海屏)。
  // (setEmulatedMedia 的 features 覆盖不了 pointer,实测;只能走触摸仿真。)
  test("T16 真 GUI 断言在场(批次 2:粗指针命中区 / 安全区 / 字号入口恢复原值)", () => {
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    for (const m of [
      "ui-polish: coarse pointer gives every batch-2 control a ≥44×44 hit area without changing what it looks like",
      "ui-polish: notched-viewport insets push the header row and the composer clear of the insets (and clear back to zero)",
      "ui-polish: settings font-size entry sets the html font size",
      "Emulation.setTouchEmulationEnabled",
      "Emulation.setSafeAreaInsetsOverride",
      "var restoreKey = out.beforeKey",
    ]) assert.ok(ui.includes(m), `ui-test.ts: 缺「${m}」`);
  });
}

console.log(`\n${passed === total ? "ALL PASS" : "FAILED"}: ${passed}/${total}`);
if (passed !== total) process.exit(1);
