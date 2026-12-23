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
 *   T17 toastAnchor 纯函数(胶囊居中于中栏、落在顶部各行之下;中栏不在场退回视口居中)+ Toast 容器
 *       改用锚点(此前钉视口顶部居中:任何三栏宽度下都压住右栏标签栏与会话标签行)
 *   T18 isLeadingHeadingDup 纯函数(正文首个标题与面板标题同文才算重复)+ 右栏不再渲染 kicker、
 *       同文时只把面板自己的标题视觉隐藏(正文 DOM 一个字不动——朗读跟句 / 画线靠它逐字对齐)
 *   T19 文字对比度(WCAG 相对亮度实算,非肉眼):会话标签行静止不透明度下 ≥4.5;浅色三级文字 ≥4.5;
 *       浅色 text-brand 当文字用读 brand-dark;左栏深色玻璃面板在浅色模式把语义色锁回暗色档;
 *       检测器复测后的残留(右栏角标 / 标题栏调色板色 / 浅色 review / 暗色冻结枚数);三条真 GUI 断言在场
 *
 * 跑法: npx tsx scripts/verify-ui-polish.mjs (也被 verify:core 调用;tsx 是为了直测
 *       roving-tab / scroll-motion / toast-anchor / heading-dup 四个纯函数模块)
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
  // 例外:带可见边框的工具钮(图卡 − / % / + / 放大查看)盒子长到 44 等于看得见的放大(隔离评审员拦下),
  // 改用 touch-hit + 粗指针下把间距拉到 20px(见下一条测试),外扩的命中区互不相压。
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
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomOut}", "touch-hit", "图卡缩小钮(带边框,24px;粗指针下间距见下一条测试)"],
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomReset}", "touch-hit", "图卡复位钮(带边框,24px 高)"],
    ["components/artifacts/MermaidArtifact.tsx", "onClick={zoomIn}", "touch-hit", "图卡放大钮(带边框,24px)"],
    ["components/artifacts/MermaidArtifact.tsx", 'data-testid="mermaid-expand"', "touch-hit", "图卡放大查看钮(带边框,24px,与缩放钮同排;批次 2 漏网,隔离评审指出量测没覆盖图卡后补量补上)"],
    ["components/artifacts/MermaidArtifact.tsx", 'data-testid="mermaid-open-live"', "touch-hit", "图卡 mermaid.live 链接(一行小字;外扩 44 高落在卡片内边距与标题行下间距里,卡片不裁切)"],
    ["components/MapRail.tsx", 'data-testid="course-row-export"', "touch-hit", "课程行「导出」(38×19,手机上常显;批次 3b 做导入面板时补量才发现)"],
    ["components/MapRail.tsx", 'data-testid="course-row-delete"', "touch-hit", "课程行「删除」(38×19,与「导出」相隔 10px,中心距 48)"],
    ["components/MapRail.tsx", "onClick={() => setTab(k)}", "touch-hit", "导入来源 tab(35 高;换行后的行间距见下一条测试)"],
  ];
  // 图卡工具钮(− / % / + / 放大查看)带可见边框:盒子长到 44 等于看得见的放大(隔离评审员:触屏下看起来应与
  // 鼠标下一致)。只许伪元素外扩。外扩后每个钮的命中区是 44 宽,26 宽的钮中心距必须 ≥44 两个邻居才不相压
  // (相压时靠后的钮压掉靠前的:靠前那个的真实命中宽只剩 26 + 间距)。界面字号 16/17/18px 下钮宽 24~27,
  // 间距 20px 三档都够(最小档 24 + 20 = 44)。
  test("T13 触屏命中区:图卡工具钮只走伪元素外扩(可见盒子不变)+ 粗指针下间距 20px", () => {
    const ma = code(join(RENDERER, "components/artifacts/MermaidArtifact.tsx"));
    assert.ok(!ma.includes("touch-box"), "MermaidArtifact.tsx: 出现 touch-box(带边框的工具钮盒子长到 44 = 看得见的放大)");
    assert.ok(ma.includes('data-testid="mermaid-toolbar"'), 'MermaidArtifact.tsx: 缩放钮与放大查看钮的外层容器缺 data-testid="mermaid-toolbar"');
    const one = (needle) => blocks.filter((x) => isCoarse(x) && x.prelude === needle);
    for (const [sel, what] of [['[data-testid="mermaid-zoom-controls"]', "缩放钮组"], ['[data-testid="mermaid-toolbar"]', "工具钮行"]]) {
      const b = one(sel);
      assert.equal(b.length, 1, `index.css: (pointer: coarse) 里缺少(或重复)${what}的间距规则 ${sel}`);
      assert.ok(/(^|[^-\\w])gap:\s*20px;/.test(b[0].body), `${what}粗指针下必须 gap: 20px(24 宽的钮中心距 44,外扩的命中区不互相压)`);
    }
    // 行尾的放大查看钮右侧是 mermaid.live 链接(同为定位元素,DOM 在后,只隔 8px):外扩的 9px 会被它压掉
    const tb = one('[data-testid="mermaid-toolbar"]')[0];
    assert.ok(/margin-right:\s*0\.25rem;/.test(tb.body), "工具钮行粗指针下必须让出右侧净空 margin-right: 0.25rem(否则放大查看钮的命中区右缘被 mermaid.live 链接压掉)");
    // 导入来源 tab 同理:35 高的钮外扩到 44 后上下各伸 4.5px,换行后两行之间只有 4px——行间距必须拉开
    const tabs = one('[data-testid="import-source-tabs"]');
    assert.equal(tabs.length, 1, 'index.css: (pointer: coarse) 里缺少(或重复)导入来源 tab 的行间距规则 [data-testid="import-source-tabs"]');
    assert.ok(/row-gap:\s*10px;/.test(tabs[0].body), "导入来源 tab 粗指针下必须 row-gap: 10px(上下两行中心距 45,外扩的命中区不互相压)");
    // 细指针零变化:间距规则只许出现在粗指针媒体里
    const fineTabs = blocks.filter((x) => !isCoarse(x) && x.prelude === '[data-testid="import-source-tabs"]');
    assert.equal(fineTabs.length, 0, "细指针下也出现了导入来源 tab 的行间距规则");
    const fine = blocks.filter((x) => !isCoarse(x) && (x.prelude === '[data-testid="mermaid-zoom-controls"]' || x.prelude === '[data-testid="mermaid-toolbar"]'));
    assert.equal(fine.length, 0, `细指针下也出现了图卡工具钮的间距规则: ${fine.map((b) => b.prelude).join(" | ")}`);
  });
  test("T13 批次 3b 的真 GUI 断言在场(导入面板小控件的触屏命中区)", () => {
    assert.ok(read(join(ROOT, "src/main/dev-harness/ui-test.ts")).includes("ui-polish: import panel's export / delete buttons and source tabs reach a 44px hit area"), "ui-test.ts: 缺导入面板触屏命中区断言");
  });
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
    assert.ok(plus.includes("position: sticky") && /(^|[^-\w])right:\s*0;/.test(plus), "「+」粗指针下必须 position: sticky + right: 0(钉在标签行右缘,不随标签条滚走)");
    assert.ok(plus.includes("padding-right: 0.75rem") && plus.includes("width: calc(1.5rem + 0.375rem + 0.75rem)"), "「+」的不透明底必须延伸到滚动容器右缘(right: 0 + 右内边距 + 盒子加宽补回;只盖住自身时右侧会露出被裁断的标签文字)");
    // sticky 的吸附位是滚动容器的「内容缘」:行原有的 12px 右留白(px-3)留在滚动容器内时,「+」右边 13px 的留白带里
    // 照样滚着标签文字(420 宽、标签条溢出时实测露出一截 label)。把留白挪到滚动容器外(margin-right),
    // 那一带就是行自己的不透明底。
    const strip = one('[data-testid="thread-switcher"] > div', "标签行滚动容器");
    assert.ok(/(^|[^-\w])padding-right:\s*0;/.test(strip) && /(^|[^-\w])margin-right:\s*0\.75rem;/.test(strip), "标签行滚动容器粗指针下必须 padding-right: 0 + margin-right: 0.75rem(行的右留白挪到滚动容器外,「+」与行右缘之间不再露出被裁断的标签文字)");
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

/* ───────────────────────── T17 ───────────────────────── */
{
  const mod = await import("../src/renderer/lib/toast-anchor.ts").catch(() => null);
  test("T17 toastAnchor 纯函数:居中于中栏、落在顶部各行之下;中栏不在场退回视口居中", () => {
    assert.ok(mod, "缺 src/renderer/lib/toast-anchor.ts");
    const { toastAnchor, TOAST_GAP, TOAST_TOP_FALLBACK } = mod;
    const vw = 1600, vh = 1000;
    const header = { left: 0, right: 1600, top: 0, bottom: 51 };
    const threadRow = { left: 300, right: 1100, top: 51, bottom: 99 };
    const nbTabs = { left: 1100, right: 1600, top: 51, bottom: 95 };
    const chat = { left: 300, right: 1100, top: 51, bottom: 1000 };
    // 三栏:居中于中栏(不是视口),顶部落到最下面那一行(会话标签行)之下
    assert.deepEqual(toastAnchor({ viewport: { width: vw, height: vh }, chat, rows: [header, threadRow, nbTabs] }), { left: 700, top: 99 + TOAST_GAP, mode: "pane" });
    // 右栏标签行更低时跟着下移(右栏的标签同样不得被压)
    const lowerTabs = { ...nbTabs, bottom: 108 };
    assert.equal(toastAnchor({ viewport: { width: vw, height: vh }, chat, rows: [header, threadRow, lowerTabs] }).top, 108 + TOAST_GAP);
    // 中栏不在场:视口居中
    assert.deepEqual(toastAnchor({ viewport: { width: vw, height: vh }, chat: null, rows: [header] }), { left: 800, top: 51 + TOAST_GAP, mode: "viewport" });
    // 零尺寸 / 整条在屏幕外的行与中栏都算不在场
    const hidden = { left: 0, right: 0, top: 0, bottom: 0 };
    const offscreen = { left: -500, right: -100, top: 51, bottom: 99 };
    assert.deepEqual(toastAnchor({ viewport: { width: 390, height: 844 }, chat: offscreen, rows: [hidden, offscreen] }), { left: 195, top: TOAST_TOP_FALLBACK, mode: "viewport" });
    // 一行都不在场:回落到标题栏之下
    assert.equal(toastAnchor({ viewport: { width: 390, height: 844 }, chat: null, rows: [] }).top, TOAST_TOP_FALLBACK);
    // 矮视口:落点不被顶出屏幕
    assert.ok(toastAnchor({ viewport: { width: 390, height: 300 }, chat: null, rows: [{ left: 0, right: 390, top: 0, bottom: 290 }] }).top <= 200);
  });
  const src = code(join(RENDERER, "components/Toast.tsx"));
  test("T17 Toast 容器改用锚点(不再钉视口顶部居中——任何三栏宽度下都压住右栏标签栏与会话标签行)", () => {
    assert.ok(/import\s*\{[^}]*toastAnchor[^}]*\}\s*from\s*"[^"]*lib\/toast-anchor(\.js|\.ts)?"/.test(src), "Toast.tsx: 未从 lib/toast-anchor 引入 toastAnchor");
    const idx = src.indexOf('aria-live="polite"');
    assert.ok(idx >= 0, "Toast.tsx: 找不到 Toast 容器(aria-live=polite)");
    const tag = enclosingOpenTag(src, idx);
    assert.ok(!/\btop-14\b/.test(tag) && !/\bleft-1\/2\b/.test(tag), "Toast.tsx: 容器还带着 top-14 / left-1/2(视口顶部居中)");
    assert.ok(/style=\{\{\s*left:\s*anchor\.left,\s*top:\s*anchor\.top,\s*transform:\s*"translateX\(-50%\)"\s*\}\}/.test(tag), "Toast.tsx: 容器必须用锚点的 left/top(style),水平平移半幅居中");
    assert.ok(/z-\[var\(--z-floating\)\]/.test(tag), "Toast.tsx: 容器必须走 floating 档(z-[var(--z-floating)]):抽屉(overlay)之上、确认卡(modal)之下——旧版 z-100 盖确认卡是倒挂,批次 5 修");
    // 锚点输入从真实 DOM 量:中栏 + 顶部三行(标题栏 / 会话标签行 / 右栏笔记标签栏)一个都不能少
    for (const sel of ['[data-testid="chat-panel"]', '".app-header"', '[data-testid="thread-switcher"]', '[data-testid="notebook-tabs"]']) {
      assert.ok(src.includes(sel), `Toast.tsx: 锚点量测漏了 ${sel}`);
    }
    // 布局自己变了没有事件可听:切走 / 切回左栏、拖栏宽、单栏切屏都是面板自己的事,window 的 resize / 按键 /
    // 指针按下一概不触发(切栏的那次指针按下还发生在布局变化之前)——T2 实测胶囊停在原位、压住右栏标签栏。
    // 在场期间逐帧重量(读数不变就不触发重渲染),胶囊始终跟着中栏。
    assert.ok(/requestAnimationFrame\(/.test(src) && /cancelAnimationFrame\(/.test(src), "Toast.tsx: 胶囊在场期间必须逐帧重量锚点(requestAnimationFrame 循环,清理时 cancelAnimationFrame)——只在 resize / keydown / pointerdown 时重量,切栏后胶囊停在原位压住右栏标签栏");
  });
}

