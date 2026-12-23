/**
 * verify-serve —— 手机端/无头 serve 的端到端验证。
 *
 * 测的是**真实交付物**:esbuild 束出的 server.cjs 以子进程跑起来(不是内存里的
 * 模块直调),从 HTTP 静态、WS 协议(token 鉴权/req-res/未知通道)、到**真渲染层
 * web 传输**(src/renderer/lib/api-web.ts,浏览器 API 用 Node 全局桩替换)逐层验证,
 * 最后用 fixture 文件夹跑一次完整导入管线(E2E:invoke + event 推送 + 落库后可见)。
 *
 * 跑法: npx tsx scripts/verify-serve.mjs (也被 verify:core 调用;首次跑会 esbuild
 * 服务端束到临时目录,~2s)
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import WebSocket from "ws";
import { buildServerBundle } from "./lib/build-server.mjs";

const work = mkdtempSync(join(tmpdir(), "ls-verify-serve-"));
const serverCjs = join(work, "server.cjs");
const dataDir = join(work, "data");
const webDir = join(work, "web");

// ── fixture:静态目录 + 课程文件夹 ──
mkdirSync(webDir, { recursive: true });
writeFileSync(join(webDir, "index.html"), "<!doctype html><title>LookatStudy</title>", "utf8");
writeFileSync(join(webDir, "manifest.webmanifest"), '{"name":"LookatStudy"}', "utf8");
const courseDir = join(work, "course");
mkdirSync(join(courseDir, "docs"), { recursive: true });
writeFileSync(join(courseDir, "README.md"), "# 测试课程\n\n- [第一课](docs/a.md)\n- [第二课](docs/b.md)\n", "utf8");
writeFileSync(join(courseDir, "docs", "a.md"), "# 第一课\n\n正文内容足够长以便被识别为课程文件,写满一些文字确保不是噪声。\n\n## 小节\n\n内容。\n", "utf8");
writeFileSync(join(courseDir, "docs", "b.md"), "# 第二课\n\n第二课正文,同样写实质内容让扫描器认出文档。\n\n## 小节二\n\n内容二。\n", "utf8");

let passed = 0;
const ok = (name) => { console.log(`✓ ${name}`); passed++; };
const fail = (name, e) => { console.error(`✗ ${name}: ${e.message}`); process.exitCode = 1; };

/** kill 是异步信号:等子进程真正退出(带超时兜底),否则 serve 的 500ms 防抖落库会和 rmSync 竞态 */
function waitForExit(child, ms = 5000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(), ms);
    child.once("exit", () => { clearTimeout(t); resolve(); });
  });
}

