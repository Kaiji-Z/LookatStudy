/**
 * dev-harness/highlight-test —— npm run test:highlight(--test-highlight)的画线往返测试。
 * 验证 getTextModel → rangeToOffsets → offsetsToRange → applyPersistentMarks 在各种
 * DOM 结构(标题/列表/代码块/嵌套 span/空白/emoji)下的精度,真 Chromium DOM。
 * 2026-11-11 大手术自 index.ts 抽出:生产入口不再携带测试脚手架。
 */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { BrowserWindow } from "electron";
import { jsTimeout } from "./ui-test.js";

/**
 * 画线往返测试:npm run test:highlight
 *
 * 验证 getTextModel → rangeToOffsets → offsetsToRange → applyPersistentMarks 在各种
 * DOM 结构下的精度。真 Chromium DOM(不是 jsdom 模拟)。
 *
 * 测试方法:注入带边界情况的 HTML(标题/列表/代码块/嵌套 span/空白/emoji),
 * 模拟"用户选中第 N 个字 → 保存 offset → 清空选区 → 用 offset 还原 Range → 画 mark
 * → 检查 mark 的 textContent 是否等于原选区文字"。
 *
 * 每个测试用例覆盖一种 DOM 结构的若干选区位置(开头/中间/结尾/跨节点)。
 */