/* ───────────────────────── T18 ───────────────────────── */
{
  const mod = await import("../src/renderer/lib/heading-dup.ts").catch(() => null);
  test("T18 isLeadingHeadingDup 纯函数:正文首个标题与面板标题同文才算重复", () => {
    assert.ok(mod, "缺 src/renderer/lib/heading-dup.ts");
    const { isLeadingHeadingDup, leadingHeading, normalizeHeadingText } = mod;
    assert.equal(isLeadingHeadingDup("教学人设与对话", "# 教学人设与对话\n\n正文"), true, "ATX 同文");
    assert.equal(isLeadingHeadingDup("欢迎使用 LookatStudy", "---\ntitle: x\n---\n\n<!-- 注释 -->\n\n#  **欢迎使用 LookatStudy**  #\n\n正文"), true, "front matter / HTML 注释 / 行内强调 / 闭合 # 都不算差异");
    assert.equal(isLeadingHeadingDup("Chapter 3", "Chapter 3\n========\n\ntext"), true, "Setext 一级");
    assert.equal(isLeadingHeadingDup("小结", "小结\n---\n\n- a"), true, "Setext 二级");
    assert.equal(isLeadingHeadingDup("A & B", "# A &amp; B\n"), true, "HTML 实体解码后同文");
    assert.equal(isLeadingHeadingDup("章节考试:生成、限时与结算", "# 章节考试\n\n正文"), false, "正文首标题只是面板标题的一部分——不算同文,两边都保留");
    assert.equal(isLeadingHeadingDup("Propose → Apply", "# Propose → Apply 协议"), false);
    assert.equal(isLeadingHeadingDup("标题", "正文第一行没有标题\n\n## 小标题"), false, "首个标题不在正文开头(前面有正文)→ 不算");
    assert.equal(isLeadingHeadingDup("列表", "- a\n- b\n\n---"), false, "列表项后的 --- 是分隔线,不是 Setext");
    assert.equal(isLeadingHeadingDup("", "# 空"), false, "空标题");
    assert.equal(isLeadingHeadingDup("空", ""), false);
    assert.equal(leadingHeading("没有标题的正文"), null);
    assert.equal(leadingHeading(""), null);
    assert.equal(leadingHeading("---\n---\n"), null, "只有 front matter");
    assert.equal(normalizeHeadingText("  Hello   <em>World</em> "), "hello world");
  });
  const src = code(join(RENDERER, "components/NotebookPanel.tsx"));
  test("T18 右栏不再渲染 kicker;正文首标题同文时只把面板自己的标题视觉隐藏(正文 DOM 不动)", () => {
    assert.ok(!/text-caption font-bold text-brand uppercase tracking-wider mb-1/.test(src), "NotebookPanel.tsx: 节点类型 kicker(uppercase tracking-wider)还在——kicker/eyebrow 是设计底线禁用项");
    assert.ok(!src.includes("notebook.node_type."), "NotebookPanel.tsx: 还在引用 notebook.node_type.* 文案");
    assert.ok(src.includes("isLeadingHeadingDup(selectedNode.title, content)"), "NotebookPanel.tsx: 没有用 isLeadingHeadingDup(面板标题, 课文原文) 判定");
    const idx = src.indexOf('data-testid="node-content-title"');
    assert.ok(idx >= 0, "NotebookPanel.tsx: 找不到 node-content-title");
    const tag = enclosingOpenTag(src, idx);
    assert.ok(/\btitleDup \? "sr-only" : ""/.test(tag), "面板标题在正文首标题同文时必须 sr-only(留在 DOM、视觉隐藏);不得改成条件渲染");
    // 正文只读:渲染入口照旧吃原文,判定函数不改写它
    assert.ok(src.includes("{normalizeMathNotation(content)}"), "NotebookPanel.tsx: 正文渲染入口变了(T18 的「正文 DOM 不动」前提要重新核)");
    const i18n = code(join(RENDERER, "lib/i18n.ts"));
    assert.ok(!i18n.includes('"notebook.node_type.'), "i18n.ts: notebook.node_type.* 已无引用,应一并删除(中英各三条)");
  });
}