/** rmSync 带重试:文件系统竞态(进程刚退出句柄未放)偶发 ENOTEMPTY/EBUSY */
async function rmRetry(dir, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      return rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

try {
  // ── 0. 构建真实交付物(与 build:mobile 同一配置) ──
  await buildServerBundle(serverCjs, { quiet: true });
  assert.ok(existsSync(serverCjs), "server.cjs 应产出");


  // ── 1. 子进程起服务,解析端口与 token ──
  const child = spawn(process.execPath, [serverCjs, "--port", "0", "--data", dataDir, "--web", webDir], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stdoutChunks = [];
  child.stdout.on("data", (d) => stdoutChunks.push(d));
  child.stderr.on("data", (d) => stdoutChunks.push(d));

  let boot = "";
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    boot = Buffer.concat(stdoutChunks).toString();
    if (boot.includes("listening on")) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(boot.includes("listening on"), `serve 应打印 listening: ${boot.slice(-400)}`);
  const port = Number(/listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(boot)?.[1]);
  const token = /token=([0-9a-f]+)/.exec(boot)?.[1];
  assert.ok(port > 0 && token, `端口与 token 应可解析: ${boot.slice(-200)}`);

  const httpGet = (path) => fetch(`http://127.0.0.1:${port}${path}`).then((r) => r.status);

  // ── T1 静态伺服 + SPA 回退 ──
  try {
    assert.equal(await httpGet("/"), 200, "根路径 200");
    assert.equal(await httpGet("/manifest.webmanifest"), 200, "manifest 200");
    assert.equal(await httpGet("/deep/unknown/route"), 200, "SPA 回退 200");
    ok("T1 HTTP 静态 + SPA 回退");
  } catch (e) { fail("T1 HTTP 静态", e); }

  // ── T2 WS 无 token → 4001 拒绝 ──
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    const code = await Promise.race([
      once(ws, "close").then(([c]) => c),
      new Promise((_, rej) => setTimeout(() => rej(new Error("无 token 连接 5s 未被关闭(鉴权回归?)")), 5000)),
    ]);
    assert.equal(code, 4001, `无 token 应被 4001 关闭,实际 ${code}`);
    ws.terminate();
    ok("T2 WS token 鉴权拒绝(4001)");
  } catch (e) { fail("T2 WS token", e); }

  // ── T2b 畸形百分号编码 URL:400 且进程存活(2026-09-13 审计 A1:一个 GET 不许打崩 serve) ──
  try {
    const s = await fetch(`http://127.0.0.1:${port}/%E0%A4%A`).then((r) => r.status);
    assert.equal(s, 400, `畸形 URL 应回 400,实际 ${s}`);
    assert.equal(await httpGet("/"), 200, "畸形 URL 后进程应仍存活");
    ok("T2b 畸形 URL 400 + 进程存活");
  } catch (e) { fail("T2b 畸形 URL", e); }

  // ── T2c CSWSH:跨站 Origin 的 WS 即使持有 token 也被 4001 拒(2026-09-13 审计 A3) ──
  try {
    const evil = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`, {
      headers: { Origin: "http://evil.example" },
    });
    const code = await Promise.race([
      once(evil, "close").then(([c]) => c),
      new Promise((_, rej) => setTimeout(() => rej(new Error("跨 Origin 连接 5s 未被关闭(CSWSH 回归?)")), 5000)),
    ]);
    assert.equal(code, 4001, `跨 Origin 应被 4001 关闭,实际 ${code}`);
    evil.terminate();
    ok("T2c 跨 Origin WS 拒绝(4001)");
  } catch (e) { fail("T2c 跨 Origin WS", e); }

  // ── T3 WS req/res:种子课程 + 未知通道 ──
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
    await once(ws, "open");
    const invoke = (id, channel, ...args) => ws.send(JSON.stringify({ v: 1, type: "req", id, channel, args }));
    const waitRes = (wantId) => new Promise((resolve) => {
      const on = (d) => {
        const f = JSON.parse(d.toString());
        if (f.type === "res" && f.id === wantId) { ws.off("message", on); resolve(f); }
      };
      ws.on("message", on);
    });
    invoke("1", "course:list");
    const r1 = await waitRes("1");
    assert.ok(r1.ok && Array.isArray(r1.result) && r1.result.length >= 1, "种子课程应在列表里");
    assert.match(r1.result[0].title, /指南|Guide/, `标题应为使用指南: ${r1.result[0].title}`);
    invoke("2", "nope:nope");
    const r2 = await waitRes("2");
    assert.equal(r2.ok, false, "未知通道应 ok=false");
    assert.match(r2.error, /未知通道/, `错误信息应点名通道: ${r2.error}`);
    ws.close();
    ok("T3 WS req/res(course:list 种子课 + 未知通道报错)");
  } catch (e) { fail("T3 WS req/res", e); }

  // ── T3b 模块级事件单例推送:exam:status 必须经 WS 广播到达(v0.11.0 手机端进度条冻结根因)──
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
    await once(ws, "open");
    const invoke = (id, channel, ...args) => ws.send(JSON.stringify({ v: 1, type: "req", id, channel, args }));
    const waitRes = (wantId) => new Promise((resolve) => {
      const on = (d) => {
        const f = JSON.parse(d.toString());
        if (f.type === "res" && f.id === wantId) { ws.off("message", on); resolve(f); }
      };
      ws.on("message", on);
    });
    // 先挂事件监听再触发,防瞬时失败的事件先于监听到达
    const events = [];
    ws.on("message", (d) => {
      const f = JSON.parse(d.toString());
      if (f.type === "event") events.push(f);
    });
    invoke("cl", "course:list");
    const rl = await waitRes("cl");
    assert.ok(rl.ok && rl.result.length >= 1, "course:list 应成功");
    invoke("t", "course:getTree", rl.result[0].id);
    const tree = await waitRes("t");
    assert.ok(tree.ok, "course:tree 应成功");
    const examNode = tree.result.find((n) => n.type === "exam");
    assert.ok(examNode, "种子课程应有考试节点");
    // exam:prepare:serve 测试库无 LLM → 生成同步失败,但 setGenerating/setFailed
    // 两次 emit 都应经 WS 广播到达(没接 setExamStatusSender 时这里一条都收不到)
    invoke("ep", "exam:prepare", examNode.id, null);
    const rp = await waitRes("ep");
    assert.ok(rp.ok, `exam:prepare 应返回状态: ${JSON.stringify(rp).slice(0, 120)}`);
    const examEvents = await new Promise((resolve) => {
        const poll = setInterval(() => {
          const got = events.filter((f) => f.channel === "exam:status" && f.args?.[0]?.nodeId === examNode.id);
          if (got.length > 0) { clearInterval(poll); resolve(got); }
        }, 50);
        setTimeout(() => { clearInterval(poll); resolve([]); }, 5000);
      });
    assert.ok(
      examEvents.length > 0,
      `应收到 exam:status 事件帧(实际 ${JSON.stringify(events.map((f) => f.channel))})——serve 漏接 setExamStatusSender 的回归`,
    );
    ws.close();
    ok(`T3b exam:status 事件经 WS 广播到达(${examEvents.length} 帧)`);
  } catch (e) { fail("T3b exam:status 事件推送", e); }

  // ── T4 真渲染层 web 传输(E2E):invoke + 事件订阅 + 完整导入管线 ──
  try {
    // 浏览器全局桩:api-web.ts 只依赖 window.location/localStorage/setTimeout/setInterval/
    // addEventListener + document.visibilityState/WebSocket(2026-12-23 看门狗 startPolling 加入依赖面)
    const store = new Map();
    const noopListener = () => {};
    globalThis.window = {
      location: { protocol: "http:", host: `127.0.0.1:${port}`, search: `?token=${token}` },
      localStorage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, String(v)),
      },
      setTimeout,
      clearTimeout,
      // 看门狗轮询:桩里只登记不真走时钟(探活由 startPolling 的立即触发覆盖)
      setInterval: () => 0,
      clearInterval: () => {},
      addEventListener: noopListener,
      // 健康广播:setHealth 只在健康变化时派发(套件收尾杀服务会触发一次 down → 派发不能崩)
      dispatchEvent: () => true,
    };
    globalThis.document = { visibilityState: "visible", addEventListener: noopListener };
    globalThis.WebSocket = WebSocket;
    const { installWebApi } = await import("../src/renderer/lib/api-web.ts");
    await installWebApi();
    const api = globalThis.window.api;
    assert.ok(api, "installWebApi 应挂载 window.api");
    assert.equal(typeof api.listCourses, "function", "方法面来自 API_CHANNELS(listCourses)");

    const before = await api.listCourses();
    assert.ok(Array.isArray(before) && before.length >= 1, "web api invoke 可用");

    // 事件订阅:导入管线会连续推 import:progress + import:done
    const events = [];
    const off = api.on("import:progress", (msg) => events.push(String(msg)));
    const doneP = new Promise((resolve) => {
      const offDone = api.on("import:done", (r) => { offDone(); resolve(r); });
    });
    const job = await api.importLocalFolder(courseDir.replace(/\\/g, "/"));
    assert.ok(job?.jobId, "import:localFolder(显式路径) 应返回 job");
    const done = await Promise.race([doneP, new Promise((_, rej) => setTimeout(() => rej(new Error("import:done 超时(60s)")), 60_000))]);
    assert.equal(done.ok, true, `导入应成功: ${done.error ?? ""}`);
    off();

    const after = await api.listCourses();
    assert.equal(after.length, before.length + 1, `导入后课程 +1: ${before.length} → ${after.length}`);
    assert.ok(events.length >= 2, `应收到 ≥2 条 import:progress 事件,实际 ${events.length}`);
    ok(`T4 web 传输 E2E:导入管线(${events.length} 事件) + 课程落库可见`);
  } catch (e) { fail("T4 web 传输 E2E", e); }

  // ── T5 漂移守卫:preload 的 method→channel 与 API_CHANNELS 逐对一致 ──
  // preload 保持手写(桌面零风险),表由它生成;新增/改名通道时两处必须同步,此测试守门。
  try {
    const { readFileSync: rf } = await import("node:fs");
    const { API_CHANNELS } = await import("@shared/api-channels");
    const preloadSrc = rf(join(process.cwd(), "src/preload/index.ts"), "utf8");
    const re = /(\w+):\s*\(\(.*?\)\s*=>\s*ipcRenderer\.invoke\(\s*"([^"]+)"/gs;
    const preloadPairs = new Map();
    for (const m of preloadSrc.matchAll(re)) preloadPairs.set(m[1], m[2]);
    assert.ok(preloadPairs.size >= 90, `preload 应解析出 ≥90 对,实际 ${preloadPairs.size}`);
    const tablePairs = Object.entries(API_CHANNELS);
    assert.equal(tablePairs.length, preloadPairs.size, `表 ${tablePairs.length} 对 vs preload ${preloadPairs.size} 对,数量不一致`);
    for (const [method, channel] of tablePairs) {
      assert.equal(preloadPairs.get(method), channel, `方法 ${method} 映射漂移: 表=${channel} preload=${preloadPairs.get(method)}`);
    }
    ok("T5 漂移守卫:preload ↔ API_CHANNELS 逐对一致");
  } catch (e) { fail("T5 漂移守卫", e); }

  // ── T6 手机端收尾(源级守卫):serve TLS / 麦克风安全上下文文案 / web 运行时桌宠门 ──
  try {
    const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
    const serverSrc = src("src/main/serve/server.ts");
    assert.ok(
      serverSrc.includes("createHttpsServer") && serverSrc.includes("tlsCert") && serverSrc.includes('"https"'),
      "T6: serve TLS 接线(证书成对 → https 服务,渲染层按协议自动 wss)",
    );
    const cliSrc = src("src/main/serve/index.ts");
    assert.ok(cliSrc.includes("tls-cert") && cliSrc.includes("必须成对提供"), "T6: serve CLI --tls-cert/--tls-key(缺一报错)");
    const asrSrc = src("src/renderer/lib/useAsrInput.ts");
    assert.ok(
      asrSrc.includes("window.isSecureContext") && asrSrc.includes("mic-insecure-context"),
      "T6: 麦克风不可用时区分安全上下文真因(LAN http ≠ 权限被拒)",
    );
    const i18nSrc = src("src/renderer/lib/i18n.ts");
    assert.ok(
      i18nSrc.includes("chat.speech.asr_insecure_context") && i18nSrc.split("chat.speech.asr_insecure_context").length === 3,
      "T6: 不安全上下文提示双语键(zh+en)",
    );
    const apiWebSrc = src("src/renderer/lib/api-web.ts");
    assert.ok(apiWebSrc.includes("__lookatstudyWeb = true"), "T6: web 运行时标记(installWebApi 落章)");
    const busSrc = src("src/renderer/lib/companion/bus.ts");
    assert.ok(
      busSrc.includes('petMode = p === "1" && !webRuntime') && busSrc.includes("__lookatstudyWeb"),
      "T6: bus petMode 在 web 运行时强制 false(手机不隐身)",
    );
    const settingsSrc = src("src/renderer/components/SettingsView.tsx");
    assert.ok(
      settingsSrc.includes("isWebRuntime") && settingsSrc.includes("{!isWebRuntime && ("),
      "T6: 设置页桌宠开关 web 运行时不出现",
    );
    ok("T6 手机端收尾源级守卫(TLS/安全上下文文案/桌宠 web 门)");
  } catch (e) { fail("T6 手机端收尾源级守卫", e); }

  try {
    // T7(2026-11-14 手机实测 bug):令牌门提交必须续接 boot(存 token → 装 api → 渲染 App)。
    // 旧版 setWebToken 存完即止,界面停在令牌门,用户必须手动刷新才能进。
    const mainSrc = readFileSync(new URL("../src/renderer/main.tsx", import.meta.url), "utf8");
    assert.ok(
      mainSrc.includes("onConnect={connectWithToken}") && mainSrc.includes("onConnect(token)"),
      "T7: 令牌门提交走 onConnect 回调(组件内不再自行 setWebToken 后断头)",
    );
    assert.ok(
      /connectWithToken[\s\S]*?setWebToken[\s\S]*?installWebApi[\s\S]*?renderApp/.test(mainSrc),
      "T7: connectWithToken 续接链完整(setWebToken → installWebApi → renderApp)",
    );
    assert.ok(
      mainSrc.includes("TOKEN_REJECTED_EVENT") && mainSrc.includes("renderGate(true)"),
      "T7: 4001 事件仍切回令牌门(token 失效/输错重输)",
    );
    ok("T7 令牌门提交续接守卫(提交即进入,免刷新)");
  } catch (e) { fail("T7 令牌门提交续接守卫", e); }

  child.kill();
  await waitForExit(child);
  if (process.env.KEEP_SERVE_WORK) console.error("[debug] work dir kept:", work);
  else await rmRetry(work);
} catch (e) {
  fail("setup", e);
  await rmRetry(work).catch(() => {});
}

console.log(`\n${passed} passed`);
if (process.exitCode) console.error("=== serve 验证: 失败 ❌ ===");
else console.log("=== serve 验证: 通过 ✅ ===");
// T4 引入真 api-web 后,看门狗的指数退避探活在服务进程死后会无限重试,事件循环永不排空——
// 结论已定,显式退场(2026-12-23)。
process.exit(process.exitCode ? 1 : 0);
