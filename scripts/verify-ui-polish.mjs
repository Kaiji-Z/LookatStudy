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
 *   T12 自注册与真 GUI 断言在场(verify:core 链含本套件;ui-test.ts 里 9 条 ui-polish 断言在场,
 *       其中「减少动效 + 真朗读」两条仅在本机 kokoro 就绪时产生)+ 朗读跟句探针的两个易错点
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

console.log(`\n${passed === total ? "ALL PASS" : "FAILED"}: ${passed}/${total}`);
if (passed !== total) process.exit(1);