export async function runHighlightTest(projectRoot: string): Promise<void> {
  const PROJECT_ROOT = projectRoot;
  const results: Array<{ name: string; ok: boolean; detail?: unknown }> = [];

  const win = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: true, sandbox: false },
  });

  // 用 esbuild 把 highlightText.ts 编译成纯 JS(比正则去类型可靠),注入测试页。
  // format:iife + globalName:HL → 函数挂到 window.HL,测试代码通过 HL.fn 访问。
  const tsPath = join(PROJECT_ROOT, "src/renderer/lib/highlightText.ts");
  let jsSrc = "";
  try {
    const { build } = await import("esbuild");
    const out = await build({
      entryPoints: [tsPath],
      bundle: false,
      write: false,
      format: "iife",
      globalName: "HL",
      target: "es2020",
    });
    jsSrc = new TextDecoder().decode(out.outputFiles[0].contents);
    // iife 注入页没有模块系统:esbuild 会把源里的 import 转成
    // `var import_x = require("@shared/...")`,页面无 require → 整个 iife 抛错、
    // HL 挂载失败(v0.28 引入 @shared import 起本 harness 就没绿过——双重既有坏)。
    // 剥掉 require 行;被测面(rangeToOffsets/画线通道)不引用这些模块
    // (markReadingSentence 内部的 displayGroupSpanAround 在本页不被调用)。
    jsSrc = jsSrc.replace(/^\s*var\s+import_\w+\s*=\s*require\([^)]*\)\s*;\s*$/gm, "");
  } catch (e) {
    const errResult = { overall: false, results: [{ name: "esbuild compile", ok: false, detail: String(e) }] };
    writeFileSync(join(process.cwd(), ".highlight-test-result.json"), JSON.stringify(errResult, null, 2));
    process.exitCode = 1;
    return;
  }

  await win.loadURL("about:blank");
  // 先注入编译好的函数,验证 HL 全局挂载成功
  await jsTimeout(win.webContents, jsSrc);
  const hlReady = await jsTimeout(win.webContents, "typeof window.HL === 'object' && typeof window.HL.getTextModel === 'function'");
  if (!hlReady) {
    const errResult = { overall: false, results: [{ name: "HL global mounted", ok: false, detail: "window.HL.getTextModel not a function" }] };
    writeFileSync(join(process.cwd(), ".highlight-test-result.json"), JSON.stringify(errResult, null, 2));
    process.exitCode = 1;
    return;
  }

  const runCase = async (name: string, html: string, selections: { desc: string; startText: string; len: number }[]) => {
    for (const sel of selections) {
      const result = await jsTimeout(win.webContents, `(function() {
        try {
          const container = document.body;
          container.innerHTML = ${JSON.stringify(html)};
          container.normalize();
          const fullText = container.textContent || "";
          const idx = fullText.indexOf(${JSON.stringify(sel.startText)});
          if (idx < 0) return { ok: false, reason: "startText not found: " + ${JSON.stringify(sel.startText)} };
          const range = document.createRange();
          let acc = 0, startNode = null, startOff = 0, endNode = null, endOff = 0;
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            const t = n.textContent || "";
            if (!startNode && idx >= acc && idx < acc + t.length) { startNode = n; startOff = idx - acc; }
            if (!endNode && idx + ${sel.len} > acc && idx + ${sel.len} <= acc + t.length) { endNode = n; endOff = idx + ${sel.len} - acc; }
            acc += t.length;
          }
          if (!startNode || !endNode) return { ok: false, reason: "cannot map idx to text node", idx };
          range.setStart(startNode, startOff);
          range.setEnd(endNode, endOff);
          const expectedText = range.toString();
          const model = window.HL.getTextModel(container);
          const offsets = window.HL.rangeToOffsets(range, model);
          if (!offsets) return { ok: false, reason: "rangeToOffsets null", expected: expectedText };
          window.getSelection().removeAllRanges();
          const backRange = window.HL.offsetsToRange(model, offsets.start, offsets.end);
          if (!backRange) return { ok: false, reason: "offsetsToRange null", offsets };
          const actualText = backRange.toString();
          if (actualText !== expectedText) {
            return { ok: false, reason: "text mismatch", expected: expectedText, actual: actualText, offsets };
          }
          const marks = window.HL.applyPersistentMarks(container, [{ noteId: "n1", startOffset: offsets.start, endOffset: offsets.end }]);
          const markEl = marks.get("n1");
          if (!markEl) return { ok: false, reason: "no mark", offsets };
          // 跨元素选区会被拆成多个克隆 <mark>(首元素只含首段文字),断言比联合文本
          const markText = Array.from(container.querySelectorAll("mark.lookatstudy-underline"))
            .map((m) => m.textContent).join("");
          if (markText !== expectedText) {
            return { ok: false, reason: "mark text mismatch", expected: expectedText, actual: markText };
          }
          return { ok: true, expected: expectedText };
        } catch (e) {
          return { ok: false, reason: "exception: " + (e && e.message || String(e)) };
        }
      })()`);
      results.push({ name: `${name} — ${sel.desc}`, ok: result.ok, detail: result });
    }
  };

  await runCase("simple paragraph", '<p>Deploying GPT-4 in production systems.</p>', [
    { desc: "开头 deploying", startText: "Deploying", len: 9 },
    { desc: "中间 GPT-4", startText: "GPT-4", len: 5 },
    { desc: "结尾 production", startText: "production", len: 10 },
    { desc: "跨空格 GPT-4 in", startText: "GPT-4 in", len: 8 },
  ]);
  await runCase("nested spans", '<div><span>AI</span><p>The <strong>quick brown</strong> fox jumps.</p></div>', [
    { desc: "The quick", startText: "The quick", len: 9 },
    { desc: "quick brown", startText: "quick brown", len: 11 },
    { desc: "fox jumps", startText: "fox jumps", len: 9 },
  ]);
  await runCase("list items", '<ul><li>First item here</li><li>Second item there</li></ul>', [
    { desc: "First", startText: "First", len: 5 },
    { desc: "Second", startText: "Second", len: 6 },
    { desc: "跨 li item there", startText: "item there", len: 10 },
  ]);
  await runCase("code block", '<pre><code>const x = 42;\nconst y = x + 1;</code></pre>', [
    { desc: "const x", startText: "const x", len: 7 },
    { desc: "跨行 x + 1", startText: "x + 1", len: 5 },
  ]);
  await runCase("heading + paragraph", '<h2>Section Title</h2><p>Some body text follows.</p>', [
    { desc: "Section", startText: "Section", len: 7 },
    { desc: "body text", startText: "body text", len: 9 },
    { desc: "跨元素 Title Some", startText: "Title", len: 10 },
  ]);
  await runCase("whitespace nodes", '<div>\n  <p>Hello world</p>\n</div>', [
    { desc: "Hello", startText: "Hello", len: 5 },
    { desc: "world", startText: "world", len: 5 },
  ]);
  await runCase("chinese text", '<p>大语言模型通过注意力机制处理序列数据。</p>', [
    { desc: "大语言", startText: "大语言", len: 3 },
    { desc: "注意力机制", startText: "注意力机制", len: 5 },
    { desc: "序列数据", startText: "序列数据", len: 4 },
  ]);
  await runCase("emoji mixed", '<p>✅ Correct! The answer is 42.</p>', [
    { desc: "Correct", startText: "Correct", len: 7 },
    { desc: "answer is", startText: "answer is", len: 9 },
  ]);
  await runCase("blockquote", '<blockquote><p>Quoted text inside.</p></blockquote>', [
    { desc: "Quoted", startText: "Quoted", len: 6 },
    { desc: "inside", startText: "inside", len: 6 },
  ]);

  // v0.35.1 持久画线 Highlight API 通道(16:23 DOMException 根修的行为闭环):
  // 核心断言 = 画完线 DOM 零改动(无 mark 元素、文本节点不拆分)——这正是
  // "React 重渲染永不冲突"的构造性证明;另验 Range 命中文字、注册表、
  // 重渲染后重放、溯源查询与兜底通道共存。
  {
    const hlCase = await jsTimeout(win.webContents, `(async function() {
      const out = {};
      try {
        const HTML = '<p>前文 <a href="https://example.com">链接文字</a> 中段,然后是可画线正文。</p>';
        const container = document.body;
        // ── 1. 主通道:画线后 DOM 必须零改动 ──
        container.innerHTML = HTML;
        const domBefore = container.innerHTML;
        const notes = [{ noteId: "n1", text: "链接文字" }, { noteId: "n2", text: "可画线正文" }];
        const ranges = window.HL.applyPersistentMarksHighlight(container, notes);
        out.zeroDomChange = container.innerHTML === domBefore;
        out.noMarkElements = container.querySelectorAll("mark.lookatstudy-underline").length === 0;
        out.rangeCount = ranges.size;
        out.n1Text = ranges.get("n1") ? ranges.get("n1").toString() : null;
        // 注册表:Highlight 已登记,包含两条 Range
        const hl = (window.CSS && window.CSS.highlights) ? window.CSS.highlights.get("cp-user-note") : null;
        out.registered = !!hl;
        out.registeredSize = hl ? hl.size : -1;
        // ── 2. 溯源查询 ──
        out.hasN1 = window.HL.hasNoteMark("n1");
        out.hasGhost = window.HL.hasNoteMark("ghost");
        // ── 3. 模拟 React 重渲染(整树重建)后重放:无异常、注册表更新 ──
        container.innerHTML = HTML; // 旧 Range 全部悬空
        const ranges2 = window.HL.applyPersistentMarksHighlight(container, [{ noteId: "n1", text: "链接文字" }]);
        out.reapplyOk = ranges2.size === 1 && ranges2.get("n1").toString() === "链接文字";
        out.prunedGhost = !window.HL.hasNoteMark("n2"); // n2 不在新 notes 里,应被摘除
        // ── 4. 双容器共存(讲解区+对话流同屏):互不冲掉 ──
        const box2 = document.createElement("div");
        container.appendChild(box2);
        box2.innerHTML = '<p>对话流里的画线目标文本。</p>';
        window.HL.applyPersistentMarksHighlight(box2, [{ noteId: "n3", text: "画线目标文本" }]);
        const hl2 = window.CSS.highlights.get("cp-user-note");
        out.coexistSize = hl2 ? hl2.size : -1;
        // ── 5. 兜底通道仍在(DOM 包裹,无 API 环境用)──
        container.innerHTML = HTML;
        const marks = window.HL.applyPersistentMarksByText(container, notes);
        out.fallbackMarks = container.querySelectorAll("mark.lookatstudy-underline").length;
        out.fallbackMap = marks.size;
        out.fallbackText = marks.get("n1") ? marks.get("n1").textContent : null;
        // 清场
        window.CSS.highlights.delete("cp-user-note");
        window.CSS.highlights.delete("cp-user-note-flash");
        container.innerHTML = "";
      } catch (e) {
        out.exception = String(e && e.message || e);
      }
      return out;
    })()`);
    const o = (hlCase || {}) as Record<string, unknown>;
    results.push({ name: "note-highlight: 主通道画线后 DOM 零改动", ok: o.zeroDomChange === true && o.noMarkElements === true, detail: o });
    results.push({ name: "note-highlight: Range 命中 + 注册表登记", ok: o.rangeCount === 2 && o.n1Text === "链接文字" && o.registered === true && o.registeredSize === 2, detail: { rangeCount: o.rangeCount, n1Text: o.n1Text, registered: o.registered, registeredSize: o.registeredSize } });
    results.push({ name: "note-highlight: 溯源查询 + 幽灵 id 拒绝", ok: o.hasN1 === true && o.hasGhost === false, detail: { hasN1: o.hasN1, hasGhost: o.hasGhost } });
    results.push({ name: "note-highlight: 重渲染后重放 + 死 Range 修剪", ok: o.reapplyOk === true && o.prunedGhost === true, detail: { reapplyOk: o.reapplyOk, prunedGhost: o.prunedGhost } });
    results.push({ name: "note-highlight: 双容器共存不互冲", ok: o.coexistSize === 2, detail: { coexistSize: o.coexistSize } });
    results.push({ name: "note-highlight: DOM 兜底通道仍工作", ok: o.fallbackMarks === 2 && o.fallbackMap === 2 && o.fallbackText === "链接文字", detail: { fallbackMarks: o.fallbackMarks, fallbackMap: o.fallbackMap, fallbackText: o.fallbackText, exception: o.exception } });
  }

  win.close();
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  for (const r of results) {
    console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.ok ? "" : " — " + JSON.stringify(r.detail)}`);
  }
  console.log(`\n=== highlight roundtrip: ${passed}/${results.length} 通过 ${failed === 0 ? "✅" : "❌"} ===`);
  writeFileSync(join(process.cwd(), ".highlight-test-result.json"), JSON.stringify({ overall: failed === 0, results }, null, 2));
  console.error("HIGHLIGHT_TEST_RESULT=" + JSON.stringify({ overall: failed === 0, passed, total: results.length }));
  if (failed > 0) process.exitCode = 1;
}