/* ───────────────────────── T19 ───────────────────────── */
{
  // WCAG 对比度:口径与 impeccable 检测器一致——前景带 alpha 时先在 sRGB 空间与背景混合
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const blend = (fg, bg, a) => fg.map((c, i) => a * c + (1 - a) * bg[i]);
  const hex = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const css = read(join(RENDERER, "index.css"));
  const blocks = cssBlocks(css).filter((b) => b.decl);
  const inSup = (b) => b.chain.some((p) => /^@supports/.test(p));
  const rgbOf = (sel, sup) => {
    const body = blocks.filter((b) => b.prelude === sel && inSup(b) === sup).map((b) => b.body).join("\n");
    const map = {};
    for (const m of body.matchAll(/(--[\w-]+)-rgb:\s*(\d+)\s+(\d+)\s+(\d+)/g)) map[m[1]] = [+m[2], +m[3], +m[4]];
    return map;
  };
  const dark = rgbOf(":root", false), light = rgbOf("html.light", false);
  const rule = (prelude) => blocks.filter((b) => b.prelude === prelude).map((b) => b.body).join("\n");
  const AA = 4.5;

  test("T19 会话标签行静止不透明度下,未选中标签文字 ≥4.5:1(暗色 / 浅色;此前 0.7 → 4.0 / 3.4)", () => {
    const ts = code(join(RENDERER, "components/ThreadSwitcher.tsx"));
    // 取行上第一个「空格 opacity-<n> 空格」(hover:opacity-100 的前面是冒号,不算)
    const m = /data-testid="thread-switcher"[\s\S]{0,400}?className="[^"]*?\sopacity-(\d+)\s/.exec(ts);
    assert.ok(m, "ThreadSwitcher.tsx: 找不到标签行(容器下的首行)的 opacity-<n>");
    const darkOpacity = Number(m[1]) / 100;
    const baseSel = 'html.light [data-testid="thread-switcher"] > div';
    const lightRules = blocks.filter((b) => b.prelude === baseSel || b.prelude.startsWith(`${baseSel}:`));
    const lightBody = (re) => (lightRules.find((b) => re.test(b.prelude))?.body ?? "").trim();
    const lightRule = lightBody(/^html\.light \[data-testid="thread-switcher"\] > div$/);
    const lm = /opacity:\s*([\d.]+)/.exec(lightRule);
    assert.ok(lm, "index.css: 缺 html.light [data-testid=\"thread-switcher\"] > div { opacity } (浅色主题行不透明度)");
    const lightOpacity = Number(lm[1]);
    for (const [name, tok, o] of [["暗色", dark, darkOpacity], ["浅色", light, lightOpacity]]) {
      const bg = tok["--surface-1"];
      const fg = blend(tok["--ink-muted"], bg, o);
      assert.ok(contrast(fg, bg) >= AA, `${name}:未选中标签文字 ${contrast(fg, bg).toFixed(2)}:1(ink-muted × 行不透明度 ${o} 落在 surface-1 上),应 ≥4.5`);
      assert.ok(o < 1, `${name}:行不透明度 ${o}——标签行仍应比正文退后(设计:低对比文字标签,悬停 / 聚焦才提到 100%)`);
    }
    // 悬停 / 键盘聚焦进来提到 100%(浅色层规则的特异性更高,必须自己补全这两个状态)
    const toFull = /^opacity:\s*1;?\s*$/;
    assert.ok(toFull.test(lightBody(/:hover/)) && toFull.test(lightBody(/:focus-within/)), "index.css: 浅色层的标签行不透明度规则没有补 :hover / :focus-within → 100%(会压过 Tailwind 的 hover:opacity-100)");
  });

  test("T19 浅色主题的三级文字在白 / surface-1 / 输入卡底上 ≥4.5:1(ink-faint 此前 4.2 / ink-muted 勉强)", () => {
    const bgs = [["白", hex("FFFFFF")], ["surface-1", light["--surface-1"]], ["输入卡底", blend(light["--ink"], light["--surface-1"], 0.05)]];
    for (const tok of ["--ink-muted", "--ink-faint"]) {
      for (const [name, bg] of bgs) {
        const c = contrast(light[tok], bg);
        assert.ok(c >= AA, `浅色 ${tok}(${light[tok].join(" ")}) 在${name}上 ${c.toFixed(2)}:1,应 ≥4.5`);
      }
    }
    // 层级不塌:faint 仍明显弱于 muted,muted 弱于正文 ink
    assert.ok(lum(light["--ink-muted"]) < lum(light["--ink-faint"]) * 0.8, "浅色 ink-muted 与 ink-faint 太接近,三级文字层级塌了");
    assert.ok(lum(light["--ink"]) < lum(light["--ink-muted"]), "浅色 ink 应强于 ink-muted");
  });

  test("T19 浅色主题把 text-brand 当文字用时读 brand-dark(白 / surface-1 / 10% 色底 ≥4.5;此前 4.55 / 4.29 / 3.8)", () => {
    const base = rule("html.light .text-brand");
    assert.ok(/--brand-dark-rgb/.test(base), "index.css: 缺 html.light .text-brand { color: … --brand-dark-rgb … }");
    const hov = rule('html.light .hover\\:text-brand:hover');
    assert.ok(/--brand-dark-rgb/.test(hov), "index.css: 缺 html.light .hover\\:text-brand:hover 的同款覆盖(5 处悬停态)");
    const fg = light["--brand-dark"];
    for (const [name, bg] of [["白", hex("FFFFFF")], ["surface-1", light["--surface-1"]], ["brand 10% 色底", blend(light["--brand"], light["--surface-1"], 0.1)]]) {
      const c = contrast(fg, bg);
      assert.ok(c >= AA, `浅色 text-brand(brand-dark ${fg.join(" ")}) 在${name}上 ${c.toFixed(2)}:1,应 ≥4.5`);
    }
    // 只在浅色主题生效:暗色主题 text-brand 在深底上本就 ≥4.5,不得被这条覆盖波及
    assert.equal(blocks.filter((b) => /^\.text-brand\b/.test(b.prelude) && !b.chain.some((c) => /html\.light/.test(c))).length, 0, "index.css: 出现了不受 html.light 约束的 .text-brand 覆盖规则");
  });

  test("T19 左栏深色玻璃面板在浅色模式下把语义色锁回暗色档(浅色档 brand/review/accent 落在深玻璃上只有 2.8–3.9)", () => {
    const sel = "html.light .map-rail-scope .rail-glass";
    // 两个层各自对账:hex 回退层比 -rgb 通道,@supports oklch 层比 oklch 原值
    const decls = (s, sup) => {
      const body = blocks.filter((b) => b.prelude === s && inSup(b) === sup).map((b) => b.body).join("\n");
      const map = {};
      for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[m[1]] = m[2].trim();
      return map;
    };
    const glass = decls(sel, false), glassOk = decls(sel, true), darkHex = decls(":root", false), darkOk = decls(":root", true);
    assert.ok(Object.keys(glass).length > 0 && Object.keys(glassOk).length > 0, `index.css: 缺 ${sel} 语义色锁定块(hex 层 ${Object.keys(glass).length} 条 / oklch 层 ${Object.keys(glassOk).length} 条)`);
    for (const t of ["brand", "brand-dark", "brand-light", "accent", "accent-dark", "gold", "gold-dark", "review", "warning", "exam"]) {
      assert.equal(glass[`--${t}-rgb`], darkHex[`--${t}-rgb`], `${sel}(hex 层): --${t}-rgb 应等于 :root 的暗色档`);
      assert.equal(glassOk[`--${t}`], darkOk[`--${t}`], `${sel}(oklch 层): --${t} 应等于 :root 的暗色档`);
    }
    // 逐条对账(上面只抽查十个 -rgb / 原值):glow / ring / tint 这类带透明度的 hex 最容易手抄错一位
    // (首版就把 --exam-ring 抄成 …2E,是 verify-theme 的双层同步断言抓到的)。
    for (const [name, g, ref] of [["hex", glass, darkHex], ["oklch", glassOk, darkOk]]) {
      for (const [k, v] of Object.entries(g)) {
        assert.ok(ref[k] !== undefined, `${sel}(${name} 层): ${k} 在 :root 里没有对应定义`);
        assert.equal(v.toLowerCase(), String(ref[k]).toLowerCase(), `${sel}(${name} 层): ${k} 应与 :root 逐字相等(${v} ≠ ${ref[k]})`);
      }
    }
    // 玻璃上的 text-brand 读玻璃作用域的亮 brand。上面那条浅色覆盖(html.light .text-brand → brand-dark,给白底用)
    // 会一路落到深玻璃上:锁回去的 brand-dark(70 163 2)压在标签自己的 20% 色底上只有 4.4:1(隔离评审员指出后
    // 逐元素实算才现形;ui-test 当时的阈值只卡 RGB 范围,4.4 也能过)。
    const gb = blocks.filter((b) => b.prelude === `${sel} .text-brand`);
    assert.equal(gb.length, 1, `index.css: 缺 ${sel} .text-brand 规则`);
    assert.ok(/color:\s*rgb\(var\(--brand-rgb\)/.test(gb[0].body), "玻璃上的 text-brand 必须读 --brand-rgb(玻璃作用域里锁回的亮 brand),不是 brand-dark");
    const gbHover = blocks.filter((b) => b.prelude.replace(/\s+/g, " ") === `${sel} .hover\\:text-brand:hover`);
    assert.equal(gbHover.length, 1, `index.css: 缺 ${sel} .hover\\:text-brand:hover`);
    assert.ok(/color:\s*rgb\(var\(--brand-rgb\)/.test(gbHover[0].body), "玻璃上的 hover:text-brand 同样读 --brand-rgb");
    // 选中标签 = 亮 brand 字压在自己的 20% 色底上;玻璃底色取实测值(浅色 14 21 13)与偏亮一档的天色相位
    const nn = (v) => String(v).trim().split(/\s+/).map(Number);
    const glassBase = nn(glass["--brand-rgb"]);
    for (const base of [[14, 21, 13], [40, 44, 40]]) {
      const c = contrast(glassBase, glassBase.map((v, i) => v * 0.2 + base[i] * 0.8));
      assert.ok(c >= AA, `左栏玻璃上选中标签(亮 brand 字 + 20% 色底,玻璃底 ${base.join(" ")})${c.toFixed(2)}:1,应 ≥4.5`);
    }
    const brandDark = nn(glass["--brand-dark-rgb"]);
    const cBd = contrast(brandDark, brandDark.map((v, i) => v * 0.2 + [14, 21, 13][i] * 0.8));
    assert.ok(cBd < AA, `对照:brand-dark 压在同一色底上应不过线(${cBd.toFixed(2)}:1)——这条断言才有分辨力`);
    // 锁回去之后,深玻璃上(取检测器实测的三种玻璃底色)的文字都要过线
    const num = (s) => s.split(/\s+/).map(Number);
    for (const bgHex of ["12220D", "2C1509", "141A26"]) {
      for (const t of ["brand", "brand-dark", "review", "accent", "gold"]) {
        const c = contrast(num(glass[`--${t}-rgb`]), hex(bgHex));
        assert.ok(c >= AA, `左栏玻璃(${bgHex})上的 ${t} 文字 ${c.toFixed(2)}:1,应 ≥4.5`);
      }
    }
    const rail = code(join(RENDERER, "components/MapRail.tsx"));
    const top = rail.slice(rail.indexOf('data-testid="map-rail-topbar"') - 400, rail.indexOf('data-testid="map-rail-topbar"'));
    assert.ok(/rail-glass/.test(top), "MapRail.tsx: 顶部悬浮条(tab 胶囊 + 标题 / 进度 / 复习药丸,两种主题都是深色玻璃)没有挂 .rail-glass");
    const search = code(join(RENDERER, "components/CourseSearchPanel.tsx"));
    assert.ok(/rail-glass/.test(search.slice(search.indexOf("return ("), search.indexOf("return (") + 900)), "CourseSearchPanel.tsx: 搜索面板根节点(深色玻璃覆盖层)没有挂 .rail-glass");
  });

  test("T19 检测器复测后残留的三处(浅色 T1)+ 冻结枚数(暗色):右栏标签角标 / 标题栏 A-·A+ 的调色板色 / 浅色 review 当文字 / 暗色冻结枚数的透明度", () => {
    // ① 右栏标签上的数量角标:未选中「ink/10 底 + ink-faint」浅色 4.2 / 暗色 3.0;选中「brand/30 底 + brand」4.1 / 3.7
    const nb = code(join(RENDERER, "components/NotebookPanel.tsx"));
    assert.ok(nb.includes('active ? "bg-brand/15 text-brand" : "bg-ink/10 text-ink"'), "NotebookPanel.tsx: 标签数量角标应为 选中「brand/15 底 + brand 字」/ 未选中「ink/10 底 + ink 字」(此前 ink-faint 字与 brand/30 底都不过线)");
    const barL = blend(light["--ink"], hex("FFFFFF"), 0.08), barD = blend(dark["--ink"], dark["--surface-2"], 0.08);
    for (const [name, fg, bg] of [
      ["浅色 选中角标", light["--brand-dark"], blend(light["--brand"], barL, 0.15)],
      ["暗色 选中角标", dark["--brand"], blend(dark["--brand"], barD, 0.15)],
      ["浅色 未选中角标", light["--ink"], blend(light["--ink"], barL, 0.1)],
      ["暗色 未选中角标", dark["--ink"], blend(dark["--ink"], barD, 0.1)],
    ]) assert.ok(contrast(fg, bg) >= AA, `${name} ${contrast(fg, bg).toFixed(2)}:1,应 ≥4.5`);
    // ② 标题栏 A-/A+ 是仅有的几处直接吃 Tailwind neutral 调色板的文字(#737373 在浅色下 4.46)
    const app = code(join(RENDERER, "App.tsx"));
    for (const id of ['data-testid="font-smaller"', 'data-testid="font-larger"']) {
      const at = app.indexOf(id);
      assert.ok(at >= 0, `App.tsx: 缺 ${id}`);
      const tag = enclosingOpenTag(app, at);
      assert.ok(!/text-neutral-\d+/.test(tag), `App.tsx: ${id} 还在用 text-neutral-*(调色板色,不走令牌;浅色下 4.46:1)`);
      assert.ok(/\btext-ink-muted\b/.test(tag), `App.tsx: ${id} 应用 text-ink-muted`);
    }
    // ③ 浅色 review 当文字落在自己的 10% 色底上(标题栏连胜数字):L 0.55 时 4.25
    const c = contrast(light["--review"], blend(light["--review"], light["--surface-1"], 0.1));
    assert.ok(c >= AA, `浅色 review 文字在自己的 10% 色底上 ${c.toFixed(2)}:1,应 ≥4.5(应降到 oklch L 0.50)`);
    // ④ 暗色标题栏「连胜冻结」枚数曾写成 text-review/80:名义 4.56:1,小号粗体数字的抗锯齿把像素对比拉到 4.2
    //    (检测器 2026-12-19 复测)。文字不加透明度。
    const fz = app.indexOf("{streak.freezeCount}");
    assert.ok(fz >= 0, "App.tsx: 缺 {streak.freezeCount}");
    const fzTag = enclosingOpenTag(app, fz);
    assert.ok(!/text-review\/\d+/.test(fzTag) && /\btext-review\b/.test(fzTag), `App.tsx: 冻结枚数应为不透明 text-review(当前 ${/className="([^"]*)"/.exec(fzTag)?.[1] ?? "?"})`);
    const fzC = contrast(dark["--review"], dark["--surface-1"]);
    assert.ok(fzC >= AA + 1, `暗色 review 文字在标题栏底上 ${fzC.toFixed(2)}:1,应 ≥5.5(留出小号数字的像素余量)`);
  });

  test("T19 批次 3a 的真 GUI 断言在场(胶囊落点 / 右栏标题去重 / 浅色主题文字对比度)", () => {
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    for (const m of [
      "ui-polish: toast is centred on the chat pane and lands below both top rows",
      "ui-polish: notebook panel drops the kicker and hides its own title only when the lesson opens with the same heading",
      "ui-polish: light-theme text that failed WCAG AA now clears 4.5:1 (inactive thread tab, composer placeholder, rail tab on dark glass)",
    ]) assert.ok(ui.includes(m), `ui-test.ts: 缺「${m}」`);
  });
}

/* ───────────────────────── T20 ───────────────────────── */
{
  const mod = await import("../src/renderer/lib/diagram-fit.ts").catch(() => null);
  test("T20 fitZoom 纯函数:图比渲染区宽就缩到刚好放得下,否则保持 100%;向下取整到 1%,有下限", () => {
    assert.ok(mod, "缺 src/renderer/lib/diagram-fit.ts");
    const { fitZoom, FIT_MIN } = mod;
    assert.equal(fitZoom(1358, 662), 0.48, "实测基线:图 1358 / 渲染区 662 → 0.48(此前按 100% 显示,横向滚动 1384px)");
    assert.equal(fitZoom(400, 662), 1, "图比渲染区窄:保持 100%,不放大(放大只会糊)");
    assert.equal(fitZoom(662, 662), 1);
    assert.equal(fitZoom(0, 662), 1);
    assert.equal(fitZoom(500, 0), 1);
    assert.equal(fitZoom(NaN, 100), 1);
    assert.equal(fitZoom(100000, 300), FIT_MIN, "极端宽的图压到下限为止");
    for (const [svg, area] of [[1358, 662], [701, 700], [333, 334], [2000, 351], [45, 44.4], [300.01, 300]]) {
      const z = fitZoom(svg, area);
      assert.ok(z <= 1, `${svg}/${area}: 适屏值不得 >1`);
      if (svg / area >= FIT_MIN) assert.ok(z * svg <= area, `${svg}/${area}: ${z}×${svg} = ${z * svg} 仍超出渲染区(亚像素余量没留够)`);
    }
    assert.ok(FIT_MIN > 0 && FIT_MIN < 0.3, "FIT_MIN 应在 (0, 0.3)");
  });
  test("T20 fitGeometry 纯函数:适屏缩放只读「与滚动条无关」的量——按无竖滚动条的宽度算,缩完仍超高(竖滚动条必然占掉一行宽度)就按扣掉滚动条的宽度重算", () => {
    assert.ok(mod, "缺 src/renderer/lib/diagram-fit.ts");
    const { fitZoom, fitGeometry } = mod;
    assert.equal(typeof fitGeometry, "function", "缺 fitGeometry");
    const H = 474.5; // 渲染区内容限高:max-h 500px − 上下内边距 12px×2(界面字号 16px 档)
    const g = (svgWidth, svgHeight, fullWidth, scrollbarWidth, maxScrollHeight = H) => fitGeometry({ svgWidth, svgHeight, fullWidth, scrollbarWidth, maxScrollHeight });
    // 矮图:缩完不超高,没有竖滚动条,按整宽算
    assert.deepEqual(g(1358, 200, 662, 8), { zoom: 0.48, vScroll: false });
    assert.deepEqual(g(400, 200, 662, 8), { zoom: 1, vScroll: false });
    // 高图:缩完仍超高 → 竖滚动条在场,按 662 − 8 算
    assert.deepEqual(g(1358, 1100, 662, 8), { zoom: fitZoom(1358, 654), vScroll: true });
    // 叠加式滚动条(不占宽)与不限高:都按整宽算
    assert.deepEqual(g(1358, 1100, 662, 0), { zoom: 0.48, vScroll: true });
    assert.deepEqual(g(1358, 1100, 662, 8, Infinity), { zoom: 0.48, vScroll: false });
    // 网格:①朴素做法(量 clientWidth → 算缩放 → 内容变高 → 滚动条出没 → clientWidth 变)在一条窄带里来回翻转,确有其事
    //      (4620 组合里 27 组永不收敛);②fitGeometry 的答案放进「滚动条真出没之后」的宽度里从不横向溢出
    //      (决定不读滚动条,所以不会翻转)。
    let oscillates = 0;
    let checked = 0;
    for (let w = 200; w <= 1800; w += 37) {
      for (let h = 40; h <= 1400; h += 13) {
        let cw = 662;
        const tail = [];
        for (let i = 0; i < 12; i++) {
          cw = 662 - (h * fitZoom(w, cw) > H ? 8 : 0);
          if (i >= 6) tail.push(cw);
        }
        if (!tail.every((v) => v === tail[0])) oscillates++;
        const r = g(w, h, 662, 8);
        const realW = 662 - (h * r.zoom > H ? 8 : 0);
        assert.ok(w * r.zoom <= realW + 1e-6, `${w}×${h}: 适屏 ${r.zoom} 之后宽 ${w * r.zoom} 仍超出实际可用的 ${realW}`);
        assert.equal(r.vScroll, h * fitZoom(w, 662) > H, `${w}×${h}: 竖滚动条的判断只许读无滚动条时的几何`);
        checked++;
      }
    }
    assert.ok(checked > 1000 && oscillates > 0, `网格应覆盖上千组合,且其中确有朴素做法来回翻转的组合(实际 ${checked} / ${oscillates})——否则这条测试没有证明力`);
  });
  test("T20 图卡默认适屏:缩放状态 null = 适屏(不再默认 1),重置回适屏,渲染区宽度用 ResizeObserver 跟随", () => {
    const src = code(join(RENDERER, "components/artifacts/MermaidArtifact.tsx"));
    assert.ok(/import\s*\{[^}]*fitGeometry[^}]*\}\s*from\s*"[^"]*lib\/diagram-fit(\.js|\.ts)?"/.test(src), "MermaidArtifact.tsx: 未引入 fitGeometry");
    assert.ok(/useState<number \| null>\(null\)/.test(src), "缩放状态应为 number | null,初值 null(= 适屏)");
    assert.ok(!/const \[zoom, setZoom\] = useState\(1\)/.test(src), "缩放初值不再是 1(宽图按 100% 显示会被裁)");
    assert.ok(/setZoom\(null\)/.test(src), "重置应回到适屏(null)");
    const body = src.split("\n").filter((l) => !/^\s*(import\b|\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.ok(/fitGeometry\(\{\s*svgWidth:\s*svgSize\.width,/.test(body), "组件里要用 svg 自然宽 × 渲染区可用宽算适屏值");
    assert.ok(/new ResizeObserver\(/.test(src), "渲染区宽度要跟 ResizeObserver(拖栏宽 / 切档位后适屏值跟着变)");
    // 渲染区宽度不许量 clientWidth:它随竖滚动条出没变,拿它定缩放会和内容宽高互相反馈(见上一条纯函数测试)
    assert.ok(!/clientWidth/.test(body), "MermaidArtifact.tsx: 出现 clientWidth(随竖滚动条出没变,适屏会逐帧翻转);应量外盒 getBoundingClientRect().width 再扣边框与内边距");
    assert.ok(/getBoundingClientRect\(\)\.width/.test(body), "渲染区宽度应量外盒(与滚动条无关)");
    assert.ok(/observe\(\w+,\s*\{\s*box:\s*"border-box"\s*\}\)/.test(src), "ResizeObserver 应按 border-box 观察(内容盒随滚动条出没变)");
    const sw = code(join(RENDERER, "lib/scrollbar-width.ts"));
    assert.ok(/overflow:scroll/.test(sw) && /offsetWidth\s*-\s*\w+\.clientWidth/.test(sw), "lib/scrollbar-width.ts: 应是探针量法(overflow:scroll 的隐藏探针,offsetWidth − clientWidth)");
    assert.ok(/classicScrollbarWidth\(\)/.test(body), "MermaidArtifact.tsx: 应取经典滚动条宽度 classicScrollbarWidth()");
    // 适屏时图不得超出渲染区:外层撑开尺寸必须按「生效缩放」算
    assert.ok(/width:\s*svgSize \? svgSize\.width \* effZoom : "auto"/.test(src) && /height:\s*svgSize \? svgSize\.height \* effZoom : "auto"/.test(src), "外层撑开尺寸必须按生效缩放 effZoom 算");
    // 重置钮的提示不再是「重置缩放」(默认值已经是适屏):mermaid 卡用专属键,概念图卡仍用共享键
    assert.ok(src.includes('t("artifact.mermaid.fit")'), "重置钮的提示应为「适应宽度」(artifact.mermaid.fit)");
  });
  test("T20 批次 3b 的真 GUI 断言在场(宽图卡首渲无横滚 / 仍可放大 / 重置回适屏)", () => {
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    assert.ok(ui.includes("ui-polish: a diagram wider than its card fits on first render"), "ui-test.ts: 缺宽图卡适屏断言");
  });
}

/* ───────────────────────── T21 ───────────────────────── */
{
  const src = code(join(RENDERER, "App.tsx"));
  const a = src.indexOf("function ReviewDrawer(");
  const b = src.indexOf("function ErrorBanner(", a);
  const drawer = a >= 0 && b > a ? src.slice(a, b) : "";
  test("T21 复习抽屉层级:有到期项时到期区是主行动(品牌 3D、课名不截断、排在最前),交错复习退为中性次级;没有到期项时交错复习才是主行动;每行章节都显示进度条且 0% 不画存根", () => {
    assert.ok(drawer.length > 1000, "App.tsx: 找不到 ReviewDrawer 函数体");
    const idx = drawer.indexOf("data-testid={`review-overdue-");
    assert.ok(idx >= 0, "App.tsx: 找不到到期课快捷按钮");
    const tag = enclosingOpenTag(drawer, idx);
    assert.ok(/\bbtn-3d-brand\b/.test(tag), "到期课快捷按钮应为品牌主按钮 btn-3d-brand(有到期项时抽屉的主行动)");
    assert.ok(!/\btruncate\b/.test(tag) && !/max-w-\[140px\]/.test(tag), "到期课快捷按钮不得截断课名(truncate / max-w-[140px])");
    assert.ok(/\btext-left\b/.test(tag) && /\bmax-w-full\b/.test(tag), "到期课按钮文字左对齐、最宽占满一行(长课名换行而不是省略)");
    assert.ok(/className=\{`\$\{hasOverdue \? "btn-3d-neutral" : "btn-3d-brand"\}/.test(drawer), "交错复习按钮:有到期项时中性次级、没有到期项时品牌主行动");
    // 容器不能叫 review-overdue-*:既有 ui-test 用 [data-testid^="review-overdue-"] 取第一颗到期课按钮
    const block = drawer.indexOf('data-testid="review-due-block"');
    assert.ok(block >= 0 && block < drawer.indexOf('data-testid="review-interleave"'), "到期区必须排在交错复习之前");
    assert.ok(!drawer.includes("startedInSec.length > 0 && ("), "章节进度条不得只在「有已开始的课」时出现(0% 行也要有,右缘才齐)");
    assert.ok(!drawer.includes("Math.max(3, pct)"), "进度条填充不得有 3% 存根(0% 就该是空槽)");
    assert.ok(/width: `\$\{pct\}%`/.test(drawer), "进度条填充宽度应等于掌握度百分比");
    assert.ok(drawer.includes('data-testid="review-section-progress"'), '章节行缺 data-testid="review-section-progress"(GUI 断言的读数点)');
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T21 批次 3b 的真 GUI 断言在场(复习抽屉层级)", () => {
    assert.ok(ui.includes("ui-polish: review drawer puts due lessons first"), "ui-test.ts: 缺复习抽屉层级断言");
  });
}

/* ───────────────────────── T22 ───────────────────────── */
{
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const cr = (f, b) => { const x = lum(f), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // 最坏情形:月亮(截图众数色 ≈ 240)正压在文字下面。底衬 = surface-rail(#08090B)按不透明度叠在月亮上
  const overMoon = (sheet, text) => {
    const base = [8, 9, 11].map((s) => sheet * s + (1 - sheet) * 240);
    return cr(base.map((b) => text * 255 + (1 - text) * b), base);
  };
  test("T22 导入面板底衬:按「月亮正压在文字下面」的最坏情形算,底衬不透明度 × 文字不透明度两道闸都过 4.5,且缺任一道都不过", () => {
    assert.ok(overMoon(0.84, 0.6) >= 4.5, `表单底衬 84% + 60% 白字只有 ${overMoon(0.84, 0.6).toFixed(2)}:1`);
    assert.ok(overMoon(0.78, 0.6) >= 4.5, `课程行底衬 78% + 60% 白字只有 ${overMoon(0.78, 0.6).toFixed(2)}:1`);
    assert.ok(overMoon(0.84, 0.55) >= 4.5, `输入框占位符(84% 底衬 + 55% 白字)只有 ${overMoon(0.84, 0.55).toFixed(2)}:1`);
    assert.ok(overMoon(0, 0.9) < 4.5, "没有底衬时连 90% 白字都不过(改前实测 1.4–2.4:1)——这条证明底衬这道闸不能省");
    assert.ok(overMoon(0.55, 0.6) < 4.5, "顶栏那种 55% 玻璃不够(月亮透上来只剩 2.9:1)——这条证明底衬不透明度不是随手定的");
    assert.ok(overMoon(0.84, 0.4) < 4.5, "84% 底衬配 40% 白字也不过——这条证明文字透明度这道闸不能省");
  });
  test("T22 导入面板底衬:.rail-sheet / .rail-sheet-row 两条底衬规则在场;面板内白字透明度不低于 60%(占位符 55%);表单挂 rail-sheet、课程行与虚线按钮挂 rail-sheet-row;容器挂 rail-glass", () => {
    const blocks = cssBlocks(read(join(RENDERER, "index.css")));
    const sheet = blocks.filter((x) => x.prelude === ".rail-sheet");
    const row = blocks.filter((x) => x.prelude === ".rail-sheet-row");
    assert.equal(sheet.length, 1, "index.css: 缺 .rail-sheet 规则(或重复)");
    assert.equal(row.length, 1, "index.css: 缺 .rail-sheet-row 规则(或重复)");
    assert.ok(/background:\s*rgb\(var\(--surface-rail-rgb\) \/ 0\.84\)/.test(sheet[0].body), ".rail-sheet 的底衬应为 rgb(var(--surface-rail-rgb) / 0.84)");
    assert.ok(/background:\s*rgb\(var\(--surface-rail-rgb\) \/ 0\.78\)/.test(row[0].body), ".rail-sheet-row 的底衬应为 rgb(var(--surface-rail-rgb) / 0.78)");
    assert.ok(/backdrop-filter:\s*blur\(/.test(sheet[0].body) && /backdrop-filter:\s*blur\(/.test(row[0].body), "两条底衬都要 backdrop-filter blur(把月亮、云的边缘糊开)");
    // 函数体范围按原文定位:stripComments 会把 accept="audio/*" 里的 /* 当成块注释开头,吞掉后面直到下一个 */ 的所有行
    const raw = read(join(RENDERER, "components/MapRail.tsx"));
    const a = raw.indexOf("function ImportPanel(");
    assert.ok(a >= 0, "MapRail.tsx: 找不到 ImportPanel");
    const end = raw.indexOf("function MapSkyCanvas(", a);
    assert.ok(end > a, "MapRail.tsx: 找不到 ImportPanel 之后的 MapSkyCanvas(函数边界变了?)");
    const mr = stripComments(raw);
    const body = stripComments(raw.slice(a, end));
    const ph = [...body.matchAll(/placeholder:text-white\/(\d+)/g)].map((m) => Number(m[1]));
    const rest = body.replace(/placeholder:text-white\/\d+/g, "");
    const alphas = [...rest.matchAll(/text-white\/(\d+)/g)].map((m) => Number(m[1]));
    assert.ok(alphas.length >= 8, `MapRail.tsx: ImportPanel 里应有一批 text-white/NN(实际 ${alphas.length})`);
    assert.ok(Math.min(...alphas) >= 60, `导入面板的白字透明度不得低于 60%(最低 ${Math.min(...alphas)};${overMoon(0.84, Math.min(...alphas) / 100).toFixed(2)}:1)`);
    assert.ok(ph.length >= 1 && Math.min(...ph) >= 55, `导入面板输入框占位符透明度不得低于 55%(实际 ${ph.join(",") || "无"})`);
    assert.ok(/className="[^"]*\brail-sheet\b/.test(body), "导入表单的外层应挂 .rail-sheet");
    assert.ok((body.match(/\brail-sheet-row\b/g) ?? []).length >= 2, "课程行容器(选中 / 未选中共用)与虚线导入按钮都应挂 .rail-sheet-row");
    assert.ok(/data-testid="course-row" className=\{`[^`]*\brail-sheet-row\b/.test(body), "课程行容器的 className 里要有 rail-sheet-row(两种选中状态共用同一个底衬)");
    assert.ok(/border-dashed[^`]*\brail-sheet-row\b|\brail-sheet-row\b[^`]*border-dashed/.test(body), "虚线导入按钮要挂 rail-sheet-row");
    const container = mr.slice(0, a).match(/<div[^>]*data-testid="import-panel"[^>]*>/);
    assert.ok(container && /\brail-glass\b/.test(container[0]), '导入面板容器应有 data-testid="import-panel" 并挂 rail-glass(浅色模式下 text-brand 锁回亮色;改前选中课程的标题实测 1.4:1)');
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T22 批次 3b 的真 GUI 断言在场(导入面板每段文字都坐在 ≥78% 暗底衬上)", () => {
    assert.ok(ui.includes("ui-polish: every text in the import panel sits on a dark backing"), "ui-test.ts: 缺导入面板底衬断言");
  });

  // 左栏顶栏「复习」药丸(有待复习时):橙色文字压在橙色染色底上,底下只有 55% 的玻璃——月亮光晕飘到药丸
  // 背后时实测 3.49:1(无头浏览器 14 秒 35 次采样 12 次不过线;天空相位凑巧时单次读数是 5.3,所以首版没发现)。
  // 合成次序:玻璃先把天空压暗 → 药丸垫深色底 → 橙色染色 → 橙色文字。
  const REVIEW = [250, 110, 29], RAIL = [8, 9, 11];
  const mix = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
  const moonBehindGlass = mix([240, 240, 240], RAIL, 0.55); // 月亮圆面正压在玻璃后面
  const pillOver = (base, sheet, tint) => mix(mix(base, RAIL, sheet), REVIEW, tint);
  test("T22 左栏顶栏复习药丸:垫 88% 深色底 + 18% 橙色染色,光晕 / 月亮圆面正压背后都 ≥4.5(悬停 22% 染色也过);不垫底、或只垫 78% 都不过", () => {
    const halo = [37, 38, 41]; // 实测最差一帧的玻璃后合成底(由截图众数色 87,60,47 剥掉 20% 染色反推)
    assert.ok(cr(pillOver(halo, 0.88, 0.18), REVIEW) >= 4.5, `光晕正压背后只有 ${cr(pillOver(halo, 0.88, 0.18), REVIEW).toFixed(2)}:1`);
    assert.ok(cr(pillOver(moonBehindGlass, 0.88, 0.18), REVIEW) >= 4.5, `月亮圆面正压背后只有 ${cr(pillOver(moonBehindGlass, 0.88, 0.18), REVIEW).toFixed(2)}:1`);
    assert.ok(cr(pillOver(moonBehindGlass, 0.88, 0.22), REVIEW) >= 4.5, `悬停态(染色 22%)月亮圆面正压背后只有 ${cr(pillOver(moonBehindGlass, 0.88, 0.22), REVIEW).toFixed(2)}:1`);
    // 改前:没有深色底,20% 染色直接压在 55% 玻璃上——对账实测最差一帧的 3.49
    assert.ok(Math.abs(cr([87, 60, 47], REVIEW) - 3.49) < 0.02, `对账失败:实测最差一帧的底色(87,60,47)对橙色文字应约等于 3.49,实算 ${cr([87, 60, 47], REVIEW).toFixed(2)}`);
    assert.ok(cr(mix(halo, REVIEW, 0.2), REVIEW) < 4.5, "没有深色底(20% 染色直接压在玻璃上)在光晕正压背后不过线——这条证明深色底不能省");
    // 数值不是随手定的:78% 底衬配 20% 染色,月亮圆面正压背后不过线
    assert.ok(cr(pillOver(moonBehindGlass, 0.78, 0.2), REVIEW) < 4.5, "78% 深色底 + 20% 染色在月亮圆面正压背后不过线——这条证明 88% / 18% 不是随手定的");
    // 白字药丸(搜索 / 没有到期时的复习):60% 白字压在 55% 玻璃上,云飘到背后(截图众数色 ≈ 162)时不过线;
    // 垫 88% 深色底 + 5% 白染色后,云 / 月亮圆面正压背后都过(悬停 10% 也过)
    const WHITE = [255, 255, 255];
    const cloudBehindGlass = mix([162, 162, 162], RAIL, 0.55);
    const whitePill = (base, tint) => mix(mix(base, RAIL, 0.88), WHITE, tint);
    const textOn = (bg, a) => mix(bg, WHITE, a);
    assert.ok(cr(textOn(mix(cloudBehindGlass, WHITE, 0.05), 0.6), mix(cloudBehindGlass, WHITE, 0.05)) < 4.5, "60% 白字直接压在 55% 玻璃上,云飘到背后不过线——这条证明深色底不能省");
    assert.ok(cr(textOn(whitePill(cloudBehindGlass, 0.05), 0.6), whitePill(cloudBehindGlass, 0.05)) >= 4.5, `白字药丸:云正压背后只有 ${cr(textOn(whitePill(cloudBehindGlass, 0.05), 0.6), whitePill(cloudBehindGlass, 0.05)).toFixed(2)}:1`);
    assert.ok(cr(textOn(whitePill(moonBehindGlass, 0.05), 0.6), whitePill(moonBehindGlass, 0.05)) >= 4.5, `白字药丸:月亮圆面正压背后只有 ${cr(textOn(whitePill(moonBehindGlass, 0.05), 0.6), whitePill(moonBehindGlass, 0.05)).toFixed(2)}:1`);
    assert.ok(cr(textOn(whitePill(moonBehindGlass, 0.1), 0.6), whitePill(moonBehindGlass, 0.1)) >= 4.5, `白字药丸悬停态(10% 染色):月亮圆面正压背后只有 ${cr(textOn(whitePill(moonBehindGlass, 0.1), 0.6), whitePill(moonBehindGlass, 0.1)).toFixed(2)}:1`);
  });
  test("T22 左栏顶栏两个药丸:深色底规则在场(.rail-pill 白 5% / .rail-pill-review 橙 18%,都叠 88% 深色底),地图的搜索钮与复习钮都挂上、不再用只染不垫底的 bg-white/5、bg-review/20", () => {
    const blocks = cssBlocks(read(join(RENDERER, "index.css")));
    const rule = blocks.filter((x) => x.prelude === ".rail-pill-review");
    const hover = blocks.filter((x) => x.prelude === ".rail-pill-review:hover");
    assert.equal(rule.length, 1, "index.css: 缺 .rail-pill-review 规则(或重复)");
    assert.equal(hover.length, 1, "index.css: 缺 .rail-pill-review:hover 规则(或重复)");
    assert.ok(/rgb\(var\(--review-rgb\) \/ 0\.18\)/.test(rule[0].body), ".rail-pill-review 的染色层应是 rgb(var(--review-rgb) / 0.18)");
    assert.ok(/rgb\(var\(--surface-rail-rgb\) \/ 0\.88\)/.test(rule[0].body), ".rail-pill-review 的深色底应是 rgb(var(--surface-rail-rgb) / 0.88)");
    assert.ok(/rgb\(var\(--review-rgb\) \/ 0\.22\)/.test(hover[0].body), ".rail-pill-review:hover 的染色层应是 22%");
    assert.ok(/rgb\(var\(--surface-rail-rgb\) \/ 0\.88\)/.test(hover[0].body), ".rail-pill-review:hover 也要带 88% 深色底");
    const raw = read(join(RENDERER, "components/MapRail.tsx"));
    // 标签属性里有三元表达式(props.dueCount > 0 ? …),不能用 [^>]* 截到第一个 > 为止——截到它的 testid 为止
    const btn = raw.match(/<button onClick=\{props\.onOpenReview\}[\s\S]*?data-testid="map-review-badge"/);
    assert.ok(btn, "MapRail.tsx: 找不到地图的复习钮(onOpenReview)");
    assert.ok(/rail-pill-review ring-1 ring-review\/30/.test(btn[0]), "复习钮有待复习时应挂 rail-pill-review");
    assert.ok(!/bg-review\/20/.test(btn[0]), "复习钮不得再用 bg-review/20(染色直接压在 55% 玻璃上,光晕飘到背后只有 3.49:1)");
    assert.ok(/"rail-pill ring-1 ring-white\/10"/.test(btn[0]), "复习钮没有到期项时应挂 rail-pill");
    assert.ok(!/bg-white\/5/.test(btn[0]), "复习钮不得再用 bg-white/5(60% 白字压在 55% 玻璃上,云飘到背后不过线)");
    // 白字药丸(.rail-pill):5% 白染色叠 88% 深色底,悬停 10%
    const pillRule = blocks.filter((x) => x.prelude === ".rail-pill");
    const pillHover = blocks.filter((x) => x.prelude === ".rail-pill:hover");
    assert.equal(pillRule.length, 1, "index.css: 缺 .rail-pill 规则(或重复)");
    assert.equal(pillHover.length, 1, "index.css: 缺 .rail-pill:hover 规则(或重复)");
    assert.ok(/rgb\(255 255 255 \/ 0\.05\)/.test(pillRule[0].body) && /rgb\(var\(--surface-rail-rgb\) \/ 0\.88\)/.test(pillRule[0].body), ".rail-pill 应是 5% 白染色叠在 88% 深色底上");
    assert.ok(/rgb\(255 255 255 \/ 0\.1\)/.test(pillHover[0].body) && /rgb\(var\(--surface-rail-rgb\) \/ 0\.88\)/.test(pillHover[0].body), ".rail-pill:hover 应是 10% 白染色叠在 88% 深色底上");
    // 这个钮的 testid 写在 className 前面,要截到标签结束(类名串以 transition-colors"> 收尾)
    const search = raw.match(/<button onClick=\{\(\) => setSearchOpen\(true\)\}[\s\S]*?transition-colors">/);
    assert.ok(search, "MapRail.tsx: 找不到地图的搜索钮");
    assert.ok(/rail-pill ring-1 ring-white\/10/.test(search[0]), "搜索钮应挂 rail-pill");
    assert.ok(!/bg-white\/5/.test(search[0]), "搜索钮不得再用 bg-white/5(60% 白字压在 55% 玻璃上,云飘到背后不过线)");
  });
}

/* ───────────────────────── T23 ───────────────────────── */
{
  const src = code(join(RENDERER, "components/ExamView.tsx"));
  const a = src.indexOf('data-testid="exam-result"');
  const body = a >= 0 ? src.slice(a, src.indexOf("return null;", a)) : "";
  test("T23 考试结算页对齐轴:标题区(星数 / 总分 / 正确率)与列表同一条左缘,底部按钮行右对齐(与答题页「下一题」同轴)", () => {
    assert.ok(body.length > 500, "ExamView.tsx: 找不到结算页");
    assert.ok(!/flex flex-col items-center/.test(body), "结算页标题区不得居中(和下面的左对齐列表是两条轴)");
    assert.ok(!/\bjustify-center\b/.test(body), "结算页不得有居中的行(底部按钮行应右对齐,与答题页的「下一题」同轴)");
    assert.ok(/className="[^"]*\bjustify-end\b[^"]*"[^>]*>\s*<button[^>]*data-testid="exam-retry-btn"/.test(body), "结算页底部按钮行应 justify-end");
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T23 批次 3b 的真 GUI 断言在场(考试结算页对齐轴)", () => {
    assert.ok(ui.includes("ui-polish: exam result page keeps one alignment axis"), "ui-test.ts: 缺结算页对齐轴断言");
  });
}

/* ───────────────────────── T24 批次 4:Overlay 原语 + 设置抽屉三个内联弹窗 ───────────────────────── */
{
  const ovPath = join(RENDERER, "components/Overlay.tsx");
  test("T24 Overlay 原语在场:遮罩 + Esc 走 useEscapeKey + useFocusTrap + role=dialog/aria-modal/aria-label + data-noswipe", () => {
    assert.ok(existsSync(ovPath), "components/Overlay.tsx 不存在");
    const src = code(ovPath);
    assert.ok(src.includes("useFocusTrap("), "Overlay 必须用 useFocusTrap 把焦点困在面板里(卸载还原焦点)");
    assert.ok(src.includes("useEscapeKey("), "Overlay 的 Esc 必须走 useEscapeKey(捕获阶段、只关最上层)");
    // 面板作为唯一子元素传进来,Overlay 用 cloneElement 往它身上注入这几项——所以断言的是注入对象里的写法。
    // (不能改成「面板的 className / data-testid 写成 Overlay 的属性」:verify-shimeji T16 用字面量锁着
    //  Shimeji 包列表面板上的 max-h-[85dvh] 与 data-testid,面板 JSX 必须原样留在 SettingsView。)
    assert.ok(src.includes("cloneElement("), "Overlay 必须把 dialog 属性注入到传入的面板上(cloneElement)");
    assert.ok(/role: "dialog"/.test(src), "Overlay 面板必须 role=dialog");
    assert.ok(/"aria-modal": "true"/.test(src), "Overlay 面板必须 aria-modal=true");
    assert.ok(/"aria-label": label/.test(src), "Overlay 面板必须带 aria-label");
    assert.ok(/tabIndex: -1/.test(src), "面板必须 tabIndex=-1(空列表没有任何可聚焦元素时,焦点落在面板自身)");
    assert.ok(/data-noswipe=""/.test(src), "Overlay 遮罩必须 data-noswipe(单栏档滑屏切换豁免)");
    // 遮罩点击关闭、面板内部点击不关:注入给面板的 onClick 必须 stopPropagation
    assert.ok(/onClick: \(e(?::[^)]*)?\) => e\.stopPropagation\(\)/.test(src), "Overlay 面板必须拦下点击,不能点面板内部也关");
  });
  const sv = code(join(RENDERER, "components/SettingsView.tsx"));
  test("T24 设置抽屉的三个内联弹窗(自制包选择 / Shimeji 包选择 / 新建伴学)全部迁到 Overlay,手写遮罩清零", () => {
    assert.ok(!sv.includes("fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"), "SettingsView.tsx 仍有手写弹层遮罩(三个内联弹窗应全部走 Overlay)");
    assert.equal(sv.split("<Overlay").length - 1, 3, "SettingsView.tsx 应恰好 3 处 <Overlay");
    for (const closer of ["setCustomPickOpen(false)", "setShimejiPickOpen(false)", "setCreateOpen(false)"]) {
      const i = sv.indexOf(`<Overlay`);
      assert.ok(i >= 0, "SettingsView.tsx 没有 <Overlay");
      assert.ok(sv.includes(`onClose={() => ${closer}}`), `缺 Overlay 的 onClose={() => ${closer}}`);
    }
    // 既有 testid 不得改名(别的断言与 ui-test 都靠它们找元素);面板 JSX 原样留在调用处
    for (const panel of ['data-testid="custom-pack-list"', 'data-testid="shimeji-pack-list"']) {
      assert.ok(sv.includes(panel), `SettingsView.tsx: 缺 ${panel}(既有 testid 不得改名)`);
    }
    // role=dialog 不再手写在遮罩上(此前三个弹窗的遮罩挂着 role/aria-modal 却没有焦点陷阱)
    const stray = sv.match(/role="dialog"\s+aria-modal="true"\s+aria-label=\{t\("companion\.(pick|create)\./g) ?? [];
    assert.equal(stray.length, 0, "SettingsView.tsx 的三个内联弹窗不得再手写 role=dialog 遮罩");
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T24 批次 4 的真 GUI 断言在场(设置抽屉内联弹窗:焦点困在弹窗内 / Esc 只关弹窗不关抽屉)", () => {
    assert.ok(ui.includes("ui-polish: settings' inline modals trap focus and close on Escape"), "ui-test.ts: 缺内联弹窗焦点陷阱断言");
  });
  // 施工中摸出来的同病:抽屉自己也只靠 App 的全局 Esc(写的是「有进行中的会话才响应」)——没有会话时
  // (刚开屏没选课 / 选了没有会话的课时)按 Esc 抽屉关不掉。弹窗迁到 Overlay 后,同一次 Esc 不能再连带关抽屉,
  // 抽屉必须自己接 Esc:弹窗 → 抽屉逐层关。
  const app = read(join(ROOT, "src/renderer/App.tsx"));
  test("T24 设置抽屉自己也响应 Esc(此前只靠 App 的全局 Esc:没有会话时抽屉关不掉)", () => {
    const i = app.indexOf("function SettingsDrawer(");
    const body = i >= 0 ? app.slice(i, app.indexOf("\n}", i)) : "";
    assert.ok(body.length > 0, "App.tsx: 找不到 SettingsDrawer");
    assert.ok(/useEscapeKey\(/.test(body), "SettingsDrawer 必须用 useEscapeKey(没有会话时 Esc 也要能关抽屉)");
    assert.ok(/import \{[^}]*\buseEscapeKey\b[^}]*\} from "\.\/lib\/useEscapeKey\.js";/.test(app), "App.tsx 应从 lib/useEscapeKey.js 引入 useEscapeKey");
    assert.ok(ui.includes("ui-polish: settings drawer closes on Escape even when no thread is active"), "ui-test.ts: 缺抽屉 Esc 断言");
  });
}

/* ───────────────────────── T25 批次 4:Esc 只关最上层 + 灯箱 + 命令面板 ───────────────────────── */
{
  const hookPath = join(RENDERER, "lib/useEscapeKey.ts");
  test("T25 useEscapeKey:捕获阶段挂 window + stopPropagation + 最上层才响应 + 焦点在别的弹层里时不抢", () => {
    assert.ok(existsSync(hookPath), "lib/useEscapeKey.ts 不存在");
    const src = code(hookPath);
    // App 的全局 Esc 也挂在 window 上,按注册序先跑——只有捕获阶段能拦在它前面
    assert.ok(/addEventListener\("keydown", \w+, true\)/.test(src), "useEscapeKey 必须在捕获阶段监听");
    assert.ok(src.includes("stopPropagation()"), "useEscapeKey 必须 stopPropagation(一次 Esc 只关最上层,不连带关掉设置抽屉)");
    assert.ok(/const stack/.test(src) && /stack\[stack\.length - 1\]/.test(src), "useEscapeKey 必须有「最上层才响应」的栈");
    assert.ok(src.includes("confirm-card"), "焦点落在别的弹层(ConfirmCard)里时不得抢 Esc");
  });
  const av = code(join(RENDERER, "components/AttachmentView.tsx"));
  test("T25 附件灯箱补齐 aria-modal + 焦点陷阱;Esc 走 useEscapeKey;关闭钮标签走 i18n", () => {
    const a = av.indexOf("function Lightbox("), b = av.indexOf("export function UserAttachments");
    const body = a >= 0 && b > a ? av.slice(a, b) : "";
    assert.ok(body.length > 200, "AttachmentView.tsx: 找不到 Lightbox");
    assert.ok(/aria-modal="true"/.test(body), "灯箱必须 aria-modal=true");
    assert.ok(body.includes("useFocusTrap("), "灯箱必须 useFocusTrap(焦点困住、关闭还原到缩略图)");
    assert.ok(body.includes("useEscapeKey("), "灯箱的 Esc 必须走 useEscapeKey");
    assert.ok(!/aria-label="close"/.test(body), "灯箱关闭钮的 aria-label 不得写死英文");
  });
  const cp = code(join(RENDERER, "components/CommandPalette.tsx"));
  test("T25 命令面板自己响应 Esc(没有会话时 App 的全局 Esc 不工作,此前面板关不掉)", () => {
    assert.ok(cp.includes("useEscapeKey("), "CommandPalette 必须用 useEscapeKey");
  });
  const cm = code(join(RENDERER, "components/ContextMeter.tsx"));
  // 这一条从现码起就是绿的(弹层已声明 role=dialog + 标签),是回归守卫,不属于「先证红」那一类。
  test("T25 上下文用量弹层:触发钮声明 aria-haspopup=dialog,面板就必须是 role=dialog 且带标签(非模态,不困焦点)", () => {
    assert.ok(cm.includes('aria-haspopup="dialog"'), "ContextMeter 触发钮应声明 aria-haspopup=dialog");
    const i = cm.indexOf('data-testid="composer-context-panel"');
    const panel = i >= 0 ? cm.slice(Math.max(0, i - 600), i + 400) : "";
    assert.ok(panel.length > 0, "ContextMeter.tsx: 找不到弹层面板");
    assert.ok(/role="dialog"/.test(panel), "上下文用量弹层面板必须 role=dialog");
    assert.ok(/aria-label=/.test(panel), "上下文用量弹层面板必须带 aria-label");
    assert.ok(!/aria-modal/.test(panel) && !cm.includes("useFocusTrap("), "上下文用量弹层是非模态弹层,不得 aria-modal / 困焦点");
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T25 批次 4 的真 GUI 断言在场(命令面板在无会话时也能 Esc 关掉)", () => {
    assert.ok(ui.includes("ui-polish: command palette closes on Escape even when no thread is active"), "ui-test.ts: 缺命令面板 Esc 断言");
  });
}

/* ───────────────────────── T26 批次 4:骨架屏与状态(黑板 / 模型管理 / 画像) ───────────────────────── */
{
  const skPath = join(RENDERER, "components/Skeleton.tsx");
  test("T26 最小 Skeleton 在场(aria-hidden + animate-pulse;减少动效由全局守卫压成静态)", () => {
    assert.ok(existsSync(skPath), "components/Skeleton.tsx 不存在");
    const src = code(skPath);
    assert.ok(/aria-hidden="true"/.test(src), "Skeleton 必须 aria-hidden(装饰性占位不进读屏)");
    assert.ok(src.includes("animate-pulse"), "Skeleton 必须 animate-pulse");
  });
  const nb = code(join(RENDERER, "components/NotebookPanel.tsx"));
  test("T26 黑板画布 / 笔记区产物的 Suspense 不再 fallback={null}(懒加载 chunk 期间是骨架,不是空白)", () => {
    assert.ok(!nb.includes("<Suspense fallback={null}>"), "NotebookPanel.tsx 仍有 Suspense fallback={null}");
    assert.ok(/<Suspense fallback=\{<Skeleton/.test(nb), "NotebookPanel.tsx 的 Suspense 应以 Skeleton 兜底");
    assert.ok(nb.includes('data-testid="board-skeleton"') || nb.includes('testId="board-skeleton"'), "NotebookPanel.tsx: 黑板骨架应带 data-testid=board-skeleton");
  });
  const mm = code(join(RENDERER, "components/ModelManagerModal.tsx"));
  test("T26 模型管理:加载中有骨架、加载失败有可见错误 + 重试、列表筛空有提示(不再静默空白)", () => {
    const loading = mm.slice(mm.indexOf("if (!loaded) {"), mm.indexOf("if (!loaded) {") + 900);
    assert.ok(loading.length > 100 && /<Skeleton/.test(loading), "加载态应以 Skeleton 占位(此前是一个空白壳)");
    assert.ok(/const \[loadError, setLoadError\]/.test(mm), "ModelManagerModal 没有加载失败状态(此前 catch 后静默当成功)");
    assert.ok(/model\.manager\.load_failed/.test(mm) && /model\.manager\.retry/.test(mm), "缺「加载失败」文案或「重试」按钮");
    assert.ok(/model\.manager\.empty/.test(mm), "缺列表筛空提示(此前什么都不渲染)");
    // 失败不得再被吞:catch 里必须记错
    assert.ok(!/catch \{\s*setLoaded\(true\);\s*\}/.test(mm), "加载失败的 catch 仍被吞成「已加载」");
  });
  const i18n = read(join(RENDERER, "lib/i18n.ts"));
  test("T26 模型管理的新文案中英双语都在场", () => {
    for (const k of ["model.manager.load_failed", "model.manager.retry", "model.manager.empty"]) {
      assert.equal(i18n.split(`"${k}":`).length - 1, 2, `i18n.ts: 键 ${k} 应中英各一条`);
    }
  });
  const pm = code(join(RENDERER, "components/PersonalProfileModal.tsx"));
  // 更正:这条断言初版把占位数写成 2(只数了「我声明的 / AI 建议的」);实现时发现第三区「AI 记住的」在开关状态
  // 读回来之前也是同一个裸「…」,一共三处,一并换成骨架。
  test("T26 个人资料三个区(我声明的 / AI 建议的 / AI 记住的)加载中是骨架,不再是一个裸「…」", () => {
    assert.ok(!/>\s*…\s*<\/(div|span|p)>/.test(pm), "PersonalProfileModal 仍有裸省略号占位");
    assert.equal(pm.split("<Skeleton").length - 1, 3, "PersonalProfileModal 的三个加载占位都应是 Skeleton");
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T26 批次 4 的真 GUI 断言在场(画像「我声明的」是表单,不是裸省略号)", () => {
    assert.ok(ui.includes("ui-polish: profile modal's declared section shows a form, never a bare ellipsis"), "ui-test.ts: 缺画像声明区断言");
  });
}

/* ───────────────────────── T27 批次 4:笔记标签页方向键 ───────────────────────── */
{
  const nb = code(join(RENDERER, "components/NotebookPanel.tsx"));
  test("T27 笔记标签页支持方向键(tablist onKeyDown:←/→/Home/End 移动并自动激活,漫游 tabindex)", () => {
    const a = nb.indexOf("const onTablistKeyDown");
    const body = a >= 0 ? nb.slice(a, a + 900) : "";
    assert.ok(body.length > 100, "NotebookPanel.tsx: 找不到 onTablistKeyDown");
    for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
      assert.ok(body.includes(`"${key}"`), `onTablistKeyDown 缺 ${key} 分支`);
    }
    assert.ok(/onKeyDown=\{onTablistKeyDown\}/.test(nb), "role=tablist 必须接 onKeyDown={onTablistKeyDown}");
    assert.ok(/tabIndex=\{active \? 0 : -1\}/.test(nb), "TabBtn 必须漫游 tabindex(当前标签 0,其余 -1)");
    assert.ok(nb.includes("e.preventDefault()"), "方向键必须 preventDefault(否则页面跟着滚)");
  });
  const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
  test("T27 批次 4 的真 GUI 断言在场(笔记标签方向键,真实按键)", () => {
    assert.ok(ui.includes("ui-polish: notebook tabs move and activate with arrow keys"), "ui-test.ts: 缺笔记标签方向键断言");
  });
}

/* ────────── T28 批次 4 追加:叠在抽屉上的另外三个弹层 + 模型管理的焦点陷阱 ────────── */
// 批次 4 主体做完后实测出来的(不是推的):设置抽屉自己接了 useEscapeKey(捕获阶段 + stopPropagation)
// 之后,凡是叠在抽屉上、没走这个钩子的弹层都收不到 Esc——模型管理(自带一个冒泡阶段的监听)变成
// 「抽屉关了、弹窗留着」;Shimeji 导入弹窗 / 自制伴学向导(本来就没有 Esc 处理)连抽屉一起没。
// 另:模型管理的焦点陷阱从来没生效过——挂载时渲染的是没有可聚焦元素的加载壳,面板自己也不可聚焦,
// 焦点从没进过弹窗,Tab 会跑到背后的抽屉里。
{
  const hookPath = join(RENDERER, "lib/useEscapeKey.ts");
  test("T28 useEscapeKey 认「自己还在最前面」:被没进栈的弹层整个盖住时让位;每个调用点都传入自己那一层的元素", () => {
    const src = code(hookPath);
    assert.ok(/elementFromPoint\(/.test(src), "useEscapeKey 必须按「实际画在最前面的元素」判断自己是否被盖住(不能看焦点:有的弹窗不把焦点移进来)");
    assert.ok(/rootRef\?\.current/.test(src), "useEscapeKey 必须接收调用方那一层的元素(rootRef)");
    // 光有辅助函数不算:按键处理里必须真的调用它(变异闭环里「只删调用、留定义」曾经漏过)
    assert.ok(src.includes("coveredByOtherLayer(root)"), "useEscapeKey 的按键处理必须真的调用 coveredByOtherLayer(root),不能只定义不调");
    // 所有调用点都必须是 useEscapeKey(回调, true, 某个 ref):不传根元素的那一层没法判断自己有没有被盖住
    const bad = [];
    for (const f of files) {
      const c = code(f);
      for (const m of c.matchAll(/(?<!function )useEscapeKey\(([^()]*)\)/g)) {
        if (!/^\s*[\w.]+,\s*true,\s*\w+\s*$/.test(m[1])) bad.push(`${rel(f)}: useEscapeKey(${m[1].trim()})`);
      }
    }
    assert.deepEqual(bad, [], "useEscapeKey 的调用点必须都写成 useEscapeKey(回调, true, 根元素 ref)");
    const n = files.reduce((acc, f) => acc + [...code(f).matchAll(/(?<!function )useEscapeKey\(/g)].length, 0);
    assert.ok(n >= 7, `接入 useEscapeKey 的弹层应有 7 处(抽屉 / 命令面板 / 灯箱 / Overlay / 模型管理 / Shimeji 导入 / 向导),实际 ${n}`);
  });
  test("T28 叠在设置抽屉上的另外三个弹层(模型管理 / Shimeji 导入 / 自制伴学向导)各自接 Esc,模型管理原来的手写监听拆掉", () => {
    // 模型管理的回调 2026-12-23 起是 handleEscape(窄屏逐级退:子页先回列表,根页才 onClose)——仍是 Esc 栈上的
    // 同一层,「叠在抽屉上时先关弹窗」的语义不变;逐级语义由 verify-mobile-usability T8 守。
    for (const [file, label, handler] of [
      ["components/ModelManagerModal.tsx", "模型管理", "handleEscape"],
      ["components/ShimejiImportDialog.tsx", "Shimeji 导入弹窗", "onClose"],
      ["components/companion/CompanionBotWizard.tsx", "自制伴学向导", "onClose"],
    ]) {
      const src = code(join(RENDERER, file));
      assert.ok(new RegExp(`useEscapeKey\\(${handler},\\s*true,\\s*panelRef\\)`).test(src), `${label}(${file})必须 useEscapeKey(${handler}, true, panelRef)——否则叠在抽屉上时 Esc 归抽屉`);
    }
    const mm = code(join(RENDERER, "components/ModelManagerModal.tsx"));
    // 两处都响应 = 一次 Esc 关两层;模型管理只留 useEscapeKey 这一处
    assert.ok(!/window\.addEventListener\("keydown"/.test(mm), "模型管理原来自带的 window 冒泡监听必须拆掉");
  });
  test("T28 模型管理的焦点陷阱真的生效:三个面板都可聚焦,焦点落在面板自身时 Tab / Shift+Tab 也在面板内回绕", () => {
    const mm = code(join(RENDERER, "components/ModelManagerModal.tsx"));
    const panels = mm.match(/<div\s+ref=\{panelRef\}\s+role="dialog"[\s\S]*?>/g) ?? [];
    assert.equal(panels.length, 3, "模型管理应有三个带 panelRef 的 role=dialog 面板(加载 / 失败 / 正常)");
    for (const p of panels) {
      assert.ok(/tabIndex=\{-1\}/.test(p), "模型管理的每个面板都要 tabIndex={-1}(加载壳里没有可聚焦元素时,焦点落在面板自身)");
    }
    const trap = code(join(RENDERER, "lib/useFocusTrap.ts"));
    assert.equal(trap.split("document.activeElement === container").length - 1, 2, "useFocusTrap: 焦点在容器自身时,Tab 与 Shift+Tab 两个分支都要按「到边界」处理");
  });
  test("T28 批次 4 追加的真 GUI 断言在场(叠在抽屉上的三个弹层各关各的 / 让位给盖在上面的弹层 / 模型管理加载骨架与焦点)", () => {
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    for (const name of [
      "ui-polish: model manager shows a skeleton while loading and keeps focus inside",
      "ui-polish: Escape in the model manager closes only the model manager",
      "ui-polish: Escape closes the Shimeji import dialog on its own",
      "ui-polish: Escape closes the companion wizard on its own",
      "ui-polish: an overlay with its own Escape handler on top of the drawer gets the key first",
    ]) {
      assert.ok(ui.includes(name), `ui-test.ts: 缺断言「${name}」`);
    }
  });
}

/* ────────── T29 批次 5:浏览器表面 / 启动字号 / z 层级令牌 / 死代码 / toast 让开左栏顶栏 ────────── */
{
  const css = read(join(RENDERER, "index.css"));
  // 「规则在场」类断言一律扫去注释后的源码:被注释掉却留在文件里的规则不算在场
  // (2026-12-20 变异闭环补:裸 includes / 原文匹配会被「注释掉」和「改名后仍含子串」两种退回骗过)。
  const cssCode = stripComments(css);
  test("T29 滚动条 / 选区 / 光标走令牌:标准滚动条属性只给不认 ::-webkit-scrollbar 的内核(Chromium 上保住 8px 自定义样式),两套一个令牌真源;::selection 与 caret-color 用品牌令牌", () => {
    // 标准滚动条属性必须只存在于「不认 ::-webkit-scrollbar 的内核」分支里(2026-12-20 实测后改的设计):
    // Chromium 121+ 只要 scrollbar-width / scrollbar-color 之一非 auto(scrollbar-color 还会继承到每个滚动容器),
    // 就整段忽略该元素的 ::-webkit-scrollbar 自定义样式。第一版把两条写在 html {} 上——令牌断言全绿、门禁全绿,
    // 但真渲染出来一量:内层滚动条从 8px 圆角变回 15px 系统默认,悬停变色也丢了。
    const guard = cssCode.match(/@supports\s+not\s+selector\(::-webkit-scrollbar\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(guard, "index.css 缺「不认 ::-webkit-scrollbar 的内核」分支(@supports not selector(::-webkit-scrollbar){…}):标准滚动条属性必须包在里面");
    assert.ok(/scrollbar-width:\s*thin/.test(guard[1]), "标准分支缺 scrollbar-width: thin(非 webkit 内核的 serve 前端没有细滚动条)");
    assert.ok(/scrollbar-color:\s*var\(--scrollbar-thumb\)\s+transparent/.test(guard[1]), "标准分支缺 scrollbar-color: var(--scrollbar-thumb) transparent");
    assert.ok(/\*,\s*::before,\s*::after\s*\{[^}]*scrollbar-width:\s*thin/.test(guard[1]), "标准分支必须把 scrollbar-width: thin 下到每个滚动容器(该属性不继承,只写 html 管不到内层)");
    // 分支之外不得再有非 auto 的标准滚动条属性(写在外面 = Chromium 上旧样式整段失效)
    const stray = [...cssCode.replace(guard[0], "").matchAll(/scrollbar-(?:width|color):\s*([^;}]+)/g)].filter((m) => m[1].trim() !== "auto");
    assert.deepEqual(stray.map((m) => m[0]), [], "标准滚动条属性出现在「不认旧写法的内核」分支之外——Chromium 会因此忽略 ::-webkit-scrollbar 样式(内层滚动条 8px → 15px)");
    // Chromium 实际走的那条路(旧写法)也吃同一个令牌:暗色 --border / 浅色 18% 黑,两套一个真源
    assert.ok(/::-webkit-scrollbar-thumb\s*\{\s*background:\s*var\(--scrollbar-thumb\)/.test(cssCode), "::-webkit-scrollbar-thumb 的底色应走 --scrollbar-thumb 令牌(与标准分支同一个真源)");
    // 旧写法的常态 thumb 规则只留一条:浅色不再单写字面量(18% 黑只活在令牌里),两个主题一个真源
    const plainThumbs = [...cssCode.matchAll(/::-webkit-scrollbar-thumb\s*\{[^}]*\}/g)];
    assert.equal(plainThumbs.length, 1, `::-webkit-scrollbar-thumb 的常态规则应只有一条(浅色由 --scrollbar-thumb 令牌切换),实际 ${plainThumbs.length} 条`);
    assert.ok(/--scrollbar-thumb:\s*var\(--border\)/.test(cssCode), "index.css 缺 --scrollbar-thumb(暗色 = --border)");
    assert.ok(/html\.light\s*\{[^}]*--scrollbar-thumb:\s*rgb\(0 0 0 \/ 0\.18\)/.test(cssCode), "html.light 缺 --scrollbar-thumb 覆盖(浅色 = 18% 黑)");
    const sel = cssCode.match(/::selection\s*\{[^}]*\}/);
    assert.ok(sel, "index.css 缺 ::selection 规则");
    assert.ok(/background-color:\s*rgb\(var\(--brand-rgb\)\s*\/\s*0\.3\)/.test(sel[0]), "::selection 底色应为品牌色 30%(现在选中的文字没有主题化底色)");
    assert.ok(/caret-color:\s*var\(--brand\)/.test(cssCode), "index.css 缺 caret-color: var(--brand)(输入光标是浏览器默认色,不跟随主题)");
    // 真渲染守卫:Chromium 上滚动容器占宽必须是 8(ui-test 在真实窗口里放标定块量;源级看不出「谁在生效」)
    assert.ok(read(join(ROOT, "src/main/dev-harness/ui-test.ts")).includes("ui-polish: Chromium keeps the 8px custom scrollbars"),
      "ui-test.ts 缺「Chromium 保住 8px 自定义滚动条」的真渲染断言");
  });
  test("T29 启动不再跳字号:fouc.js 与 useFontSize 同源恢复字号(读同一 storage 键、同一张 16/17/18 表)", () => {
    const fouc = code(join(RENDERER, "public/fouc.js"));
    assert.ok(fouc.includes("lookatstudy-font-size"), "fouc.js 没读字号存储键(useFontSize 是异步 effect,首帧永远是默认 16px,设置过大/小时整屏跳一下)");
    assert.ok(/style\.fontSize\s*=\s*[\w.]+\("px"\)|style\.fontSize\s*=\s*\w+/.test(fouc), "fouc.js 没把恢复的字号写到 documentElement.style.fontSize");
    for (const px of ["16px", "17px", "18px"]) assert.ok(fouc.includes(px), `fouc.js 缺 ${px}(必须与 useFontSize 的 SIZE_PX 同一张表)`);
  });
  test("T29 z 层级令牌化:七个层级令牌升序定义,renderer 组件里不再有数字 z 类;toast 在抽屉之上、确认卡/弹窗之下;下一课边界卡高过抽屉、低于所有 overlay(命令面板与输入框弹层盖得住它)", () => {
    const TIERS = ["rail", "drawer", "raised", "overlay", "floating", "modal", "fullscreen"];
    const zTok = [...cssCode.matchAll(/--z-(rail|drawer|raised|overlay|floating|modal|fullscreen):\s*(\d+)/g)];
    const vals = Object.fromEntries(zTok.map((m) => [m[1], Number(m[2])]));
    for (const k of TIERS) {
      assert.ok(vals[k] !== undefined, `:root 缺 --z-${k} 令牌`);
    }
    assert.ok(TIERS.every((k, i) => i === 0 || vals[TIERS[i - 1]] < vals[k]),
      `z 令牌必须升序 ${TIERS.join("<")},实际 ${JSON.stringify(vals)}`);
    // 倒挂修复 1:toast(浮动层)在抽屉之上、确认卡/模型管理(modal)之下——此前 z-100 盖住确认卡
    assert.ok(vals.floating > vals.drawer && vals.floating > vals.overlay && vals.floating < vals.modal, "--z-floating 必须在抽屉与 overlay 之上、modal 之下(toast 在抽屉上、确认卡下)");
    // 倒挂修复 2:下一课边界卡此前 z-40,被抽屉的全视口根层(50)压住——看得到、点不到(改前命中测试:按钮中心最上面是 settings-drawer)。
    // 它要「高过抽屉、低过命令面板与输入框弹层」,所以抽屉单独一档(此前与命令面板 / 弹层同在 50),卡片落在抽屉与 overlay 之间。
    // 第一版直接把卡片升到 floating(55):读数量出两个新问题——命令面板开着时卡片仍在面板之上、按钮照样可点;
    // T1 宽度下卡片盖住模型弹层的供应商行(2 行盖 1 行)。
    assert.ok(vals.drawer < vals.raised && vals.raised < vals.overlay, "--z-raised(边界卡)必须夹在 --z-drawer 与 --z-overlay 之间:高过抽屉,低过命令面板与输入框弹层");
    assert.ok(vals.rail < vals.drawer && vals.drawer < vals.overlay, "--z-drawer(设置 / 复习抽屉)必须夹在 --z-rail 与 --z-overlay 之间(相对顺序与原 z-50 完全一致)");
    const app = read(join(ROOT, "src/renderer/App.tsx"));
    const card = app.match(/data-testid="next-lesson-card"[^>]*className="([^"]*)"/);
    assert.ok(card && card[1].includes("z-[var(--z-raised)]"), "next-lesson-card 应走 --z-raised(高过抽屉、低过 overlay;升到 floating 会盖住命令面板与模型弹层)");
    // 真渲染守卫:三种共存各量一次命中(ui-test 在真实窗口里出卡后逐个量;源级看不出「谁真的盖住谁」)
    assert.ok(read(join(ROOT, "src/main/dev-harness/ui-test.ts")).includes("ui-polish: next-lesson card sits above drawers but below overlays"),
      "ui-test.ts 缺「边界卡高过抽屉、低过 overlay」的真渲染断言");
    // 数字 z 类清零(桌面组件的层级档;面板内小堆叠 z-10/20/30 不在此列)。
    // 扫描走去注释后的源码:注释里描述旧层级的历史字样不算数。
    const offenders = [];
    for (const f of files) {
      if (!/\.tsx$/.test(f)) continue;
      const src = code(f);
      for (const m of src.matchAll(/\bz-(?:\[\d+\]|(?:40|50|60|70|100))\b/g)) offenders.push(`${rel(f)}: ${m[0]}`);
    }
    assert.deepEqual(offenders, [], "renderer 组件仍有数字 z 层级类,应改用 z-[var(--z-*)] 令牌");
    // 关键调用点逐个钉在真实的 class 属性上(语义不变,只换写法;ui-test 的 60>50 断言读的是计算值,不受影响)。
    // 2026-12-20 加固:旧写法是裸 src.includes——把 className 改坏、只留注释里的令牌字样也能过。
    const classHas = (file, re, why, exact = 1) => {
      const src = read(join(RENDERER, file));
      const n = [...src.matchAll(re)].length;
      assert.equal(n, exact, `${why} 的 class 属性必须${exact === 1 ? "" : `恰好 ${exact} 处`}用对 z 令牌(${re.source.slice(0, 60)}),实际 ${n} 处`);
    };
    classHas("components/Toast.tsx", /className="fixed z-\[var\(--z-floating\)\] flex flex-col items-center gap-2 pointer-events-none"/g, "Toast 容器");
    classHas("components/ConfirmCard.tsx", /confirm-card fixed z-\[var\(--z-modal\)\] w-\[220px\]/g, "ConfirmCard");
    // 模型管理(2026-12-23 窄屏改版):遮罩类收成常量 OVERLAY_CLS(mobile-first 全屏,md: 起才回居中卡片),
    // 三态(加载 / 失败 / 正常)各引用一次——钉常量定义里的 z 令牌 + 恰好 3 处引用
    classHas("components/ModelManagerModal.tsx", /const OVERLAY_CLS = "fixed inset-0 z-\[var\(--z-modal\)\][^"]*"/g, "模型管理弹窗遮罩类常量");
    classHas("components/ModelManagerModal.tsx", /className=\{OVERLAY_CLS\}/g, "模型管理弹窗三态引用", 3);
    classHas("components/AttachmentView.tsx", /className="fixed inset-0 z-\[var\(--z-fullscreen\)\] bg-black\/80/g, "附件灯箱");
    classHas("App.tsx", /className="fixed inset-0 z-\[var\(--z-drawer\)\] flex justify-end" data-testid="settings-drawer"/g, "设置抽屉");
    classHas("App.tsx", /className="fixed inset-0 z-\[var\(--z-drawer\)\] flex justify-end" data-testid="review-drawer"/g, "复习抽屉");
  });
  test("T29 死代码清零:审计点名的死令牌 / 死阴影类 / 死动效曲线 / DIN Round 退场;.lesson-bubble-available 合并回一块(呼吸动画保留)", () => {
    for (const dead of ["--warning-glow", "--warning-ring", "--review-glow", "--exam-locked-rgb", "--ease-spring"]) {
      assert.ok(!css.includes(dead), `index.css 仍有死令牌 ${dead}(全仓零 var 引用)`);
    }
    for (const dead of ["shadow-accent-soft", "shadow-brand-soft"]) {
      assert.ok(!css.includes(dead), `index.css 仍有零引用阴影类 .${dead}(2026-12-19 复核:全仓 0 处使用)`);
    }
    const tw = read(join(ROOT, "tailwind.config.ts"));
    assert.ok(!tw.includes("DIN Round"), "tailwind.config 仍有 DIN Round(没有 @font-face,从未渲染过;PRODUCT.md 写的是 system-ui)");
    // 2026-12-20 复核:border-warning-tint-border 是 tailwind 未注册色名的无效工具类(一直静默无操作),
    // 改任意值类真正吃到 --warning-tint-border 令牌(该令牌因此从死名单除名)。
    const appSrc = read(join(ROOT, "src/renderer/App.tsx"));
    assert.ok(!appSrc.includes("border-warning-tint-border") && appSrc.includes("border-[var(--warning-tint-border)]"),
      "App.tsx 错误横幅仍用无效工具类 border-warning-tint-border(应改 border-[var(--warning-tint-border)] 激活令牌)");
    assert.ok(/\bspring:\s*["'`]cubic-bezier/.test(stripComments(tw)), "tailwind.config 的 spring 动效曲线必须保留(btn-3d/btn-3d-round 经 @apply ease-spring 消费;退场的是 index.css 的 --ease-spring 变量,见上方死名单)——2026-12-20 复核纠正初判「曲线零引用」");
    const blocks = [...css.matchAll(/\.lesson-bubble-available\s*\{[^}]*\}/g)];
    assert.equal(blocks.length, 1, ".lesson-bubble-available 应合并为一块(定义曾拆在两处)");
    // 名字后面必须是边界(?![\w-]):裸 includes / 无边界的正则会被「bubble-active-pulse-renamed」这类
    // 改名骗过(2026-12-20 变异闭环 S14 抓到:改了名,断言没红)
    const NAMED = "(?![\\w-])";
    assert.ok(new RegExp(`animation:\\s*bubble-active-pulse${NAMED}`).test(blocks[0][0]), "合并时必须保留 bubble-active-pulse 呼吸动画");
    assert.ok(new RegExp(`@keyframes bubble-active-pulse\\s*\\{`).test(css), "bubble-active-pulse 关键帧必须保留");
    // keyframes 全数有引用(2026-12-19 复核推翻了当初审计「5 个死 keyframes」的说法——它们经 CSS animation
    // 简写与内联样式被引用):一条都不许删,这里钉住审计点过名的那几条
    for (const kf of ["reveal-enter", "next-cue-pulse", "bubble-active-pulse", "cm-node-enter", "path-draw", "crown-sparkle"]) {
      assert.ok(new RegExp(`@keyframes ${kf}\\s*\\{`).test(css), `@keyframes ${kf} 不应删除(复核确认在用)`);
    }
  });
  test("T29 toast 让开左栏顶栏:锚点顶部行加入地图顶栏(T3 地图视图下胶囊此前压住「课程地图/导入课程」分段切换器)", () => {
    const toast = code(join(RENDERER, "components/Toast.tsx"));
    assert.ok(toast.includes("map-rail-topbar"), "Toast.tsx 的顶部行清单缺地图顶栏(map-rail-topbar)");
    const anchor = code(join(RENDERER, "lib/toast-anchor.ts"));
    assert.ok(anchor.includes("rows"), "toast-anchor.ts 的行清单契约还在");
    const ui = read(join(ROOT, "src/main/dev-harness/ui-test.ts"));
    assert.ok(ui.includes("ui-polish: toast clears the map rail top bar in T3 map view"), "ui-test.ts: 缺 T3 地图视图 toast 断言");
  });
  test("T29 模型管理筛空提示的暗色对比:提示文字用 ink-muted 并以 WCAG 实算暗色 ≥4.5(评审员指出 ink-faint 在暗色下偏弱)", () => {
    const mm = code(join(RENDERER, "components/ModelManagerModal.tsx"));
    const hint = mm.match(/<div className="([^"]*)" data-testid="model-manager-empty"/);
    assert.ok(hint, "找不到模型管理筛空提示");
    assert.ok(!hint[1].includes("text-ink-faint"), "筛空提示不得用 ink-faint(暗色下对比不足)");
    assert.ok(hint[1].includes("text-ink-muted"), "筛空提示应用 ink-muted");
    // 暗色(:root)ink-muted 对 surface-0 的 WCAG 对比实算
    const lum = (rgb) => {
      const [r, g, b] = rgb.split(" ").map((v) => {
        const c = Number(v) / 255;
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const parse = (name) => {
      const m = css.match(new RegExp(`--${name}:\\s*#([0-9A-Fa-f]{6})`)) || css.match(new RegExp(`--${name}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)`));
      if (!m) return null;
      if (m[2] === undefined || /#/.test(m[0])) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).join(" ");
      // oklch:暗色在 @supports 块里另有定义,取 html.light 之前的最后一个(= 生效于暗色锚定主题的值);
      // 这里沿用 T11 的换算口径(越界钳制)
      return null;
    };
    // --ink-muted / --surface-0 在 :root 是 hex(T11 的注释:没有 oklch 源的令牌退回 hex)
    const muted = parse("ink-muted"), surface = parse("surface-0");
    assert.ok(muted && surface, "解析不到暗色 ink-muted / surface-0");
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    const cr = ratio(muted, surface);
    assert.ok(cr >= 4.5, `暗色 ink-muted 对 surface-0 的对比应 ≥4.5,实际 ${cr.toFixed(2)}`);
  });
}


test("T30 画像弹窗空态:profileGet 的 null 兜底 emptyProfile,未设置画像也落到表单", () => {
  // 收尾复评(2026-12-20)挖出的既有缺陷:未设置画像的用户在「我声明的」区永久卡骨架,表单永远不出。:profileGet 的 null 必须兜底成 emptyProfile(不许「null = 加载中」混进渲染分支)──
  // 收尾复评(2026-12-20)挖出的既有缺陷:未设置画像的用户在「我声明的」区永久卡骨架,表单永远不出。
  const pmCode = stripComments(read(join(RENDERER, "components", "PersonalProfileModal.tsx")));
  assert.ok(
    /profileGet\(\)\s*\.then\(\(p\) => setProfile\(p \?\? emptyProfile\(\)\)\)/.test(pmCode),
    "PersonalProfileModal:挂载加载必须把 profileGet 的 null 兜底成 emptyProfile(p ?? emptyProfile)",
  );
  assert.ok(
    !/profileGet\(\)\s*\.then\(setProfile\)/.test(pmCode),
    "PersonalProfileModal:不允许把 profileGet 的结果裸喂 setProfile(null 会卡死骨架)",
  );
  const uiTestCode = read(join(ROOT, "src", "main", "dev-harness", "ui-test.ts"));
  assert.ok(
    uiTestCode.includes("ui-polish: profile modal shows the declaration form when no profile has been set"),
    "ui-test 缺画像空态的真实 GUI 断言(清空画像 → 开弹窗 → 表单必须出现)",
  );
});

console.log(`\n${passed === total ? "ALL PASS" : "FAILED"}: ${passed}/${total}`);
if (passed !== total) process.exit(1);
