/**
 * dev-harness/ui-test —— npm run ui-test(--ui-test)的真 GUI 验证。
 * 开 headless 窗口加载构建产物,真 preload/真 IPC roundtrip/真 React 渲染下跑 DOM 断言,
 * 写 .ui-test-result.json 后退出。窗口必须透明 show(从未 show 的窗口拿不到合成器
 * begin-frame,rAF 1fps 后全停,动画断言假红——AGENTS.md v12 备注)。
 * 2026-11-11 大手术自 index.ts 抽出(4045 行断言域 + jsTimeout/resizeViewport helper),
 * 生产入口不再携带测试脚手架。三个套件守卫(verify-dsh-import/verify-pane-resize/
 * verify-pane-tiers)源级锚点随迁本文件。
 */
import { BrowserWindow } from "electron";
import { setupIpc } from "../ipc/electron-wiring.js";
import { zipSync, strToU8 } from "fflate";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { getDb, markDirty } from "../db/index.js";
import { getZaiConfig } from "../services/env.js";
import { createProposal, applyProposal as applyProposalForSeed } from "../services/proposal-service.js";
import { courses, contentNodes, settings as settingsTable, customProviders, srsItems, canvasItems, progress as progressTable, chatMessages, threads as threadsTable, exercises as exercisesTable, examAttempts, proposals } from "../db/schema.js";
import { and, eq, like as like_ } from "drizzle-orm";

/**
 * Electron 44(2026-09-14 Windows 实测):连续 setBounds 后 native 窗口已变,但合成器
 * 视口(innerWidth / resize 事件)可能停更——直到窗口经历一次 hide/show 才恢复;
 * re-setBounds / setSize / setContentSize / setOpacity 均救不回(TIERDBG-NUDGE 逐项
 * 实测,33 无此问题)。所有 ui-test 窗口改宽统一走本等待器:轮询视口到位,超时用
 * hide/show 解卡再等一轮;真用户窗口(opacity=1、用户手动 resize)不受影响。
 */

/**
 * Electron 44 半隐窗(ui-test 的 opacity≈0 窗口)上 executeJavaScript 偶发永不
 * settle——run10/11/12 同点冻死(页面已加载、无报错,Promise 就是不回来;33 无此
 * 问题)。统一 30s 竞速兜底:超时回 null,断言按失败计,进程绝不挂死。
 */
export const jsTimeout = (wc: Electron.WebContents, code: string, timeoutMs = 30_000): Promise<any> =>
  Promise.race([
    wc.executeJavaScript(code).catch(() => null),
    new Promise((r) => setTimeout(r, timeoutMs, null)),
  ]);

async function resizeViewport(win: BrowserWindow, width: number, height: number): Promise<boolean> {
  const iw = (): Promise<number> =>
    jsTimeout(win.webContents, "window.innerWidth").catch(() => -1);
  const ok = async () => Math.abs((await iw()) - width) <= 60;
  // 全形 bounds(含 x/y):部分形 {width,height} 在 44 上疑似更容易触发停滞
  const cur = win.getBounds();
  win.setBounds({ x: cur.x, y: cur.y, width, height });
  for (let i = 0; i < 12; i++) {
    if (await ok()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  win.hide();
  win.show();
  for (let i = 0; i < 12; i++) {
    if (await ok()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}
/**
 * UI 验证：开 headless 窗口，加载构建产物（dist/renderer），等渲染层跑完
 * IPC 拉数据 + React 渲染，然后在渲染层执行 DOM 断言。
 *
 * 真 GUI 闭环：preload 注入的 window.api → IPC → DB → 回渲染层 → DOM。
 * 断言用 data-testid 锚点（与 App.tsx 里写的 testid 对齐）。
 *
 * 与 self-test 互补：self-test 只测主进程 DB；本函数测渲染层 + IPC + UI 结构。
 * 需要 npm run build 先跑（加载 dist/renderer/index.html）。
 */
export async function runUiTest(screenshot = false, projectRoot: string): Promise<void> {
  const PROJECT_ROOT = projectRoot;
  const results: Array<{ name: string; ok: boolean; detail?: unknown }> = [];

  // headless 窗口（show:false）。screenshot 模式下临时 show 以便抓图。
  const win = new BrowserWindow({
    width: 1280,
    height: 832,
    show: screenshot,
    webPreferences: {
      preload: join(PROJECT_ROOT, "dist-electron/preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // 隐藏窗口默认后台节流会暂停 rAF——伴学位置探针会读到冻死的 transform(v9 实测
      // 假红:坐标分钟级不变但零错误)。关掉节流,隐藏窗口里动画循环照跑。
      backgroundThrottling: false,
    },
  });
  setupIpc(win);
  // 渲染层 console 转发(默认不进主进程日志;bail/FATAL 行对排障关键——
  // 2026-09-14 Electron 44 适配期靠它抓到 rAF 停摆的实锤)
  win.webContents.on("console-message", (_e, _lvl, msg) => {
    const s = String(msg);
    if (s.includes("bail") || s.includes("[FATAL")) console.error("[renderer] " + s.slice(0, 300));
  });
  if (!screenshot) {
    // 透明 show:从未 show 的窗口拿不到合成器 begin-frame,rAF 被降到 ~1s/帧
    // 甚至完全停摆(2026-08-23 实测:frame16@16.1s 后全停,伴学冻死在 roam
    // 半路,exam-perch 断言假红)。backgroundThrottling:false 只救定时器救不了
    // 合成器。show 让合成器全速。
    win.show();
    // Electron 44(2026-09-14 定谳):setOpacity(0.01) 的近零透明窗在页面重载后
    // 会被 Chromium 标记 visibilityState=hidden —— rAF 全停(伴学冻 0,0/roam 停摆/
    // 依赖动画的断言全线假红,插桩 rafTicks=0+visState=hidden 实锤)。33 时代用
    // opacity≈0 隐身;44 改为挪屏外:窗口保持可见性与 begin-frame,桌面上也不可见。
    win.setPosition(-3000, 0);
  }

  // M2 测试造数：造一条 pending proposal，让 T8 能测 listPending→reject→空 的回路
  // （渲染层没暴露 createProposal IPC——create 是 AI 发起的，学习者只 list/apply/reject）
  try {
    createProposal(getDb(), {
      operations: [{ type: "update_mastery", nodeId: "test-seed-node", correct: true }],
      rationale: "UI test seed proposal",
    });
  } catch (e) {
    console.error("[lookatstudy] ui-test proposal seed failed:", e);
  }
  // v0.41 撤销测试造数:见 T8u 段(seed 必须在早期 map-click 测试之后做,
  // 否则 markNodeAttempted 会把 mastered 状态写回 in_progress)。
  // 造一个 custom provider + active 设置(让 agentReady=true,ChatComposer 渲染 soul-picker)。
  // 优先用 .env 里的真实 ZAI key(让 ui-test 能真实出题/答题);没有则用占位假 key(只验证渲染)。
  try {
    // schema 已在顶部 static import(消除 rollup 混合 static+dynamic 导入警告)
    const zai = getZaiConfig();
    const PROVIDER_ID = "custom-ui-test-provider";
    const existingProvider = getDb().select().from(customProviders).all();
    if (existingProvider.length === 0) {
      getDb().insert(customProviders).values({
        id: PROVIDER_ID,
        label: zai ? "ZAI (env)" : "UI Test Provider",
        baseUrl: zai?.baseUrl ?? "https://example.com/v1",
        apiKey: zai?.apiKey ?? "test-key",
        defaultModel: zai?.model ?? "test-model",
      }).run();
    }
    // active_provider 用 upsert(确保指向存在的 provider id)。用户已配置则保留。
    const activeRow = getDb().select().from(settingsTable).where(eq(settingsTable.key, "active_provider")).get();
    const desiredValue = PROVIDER_ID;
    if (!activeRow) {
      getDb().insert(settingsTable).values({ key: "active_provider", value: desiredValue }).run();
    } else if (activeRow.value !== desiredValue && !activeRow.value.startsWith("custom-")) {
      getDb().update(settingsTable).set({ value: desiredValue }).where(eq(settingsTable.key, "active_provider")).run();
    }
  } catch (e) {
    console.error("[lookatstudy] ui-test provider seed failed:", e);
  }

  // P2.3: 播一条已到期 srs 项,验证"待复习"在地图上浮现(map-review-badge)。
  // 幂等:onConflictDoUpdate —— 持久 DB 下重复运行不再 UNIQUE 冲突,到期项始终就位。
  try {
    getDb()
      .insert(srsItems)
      .values({
        id: "ui-due-seed",
        nodeId: "guide-les-1-1",
        easeFactor: 250,
        intervalDays: 1,
        repetitions: 1,
        dueAt: "2020-01-01T00:00:00.000Z",
        lastReviewedAt: "2020-01-01T00:00:00.000Z",
      })
      .onConflictDoUpdate({
        target: srsItems.id,
        set: {
          dueAt: "2020-01-01T00:00:00.000Z",
          lastReviewedAt: "2020-01-01T00:00:00.000Z",
          repetitions: 1,
          intervalDays: 1,
        },
      })
      .run();
  } catch (e) {
    console.error("[lookatstudy] ui-test srs seed failed:", e);
  }

  // P2.4 前置:首课标 in_progress → 复习抽屉"交错复习"按钮(startedLessons>0 才渲染)。
  // 幂等 onConflictDoUpdate;不改 mastery(不动解锁状态,不影响 enabledCount 断言)。
  try {
    getDb()
      .insert(progressTable)
      .values({
        nodeId: "guide-les-1-1",
        status: "in_progress",
        crownLevel: 0,
        lastAttemptAt: new Date().toISOString(),
      })
      .onConflictDoUpdate({
        target: progressTable.nodeId,
        set: { status: "in_progress" },
      })
      .run();
  } catch (e) {
    console.error("[lookatstudy] ui-test progress seed failed:", e);
  }

  // 笔记三区:为种子首课播一条 canvas_item。否则 notes tab 命中 total===0 空态、三区不渲染
  // (此前 T15/T19 误标 knownFail 为"canvas 异步时序",实为 seed 无 canvas_item → 空态)。
  try {
    getDb()
      .insert(canvasItems)
      .values({
        id: "ui-canvas-seed",
        nodeId: "guide-les-1-1",
        courseId: "seed-lookatstudy-guide",
        artifactType: "concept_map",
        title: "UI test seed",
        data: "{}",
      })
      .run();
  } catch (e) {
    console.error("[lookatstudy] ui-test canvas seed failed:", e);
  }

  // v0.21 shiki:给种子首课讲解注入一个 ts 代码围栏(断言讲解区语法高亮)。
  // 保存原文,断言后恢复(共享现场纪律:不留测试残留)。
  let shikiSeedOriginal: string | null = null;
  try {
    const row = getDb()
      .select({ content: contentNodes.content })
      .from(contentNodes)
      .where(eq(contentNodes.id, "guide-les-1-1"))
      .get();
    if (row?.content && !row.content.includes("SHIKI_UI_TEST_FENCE")) {
      shikiSeedOriginal = row.content;
      getDb()
        .update(contentNodes)
        .set({
          content:
            row.content +
            "\n\n```ts\n// SHIKI_UI_TEST_FENCE\nconst answer: number = 42;\n```",
        })
        .where(eq(contentNodes.id, "guide-les-1-1"))
        .run();
    }
  } catch (e) {
    console.error("[lookatstudy] ui-test shiki seed failed:", e);
  }

  // v0.21 mermaid ELK:笔记理解区种一张 flowchart 图卡(ELK 生效断言的载体)。
  // 语法必须合法——否则触发修复回路(LLM 假 key,静默失败走源码 fallback)。
  try {
    getDb()
      .insert(canvasItems)
      .values({
        id: "ui-diagram-seed",
        nodeId: "guide-les-1-1",
        courseId: "seed-lookatstudy-guide",
        artifactType: "diagram",
        title: "UI test flowchart",
        data: JSON.stringify({
          artifactType: "diagram",
          title: "学习闭环",
          mermaid: "flowchart TD\n  学[学习] --> 练[练习]\n  练 --> 测[测验]\n  测 --> 复[复习]",
          diagramType: "flowchart",
        }),
      })
      .onConflictDoNothing()
      .run();
  } catch (e) {
    console.error("[lookatstudy] ui-test diagram seed failed:", e);
  }

  // ui-polish 批次 3b:再种一张远宽于卡片的图卡(图卡默认适屏 / 工具钮触屏命中区两条断言的载体)。
  // 三条并行链,最长路径 7 个节点——ELK 无论怎么排,自然宽度都远超右栏笔记区的卡片宽。
  // 画布按课程整体加载(切节点不重拉),所以必须在装载前种好,不能跑测到一半改库。
  try {
    const chain = (p: string) => Array.from({ length: 7 }, (_, i) => `${p}${i + 1}["${p}${i + 1} 步骤说明"]`).join(" --> ");
    getDb()
      .insert(canvasItems)
      .values({
        id: "ui-diagram-wide",
        nodeId: "guide-les-1-1",
        courseId: "seed-lookatstudy-guide",
        artifactType: "diagram",
        title: "UI test wide flowchart",
        data: JSON.stringify({
          artifactType: "diagram",
          title: "UI test wide flowchart",
          mermaid: ["flowchart LR", chain("A"), chain("B"), chain("C")].join("\n  "),
          diagramType: "flowchart",
        }),
      })
      .onConflictDoNothing()
      .run();
  } catch (e) {
    console.error("[lookatstudy] ui-test wide diagram seed failed:", e);
  }

  // 加载构建产物（不依赖 vite dev server，CI 友好）
  // v0.11 三档布局:ui-test 断言主体跑在 T1(三栏)——窗口默认 800 落在 T3 单栏,
  // 先拉宽再加载(渲染层初始化即测得 1280);末尾有专门的跨档行为测试。
  // 加载前只能用裸 setBounds——resizeViewport 要 executeJavaScript 轮询视口,
  // 对未加载任何页面的 webContents 在 44 上会永不 settle(run5/6/7 同点冻死)。
  win.setBounds({ width: 1280, height: 800 });
  await win.loadFile(join(PROJECT_ROOT, "dist/renderer/index.html"));

  // 等渲染层拉完数据 + React 渲染完。轮询所有关键 testid 都出现——
  // 不能只等容器，因为 souls/courses 是异步并行拉的，容器早出、内容晚出，会 race。
  // 课程空选启动:map-node-* 要等手动选课后才出现,初始等待只等三栏 + 课程列表(导入面板)。
  const waitRender = async (timeoutMs = 10000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    const checkAll = () =>
      jsTimeout(win.webContents, `
        document.querySelector('[data-testid="map-rail"]') !== null &&
        document.querySelector('[data-testid="chat-panel"]') !== null &&
        document.querySelector('[data-testid="notebook-panel"]') !== null &&
        document.querySelector('[data-testid="course-list"]') !== null
      `);
    while (Date.now() < deadline) {
      try {
        const ready = await checkAll();
        if (ready) return true;
      } catch {
        // 页面跳转中，忽略
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  };

  /** 模拟用户手动选课(空选启动后):点课程列表第一行 → 等地图节点渲染。reload 后复用。 */
  const selectFirstCourse = (): Promise<boolean> =>
    jsTimeout(win.webContents, `
      (async function() {
        var row = document.querySelector('[data-testid="course-list"] button');
        if (!row) return false;
        row.click();
        for (var i = 0; i < 40; i++) {
          await new Promise(function(r){ setTimeout(r, 250); });
          if (document.querySelectorAll('[data-testid^="map-node-"]').length >= 1) return true;
        }
        return false;
      })()
    `).catch(() => false);

  const rendered = await waitRender();
  results.push({
    name: "renderer mounted (map-rail + chat-panel + notebook-panel + course-list)",
    ok: rendered,
    detail: rendered ? "DOM testids present" : "timeout waiting for render",
  });

  if (!rendered) {
    // 渲染失败就早退，写文件让人看到原因
    const allOk = false;
    const report = { overall: allOk, results, timestamp: new Date().toISOString() };
    writeFileSync(join(process.cwd(), ".ui-test-result.json"), JSON.stringify(report, null, 2));
    console.error("UI_TEST_RESULT=" + JSON.stringify(report));
    process.exitCode = 1;
    return;
  }

  // T0 (课程空选启动): 不自动选课 —— 中栏选课引导空态 + 地图零节点 + 导入面板课程列表可见。
  const emptyStart = await jsTimeout(win.webContents, `
    (function() {
      var noCourse = document.querySelector('[data-testid="chat-no-course"]');
      var mapNodes = document.querySelectorAll('[data-testid^="map-node-"]').length;
      var courseList = document.querySelectorAll('[data-testid="course-list"] > *').length;
      return { noCourse: !!noCourse, mapNodes: mapNodes, courseRows: courseList };
    })()
  `);
  results.push({
    name: "startup: no course pre-selected (empty-state + zero map nodes + course list)",
    ok: emptyStart?.noCourse === true && emptyStart?.mapNodes === 0 && emptyStart?.courseRows >= 1,
    detail: emptyStart,
  });

  // T0a (伴学 v9 常驻): 无课程空态 creature 已在场且 rAF 循环活着——
  // transform 由 rAF 写入(左上角卡死 bug 的回归探针:effect 首跑时 ref 未挂,
  // deps 不变则 rAF 永不启动,creature 停在 DOM 默认 0,0)。
  // v13 空态的家=标题栏栖息地(左缘停靠退役):判据=在场+栖身标题栏带内。
  const emptyCreature = await jsTimeout(win.webContents, `
    (async function() {
      window.__cpErr = [];
      window.addEventListener("error", function(e) { window.__cpErr.push(String(e.message).slice(0, 200)); });
      function sample() {
        var el = document.querySelector('[data-testid="companion-creature"]');
        if (!el) return null;
        var t = el.style.transform || "";
        if (t.indexOf("translate3d(") !== 0) return null;
        var body = t.slice(12);
        var xs = body.slice(0, body.indexOf("px"));
        var rest = body.slice(body.indexOf("px") + 3);
        var ys = rest.slice(0, rest.indexOf("px"));
        var x = parseFloat(xs), y = parseFloat(ys);
        return (isNaN(x) || isNaN(y)) ? null : { x: x, y: y };
      }
      var hdr = document.querySelector("header.app-header");
      var hdrR = hdr ? hdr.getBoundingClientRect() : null;
      var zone = document.querySelector('[data-testid="companion-creature"]');
      var a = sample();
      await new Promise(function(r){ setTimeout(r, 1200); });
      var b = sample();
      return {
        a: a, b: b,
        moved: !!(a && b && (Math.abs(a.x-b.x) > 2 || Math.abs(a.y-b.y) > 2)),
        hdr: hdrR ? { top: Math.round(hdrR.top), bottom: Math.round(hdrR.bottom) } : null,
        zone: zone ? zone.dataset.zone : null,
      };
    })()
  `).catch(() => null);
  results.push({
    name: "companion v9: always-on at empty state (titlebar habitat, rAF loop alive)",
    // 首采样为 null 合法(设置异步加载完 creature 才首次渲染);
    // v13 判据=终态在场+栖身标题栏带内(zone=titlebar,y 在 header 带内)
    ok:
      !!emptyCreature?.b &&
      emptyCreature.hdr != null &&
      emptyCreature.b.y + 44 >= (emptyCreature.hdr.top ?? 0) - 8 &&
      emptyCreature.b.y <= (emptyCreature.hdr.bottom ?? 9999) + 8,
    detail: emptyCreature,
  });

  // T0b (手动选课): 点课程行 → 不跳界面地加载该课,自动切地图面板 + 节点渲染。
  const picked = await selectFirstCourse();
  results.push({
    name: "manual course select: course row click → map nodes rendered",
    ok: picked === true,
    detail: picked ? "map nodes present after click" : "map nodes never appeared",
  });

  // T1: soul-picker(教学人设药丸行)里应有 3 个内置 soul(direct/guide/practice)
  const optionCount = await jsTimeout(win.webContents, 
    `document.querySelectorAll('[data-testid^="soul-pill-"]').length`,
  );
  results.push({
    name: "soul-picker has 3 builtin souls (direct/guide/practice)",
    ok: typeof optionCount === "number" && optionCount === 3,
    detail: { optionCount },
  });

  // T2: map-rail 至少有 1 个视图切换项 + path overview 有节点
  const navNodeCount = await jsTimeout(win.webContents, 
    `document.querySelectorAll('[data-testid^="map-node-"]').length`,
  );
  results.push({
    name: "map-rail path overview has ≥1 node",
    ok: typeof navNodeCount === "number" && navNodeCount >= 1,
    detail: { navNodeCount },
  });

  // T2c (companion v3): 选课 + 默认开 → 单生物在场且在左栏原生物理世界(zone=rail)
  // v13 轮询:v12 召回制家=左栏,但岛注册/可见性到位前会短暂栖标题栏——
  // 轮询最多 4s 等他飞进左栏,容忍瞬态不误报
  const railProbe = await jsTimeout(win.webContents, `
    (async function() {
      function readPos() {
        var el = document.querySelector('[data-testid="companion-creature"]');
        if (!el) return null;
        var t = el.style.transform || "";
        if (t.indexOf("translate3d(") !== 0) return null;
        var body = t.slice(12);
        var xs = body.slice(0, body.indexOf("px"));
        var rest = body.slice(body.indexOf("px") + 3);
        var ys = rest.slice(0, rest.indexOf("px"));
        var x = parseFloat(xs), y = parseFloat(ys);
        return (isNaN(x) || isNaN(y)) ? null : { x: x, y: y };
      }
      for (var i = 0; i < 40; i++) {
        var el = document.querySelector('[data-testid="companion-creature"]');
        var zone = el ? el.dataset.zone : null;
        var pos = readPos();
        if ((zone === "rail" || zone === "chat" || zone === "notebook") && pos && pos.y > 60) {
          return { zone: zone, pos: pos };
        }
        await new Promise(function(r){ setTimeout(r, 100); });
      }
      var el2 = document.querySelector('[data-testid="companion-creature"]');
      return { zone: el2 ? el2.dataset.zone : null, pos: readPos() };
    })()
  `).catch(() => null);
  const railErrors = await win.webContents
    .executeJavaScript(`(window.__cpErr && window.__cpErr.slice(0, 5)) || []`)
    .catch(() => []);
  results.push({
    name: "companion v10: creature alive at course pick (roam pane, position written)",
    // v10 闲时=roam:栖身栏由时间桶决定(任意栏都合法),只要求在场+位置已写
    ok:
      !!railProbe?.pos &&
      railProbe.pos.y > 60 &&
      ["rail", "chat", "notebook"].includes(railProbe.zone ?? ""),
    detail: { zone: railProbe?.zone, pos: railProbe?.pos, errors: railErrors },
  });

  // T3: 三栏都在(chat-panel + notebook-panel + map-rail)
  const threePane = await jsTimeout(win.webContents, `
    document.querySelector('[data-testid="map-rail"]') !== null &&
    document.querySelector('[data-testid="chat-panel"]') !== null &&
    document.querySelector('[data-testid="notebook-panel"]') !== null
  `);
  results.push({
    name: "three-pane layout rendered (nav + chat + artifact)",
    ok: threePane === true,
  });

  // T4: streak badge 渲染（说明 getStreak IPC roundtrip 成功）
  const streakPresent = await jsTimeout(win.webContents, 
    `document.querySelector('[data-testid="streak-badge"]') !== null`,
  );
  results.push({
    name: "streak badge rendered (getStreak IPC OK)",
    ok: streakPresent === true,
  });

  // T4a (P4 能力感): 等级徽章 + freeze 徽章(庆祝粒子层 CelebrationLayer 由 motion-infra 套件覆盖)
  const competenceBadges = await jsTimeout(win.webContents, `
    (function() {
      var lvl = document.querySelector('[data-testid="level-badge"]');
      var frz = document.querySelector('[data-testid="freeze-badge"]');
      return {
        levelBadge: !!lvl,
        levelText: lvl ? (lvl.textContent || "").trim() : null,
        freezeBadge: !!frz,
      };
    })()
  `);
  results.push({
    name: "level badge + freeze badge rendered (P4 competence)",
    ok: competenceBadges?.levelBadge === true && competenceBadges?.freezeBadge === true,
    detail: competenceBadges,
  });

  // T4b (P2.3 待复习顶出): 播的逾期 srs 项 → map-review-badge 显示待复习数。
  // 等 due 数据 + panel 切换(courseId useEffect → setPanel("map"))异步完成。
  await new Promise((r) => setTimeout(r, 800));
  const dueBadge = await jsTimeout(win.webContents, `
    (function() {
      var b = document.querySelector('[data-testid="map-review-badge"]');
      return { present: !!b, text: b ? (b.textContent || "").trim() : null };
    })()
  `);
  results.push({
    name: "due-review surfacing: overdue item → map-review badge (P2.3)",
    ok: dueBadge?.present === true,
    detail: dueBadge,
  });

  // T4c (P2.4 交错复习): 打开复习抽屉 → 交错复习按钮在;然后关掉抽屉不影响后续。
  const interleave = await jsTimeout(win.webContents, `
    (async function() {
      var badge = document.querySelector('[data-testid="map-review-badge"]');
      if (!badge) return { ok: false, reason: "no badge" };
      badge.click();
      await new Promise(function(r){ setTimeout(r, 400); });
      var panel = document.querySelector('[data-testid="review-panel"]');
      var interleaveBtn = document.querySelector('[data-testid="review-interleave"]');
      var close = document.querySelector('[data-testid="review-close"]');
      if (close) close.click();
      await new Promise(function(r){ setTimeout(r, 150); });
      return { ok: !!panel && !!interleaveBtn, panel: !!panel, interleave: !!interleaveBtn };
    })()
  `);
  results.push({
    name: "interleaved review: drawer opens + interleave entry present (P2.4)",
    ok: interleave?.ok === true,
    detail: interleave,
  });

  // T4d (v0.39 复习会话): 抽屉点逾期课 → 开 kind=review 会话线程。
  // LLM 回复不进断言——只守脚手架:抽屉关/复习线程 tab 就位(流式中=spinner,静止=复习徽标)/
  // 开场消息按 key 在场门控(ready→发,short label;keyless→不发,线程仍在)/输入卡在场。
  // 结束后清掉 review 线程,把「选中节点→空会话」的前置还给后面的空态测试。
  const reviewSession = await jsTimeout(win.webContents, `
    (async function() {
      var badge = document.querySelector('[data-testid="map-review-badge"]');
      if (!badge) return { ok: false, reason: "no badge" };
      badge.click();
      await new Promise(function(r){ setTimeout(r, 400); });
      var chip = document.querySelector('[data-testid^="review-overdue-"]') ||
                 document.querySelector('[data-testid^="review-lesson-"]');
      if (!chip) return { ok: false, reason: "no overdue chip / lesson button" };
      chip.click();
      await new Promise(function(r){ setTimeout(r, 1200); });
      var drawerGone = !document.querySelector('[data-testid="review-drawer"]');
      var tab = document.querySelector('[data-testid^="thread-review-"]') ||
                document.querySelector('[data-testid^="thread-streaming-"]');
      var kickoffMsgs = Array.prototype.filter.call(
        document.querySelectorAll('[data-testid="msg-user"]'),
        function(m){ return (m.textContent || "").indexOf("复习") >= 0; }
      );
      var composer = !!document.querySelector('[data-testid="composer-card"], [data-testid="composer"]');
      var ready = false;
      try { ready = !!(await window.api.isAgentReady()).ready; } catch (e) {}
      var kickoffOk = ready ? kickoffMsgs.length > 0 : kickoffMsgs.length === 0;
      // 清理:删掉全部 review 线程(不污染后续空态测试的前置),再点另一颗可用球
      // 驱动 useThreads 重载——列表/activeId 从 DB 重建,删除即时生效。
      var cleaned = 0;
      try {
        var courses = await window.api.listCourses();
        for (var i = 0; i < courses.length; i++) {
          var ths = await window.api.threadList(courses[i].id, "active");
          for (var j = 0; j < ths.length; j++) {
            if (ths[j].kind === "review") { await window.api.threadDelete(ths[j].id); cleaned++; }
          }
        }
      } catch (e) {}
      try {
        // 点「另一颗」可用球(当前选中的就是刚复习的课,同值不触发 reload):
        // 从尾往前找第一颗 enabled 的球。
        var nodes = document.querySelectorAll('[data-testid^="map-node-"]');
        for (var k = nodes.length - 1; k >= 0; k--) {
          if (!nodes[k].disabled) { nodes[k].click(); break; }
        }
        await new Promise(function(r){ setTimeout(r, 400); });
      } catch (e) {}
      return {
        ok: drawerGone && !!tab && kickoffOk && composer,
        drawerGone: drawerGone, tab: !!tab, ready: ready,
        kickoffCount: kickoffMsgs.length, composer: composer, cleaned: cleaned,
      };
    })()
  `);
  results.push({
    name: "review session: drawer pick → kind=review thread (badge/spinner) + gated kickoff + composer (v0.39)",
    ok: reviewSession?.ok === true,
    detail: reviewSession,
  });

  // T_nextlabel: 节点名牌仅选中态显示(干净地图原则);首可学不再常显 label,
  // 节点名靠 hover GlobalTooltip(data-tooltip)。验证 map-next-label 不存在。
  const nextLabel = await jsTimeout(win.webContents, 
    `document.querySelector('[data-testid="map-next-label"]') !== null`,
  );
  results.push({
    name: "node label only on selected; first-available does NOT pin a label (clean map)",
    ok: nextLabel === false,
  });

  // T5: 点击一个未锁的 map-node → 触发 markNodeAttempted → 联动右栏
  let clickResult: { clicked?: boolean; totalBtns?: number; enabledCount?: number; error?: string } = {};
  try {
    clickResult = await jsTimeout(win.webContents, `
      (function() {
        try {
          var btns = document.querySelectorAll('[data-testid^="map-node-"]');
          var arr = [];
          for (var i = 0; i < btns.length; i++) arr.push(btns[i]);
          var enabled = arr.filter(function(b){ return !b.disabled; });
          for (var j = 0; j < enabled.length; j++) {
            enabled[j].click();
            return { clicked: true, totalBtns: btns.length, enabledCount: enabled.length };
          }
          return { clicked: false, totalBtns: btns.length, enabledCount: enabled.length };
        } catch (e) {
          return { error: String(e) };
        }
      })()
    `);
  } catch (e) {
    clickResult = { error: String(e) };
  }
  results.push({
    name: "clicked an unlocked map-node (markNodeAttempted IPC)",
    ok: clickResult?.clicked === true,
    detail: clickResult,
  });

  // T6: 点 soul 药丸 → setActiveSoul IPC roundtrip(点按钮触发 onClick)
  const soulSelect = await jsTimeout(win.webContents, `
    (function() {
      const pill = document.querySelector('[data-testid="soul-pill-direct"]');
      if (!pill) return { ok: false, reason: "soul-pill not found" };
      pill.click();
      return { ok: true, value: "direct" };
    })()
  `);
  await new Promise((r) => setTimeout(r, 300));
  results.push({
    name: "soul select change triggers setActiveSoul",
    ok: soulSelect?.ok === true && soulSelect?.value === "direct",
    detail: soulSelect,
  });

  // T7 (M2): isAgentReady 在未配 key 时返回 ready:false（渲染层只见布尔，不见 key）
  const readyState = await jsTimeout(win.webContents, 
    `window.api.isAgentReady()`,
  );
  results.push({
    name: "isAgentReady returns valid state (ready boolean + provider + model)",
    ok: typeof readyState?.ready === "boolean" && typeof readyState?.provider === "string",
    detail: readyState,
  });

  // T8 (M2): proposal IPC 完整回路 —— listPending（应含 1 条 seed）
  //   → reject → listPending（应空）。验证 M2 接线 + proposal-service 真生效。
  const proposalRoundtrip = await jsTimeout(win.webContents, `
    (async function() {
      try {
        const before = await window.api.listPendingProposals();
        if (before.length === 0) return { ok: false, reason: "no seed proposal found" };
        // 拒绝所有 pending proposals（测试环境可能有之前运行残留的）
        for (const p of before) {
          await window.api.rejectProposal(p.id);
        }
        const after = await window.api.listPendingProposals();
        return {
          ok: after.length === 0,
          beforeCount: before.length,
          afterCount: after.length,
        };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "proposal list→reject→empty roundtrip (M2 wiring)",
    ok: proposalRoundtrip?.ok === true,
    detail: proposalRoundtrip,
  });

  // T8u (v0.41 撤销): proposal:undo IPC 完整回路 —— 已应用的 mark_mastered 提议
  //   → undo → undoneAt 落地 + canUndo=false + progress 恢复到应用前 + 双重 undo 被拒。
  // seed 放这里紧前:早期的 map-click 测试会 markNodeAttempted 把节点写回
  // in_progress,seed 若在启动期做, mastered 状态活不到本断言。
  let undoSeed: { id: string; beforeStatus: string | null } | null = null;
  try {
    const beforeRow = getDb().select().from(progressTable).where(eq(progressTable.nodeId, "guide-les-1-1")).get();
    const pu = createProposal(getDb(), {
      nodeId: "guide-les-1-1",
      operations: [{ type: "mark_mastered", nodeId: "guide-les-1-1" }],
      rationale: "UI test undo seed",
    });
    applyProposalForSeed(getDb(), pu.id);
    undoSeed = { id: pu.id, beforeStatus: beforeRow?.status ?? null };
  } catch (e) {
    console.error("[lookatstudy] ui-test undo seed failed:", e);
  }
  let undoRoundtrip: { ok?: boolean; error?: string; [k: string]: unknown } = {};
  if (undoSeed) {
    undoRoundtrip = (await jsTimeout(win.webContents, `
      (async function() {
        try {
          const mastered = await window.api.getProgress("guide-les-1-1");
          if (!mastered || mastered.status !== "mastered") {
            return { ok: false, error: "seed not mastered", status: mastered && mastered.status };
          }
          const r = await window.api.undoProposal(${JSON.stringify(undoSeed.id)});
          const restored = await window.api.getProgress("guide-les-1-1");
          const beforeStatus = ${JSON.stringify(undoSeed.beforeStatus)};
          const restoredOk = beforeStatus === null
            ? restored === null || restored === undefined
            : !!restored && restored.status === beforeStatus;
          let doubleRejected = false;
          try { await window.api.undoProposal(${JSON.stringify(undoSeed.id)}); }
          catch (e) { doubleRejected = true; }
          return {
            ok: !!r.proposal.undoneAt && r.proposal.canUndo === false && restoredOk && doubleRejected,
            undoneAt: !!r.proposal.undoneAt,
            canUndo: r.proposal.canUndo,
            restoredStatus: restored ? restored.status : null,
            beforeStatus: beforeStatus,
            restoredCount: r.restoredCount,
            conflicts: r.conflicts,
            doubleRejected: doubleRejected,
          };
        } catch (e) {
          return { ok: false, error: String(e) };
        }
      })()
    `)) ?? {};
  } else {
    undoRoundtrip = { ok: false, error: "undo seed missing" };
  }
  results.push({
    name: "proposal undo: applied → IPC undo → state restored + double-undo rejected (v0.41)",
    ok: undoRoundtrip?.ok === true,
    detail: undoRoundtrip,
  });

  // T8a (v0.2 三栏): chat-stream + composer 都在(中栏完整)
  const midPane = await jsTimeout(win.webContents, `
    (function() {
      const stream = document.querySelector('[data-testid="chat-stream"]');
      const composer = document.querySelector('[data-testid="composer"], [data-testid="composer-nokey"]');
      return {
        chatStream: !!stream,
        composer: !!composer,
      };
    })()
  `);
  results.push({
    name: "mid-pane: chat-stream + composer rendered",
    ok: midPane?.chatStream && midPane?.composer,
    detail: midPane,
  });

  // T8b (v0.4 联动): map-node 点击 → ThreadSwitcher 焦点节点 + thread 创建/切换
  const linkage = await jsTimeout(win.webContents, `
    (async function() {
      try {
        const btns = document.querySelectorAll('[data-testid^="map-node-"]');
        let clicked = null;
        for (const b of btns) {
          if (!b.disabled) { b.click(); clicked = b.getAttribute('data-testid'); break; }
        }
        if (!clicked) return { ok: false, reason: "no enabled map-node" };
        await new Promise(r => setTimeout(r, 600));
        // v0.4: ThreadSwitcher 存在(有 thread 显示 tabs,无 thread 显示 empty 提示)
        const switcherEl = document.querySelector('[data-testid="thread-switcher"], [data-testid="thread-switcher-empty"]');
        const tabCount = document.querySelectorAll('[data-testid^="thread-tab-"]').length;
        return {
          ok: !!switcherEl,
          clicked,
          tabCount,
          hasEmpty: !!document.querySelector('[data-testid="thread-switcher-empty"]'),
        };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "map-node click → ThreadSwitcher shows focus node (联动)",
    ok: linkage?.ok === true,
    detail: linkage,
  });

  // T8c2 (companion v3): 聚焦输入框 → 单生物飞来中栏(data-zone=chat)
  // + 逐键反应(Bongo Cat 式):合成 keydown → 机体进入 cp-pose-typing。
  // 必须在 keyless 冷启动之前跑(keyless 时 composer 是无 key 卡,没有 textarea)。
  // headless 窗口可能没有 OS 焦点:Chromium 对失焦文档不派发真实 focus 事件
  // (element.focus() 只改 activeElement)——先 win.focus() 给焦点,真实链路才走得到。
  win.focus();
  win.webContents.focus();
  const chatZoneTyping = await win.webContents
    .executeJavaScript(
      `
    (async function() {
      var input = document.querySelector('[data-testid="chat-input"]');
      if (!input) return { ok: false, err: "no-input" };
      var dis = input.disabled;
      input.focus();
      var ae = document.activeElement === input;
      var hf = document.hasFocus();
      var samples = [];
      for (var i = 0; i < 12; i++) {
        await new Promise(function(r) { setTimeout(r, 100); });
        var c = document.querySelector('[data-testid="companion-creature"]');
        samples.push(c ? c.dataset.zone : "none");
        if (c && c.dataset.zone === "chat") break;
      }
      var c = document.querySelector('[data-testid="companion-creature"]');
      var zone = c ? c.dataset.zone : null;
      // 等跨栏飞行姿势窗(~950ms)结束再敲键:cp-pose-flying 压过 typing;
      // v10 roam 时间桶可能恰好又起一段跨栏飞行(2026-08-22 实测 3/3 偶发),
      // 重试敲键直到姿势窗落地(上限 ~5s,防死等,仍要求真实观察到 typing)
      var cls = '';
      for (var k = 0; k < 10; k++) {
        await new Promise(function(r) { setTimeout(r, 300); });
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
        await new Promise(function(r) { setTimeout(r, 200); });
        var m = document.querySelector('[data-testid="companion-mascot"]');
        cls = m ? String(m.getAttribute('class')) : '';
        if (cls.indexOf('cp-pose-typing') >= 0) break;
      }
      // 释放聚焦闩(blur 事件在无 OS 焦点的 headless 下可能不派发,事件兜底)
      input.blur();
      window.dispatchEvent(new CustomEvent("companion-zone-focus", { detail: false }));
      return { ok: zone === "chat" && cls.indexOf('cp-pose-typing') >= 0, zone: zone, disabled: dis, focused: ae, hasFocus: hf, samples: samples.join(","), cls: cls.slice(0, 90) };
    })()
  `,
    )
    .catch(() => null);
  results.push({
    name: "companion v3: composer focus flies creature to chat zone + Bongo-Cat typing reaction",
    ok: chatZoneTyping?.ok === true,
    detail: chatZoneTyping,
  });

  // T8d (P1 启动沉浸): 选中节点后,空会话显示问候 + 开始学习按钮(agentReady=true 路径)
  const startState = await jsTimeout(win.webContents, `
    (function() {
      var empty = document.querySelector('[data-testid="chat-empty-state"]');
      var txt = empty ? (empty.textContent || "") : "";
      return {
        hasEmpty: !!empty,
        hasGreeting: /👋/.test(txt),
        hasStartBtn: document.querySelector('[data-testid="start-learning-btn"]') !== null,
      };
    })()
  `);
  results.push({
    name: "empty state shows greeting + start-learning button (P1.2/P1.4)",
    ok: startState?.hasEmpty === true && startState?.hasStartBtn === true,
    detail: startState,
  });

  // T8f (companion v3): 学习中(节点已选中) → 单生物仍在场(单例连续体,不论在哪
  // 个世界都不消失;此刻默认在左栏老家)
  const notebookCompanion = await jsTimeout(win.webContents, 
    `document.querySelector('[data-testid="companion-creature"]') !== null`,
  );
  results.push({
    name: "companion v3: single creature persists while node selected",
    ok: notebookCompanion === true,
  });

  // ---- M0 spike(CompanionBot Lab,.goal/SPEC.md):外部角色包三档对照实验页 ----
  // hash 门控懒挂载 + 三 bot 渲染 + 键击切帧(sticker src 变化)+ 庆祝总线驱动 happy。
  // 结束时退出 lab(fixed 覆盖层不挡后续断言的点击)。与 CompanionCreature 零耦合:
  // 既有 companion v* 断言(含上面这条)全部照常通过即零回归的证据。
  const botLab = await jsTimeout(win.webContents, `
    (async function() {
      try {
        location.hash = "#companion-bot-lab";
        var root = null;
        for (var i = 0; i < 40; i++) {
          await new Promise(function(r){ setTimeout(r, 100); });
          root = document.querySelector('[data-companion-bot-lab]');
          if (root) break;
        }
        if (!root) return { mounted: false };
        // 异步样例 art 就绪前 lab 只渲染空壳(buildSampleArt rAF/异步)——轮询等 bots,
        // 防启动期 IPC 抖动把"root 先于 art"的竞态翻成假红
        var bots0 = root.querySelectorAll('[data-companion-bot]');
        for (var w = 0; w < 50 && bots0.length < 3; w++) {
          await new Promise(function(r) { setTimeout(r, 100); });
          bots0 = root.querySelectorAll('[data-companion-bot]');
        }
        var bots = root.querySelectorAll('[data-companion-bot]');
        var stickerBox = root.querySelector('[data-companion-bot="bongo"]');
        var sticker = stickerBox ? stickerBox.querySelector('img') : null;
        if (!sticker) return { mounted: true, bots: bots.length, error: "no-sticker-img" };
        var before = sticker.getAttribute('src');
        // 轮询等状态机切帧:期间持续补发键击(重置 180ms 驻留窗),慢时钟下必可捕获
        var mid = before, midState = 'idle', midBox = stickerBox;
        for (var k = 0; k < 12; k++) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }));
          await new Promise(function(r){ setTimeout(r, 100); });
          midBox = root.querySelector('[data-companion-bot="bongo"]');
          mid = midBox.querySelector('img').getAttribute('src');
          midState = midBox.getAttribute('data-bot-state');
          if (midState !== 'idle' && mid !== before) break;
        }
        var celebrateBtn = document.querySelector('[data-testid="bot-lab-celebrate"]');
        if (celebrateBtn) celebrateBtn.click();
        await new Promise(function(r){ setTimeout(r, 150); });
        var happyState = root.querySelector('[data-companion-bot="bongo"]').getAttribute('data-bot-state');
        var unmounted = false;
        location.hash = "";
        for (var j = 0; j < 20; j++) {
          await new Promise(function(r){ setTimeout(r, 100); });
          if (!document.querySelector('[data-companion-bot-lab]')) { unmounted = true; break; }
        }
        return { mounted: true, bots: bots.length, changed: before !== mid, midState: midState, happyState: happyState, unmounted: unmounted };
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  results.push({
    name: "companion-bot M0: lab mounts (3 tiers) + keystroke swaps frame",
    ok: botLab?.mounted === true && botLab?.bots === 3 && botLab?.changed === true,
    detail: botLab,
  });
  results.push({
    name: "companion-bot M0: celebration bus drives happy + lab closes clean",
    ok: botLab?.happyState === "happy" && botLab?.unmounted === true,
    detail: botLab,
  });

  // T8e (按钮消息展示): 点「开始学习」→ 乐观 user 气泡立刻出现且只显示短动作标签,
  // 发给 LLM 的完整开场提示词不出现在 DOM(防"按钮 prompt 裸奔"回归)。
  // 断言完立即停流(chat-stop),避免 LLM 流式阻塞后续测试的节点切换。
  const actionDisplay = await jsTimeout(win.webContents, `
    (async function() {
      try {
        var btn = document.querySelector('[data-testid="start-learning-btn"]');
        if (!btn) return { btn: false };
        btn.click();
        var userMsg = null;
        for (var i = 0; i < 20; i++) {
          await new Promise(function(r){ setTimeout(r, 100); });
          userMsg = document.querySelector('[data-testid="msg-user"]');
          if (userMsg) break;
        }
        if (!userMsg) return { btn: true, error: "no-user-bubble" };
        var txt = userMsg.textContent || "";
        var hasLabel = txt.indexOf("开始学习") !== -1 && txt.length < 60;
        var leakedPrompt = document.body.textContent.indexOf("把我勾住是唯一目标") !== -1;
        var stop = document.querySelector('[data-testid="chat-stop"]');
        if (stop) stop.click();
        for (var j = 0; j < 30; j++) {
          await new Promise(function(r){ setTimeout(r, 200); });
          if (!document.querySelector('[data-testid="chat-stop"]')) break;
        }
        return { btn: true, bubbleText: txt.slice(0, 40), hasLabel: hasLabel, leakedPrompt: leakedPrompt, stopped: !document.querySelector('[data-testid="chat-stop"]') };
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  results.push({
    name: "start-learning click: bubble shows short action label, full prompt never rendered",
    ok: actionDisplay?.btn === true && actionDisplay?.hasLabel === true && actionDisplay?.leakedPrompt === false,
    detail: actionDisplay,
  });

  // T8e 留下了带消息的 thread,而后段 T20(keyless 冷启动)依赖"空会话空态"才能见
  // keyless-card。清掉全部 threads + messages 还原现场(临时测试库,无真数据风险)。
  try {
    const db = getDb();
    db.delete(chatMessages).run();
    db.delete(threadsTable).run();
  } catch {
    /* 尽力而为:清理失败不阻塞后续测试 */
  }

  // T-SHIKI (v0.21): 讲解区代码围栏 → shiki 高亮节点(.shiki)+ 双主题 CSS 翻转
  // (同一 DOM 切 html.light 只换 computed color——零重渲染零闪烁的机制证明)。
  // 断言后恢复注入前的原文(共享现场纪律)。
  let shikiRes: { ok?: boolean; [k: string]: unknown } = {};
  try {
    shikiRes = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        // 讲解 tab 是第一个 tab 按钮(前面步骤可能把面板停在其他 tab)
        var tabs = document.querySelectorAll('[data-testid="notebook-tabs"] button');
        if (tabs.length && tabs[0]) tabs[0].click();
        for (var i = 0; i < 60; i++) {
          await sleep(250);
          if (document.querySelector('[data-testid="notebook-panel"] .md-shiki pre.shiki')) break;
        }
        var pre = document.querySelector('[data-testid="notebook-panel"] .md-shiki pre.shiki');
        if (!pre) return { ok: false, why: "no shiki node" };
        // 挑一个双主题不同色的 token(github 系注释灰两主题同值,不能用它验翻转)
        var span = null, inlineC = "", lightC = "";
        var spans = pre.querySelectorAll('span[style*="color"]');
        for (var s = 0; s < spans.length; s++) {
          var m = /color:\\s*(#[0-9a-fA-F]{6}).*--shiki-light:\\s*(#[0-9a-fA-F]{6})/.exec(spans[s].getAttribute('style') || "");
          if (m && m[1].toLowerCase() !== m[2].toLowerCase()) { span = spans[s]; inlineC = m[1]; lightC = m[2]; break; }
        }
        if (!span) return { ok: false, why: "no dual-color token span" };
        // headless 默认亮色主题(app auto→light):先读亮色,摘类测暗色,再还原
        var hadLight = document.documentElement.classList.contains('light');
        var light = getComputedStyle(span).color;
        document.documentElement.classList.remove('light');
        window.dispatchEvent(new CustomEvent('theme-changed'));
        await sleep(200);
        var dark = getComputedStyle(span).color;
        if (hadLight) {
          document.documentElement.classList.add('light');
          window.dispatchEvent(new CustomEvent('theme-changed'));
        }
        return { ok: dark !== light, dark: dark, light: light, inline: inlineC, lightVar: lightC };
      })()
    `).catch(() => ({}));
  } catch (e) {
    shikiRes = { ok: false, error: String(e) };
  }
  try {
    if (shikiSeedOriginal != null) {
      getDb()
        .update(contentNodes)
        .set({ content: shikiSeedOriginal })
        .where(eq(contentNodes.id, "guide-les-1-1"))
        .run();
      shikiSeedOriginal = null;
    }
  } catch {
    /* 尽力而为 */
  }
  results.push({
    name: "shiki: notebook code fence highlighted + dual-theme CSS flip",
    ok: shikiRes?.ok === true,
    detail: shikiRes,
  });

  // T-MINDMAP:v0.26 已整体移除 markmap(产物系统的 LLM 概念图覆盖其场景)——
  // 守卫:Brain 按钮与脑图视图都不再存在(接线删干净,误留入口会打到死组件)。
  const brainGone = await win.webContents
    .executeJavaScript(
      `document.querySelector('[data-testid="node-content-mindmap"]') === null && document.querySelector('[data-testid="mindmap-view"]') === null`,
    )
    .catch(() => null);
  results.push({
    name: "markmap removed: brain button + mindmap view absent",
    ok: brainGone === true,
    detail: { gone: brainGone },
  });

  // T-MERMAID-ELK (v0.21): 笔记理解区的 flowchart 图卡 → 渲染成 SVG + ELK 布局
  // 真实生效。生效判据 = mermaid 的兜底 warn 缺席:flowchart-elk 请求 'elk' 布局
  // 而注册表没有时,mermaid 会 console.warn("flowchart-elk was moved…") 并退
  // dagre——挂 warn 探针再开笔记 tab,探针没捕到该 warn 即 ELK 真接管。
  let mermaidElkRes: { ok?: boolean; [k: string]: unknown } = {};
  try {
    mermaidElkRes = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        // 先挂 warn 探针(渲染发生在图卡 mount,必须先于 tab 点击)
        var warned = [];
        var ow = console.warn;
        console.warn = function() {
          for (var i = 0; i < arguments.length; i++) warned.push(String(arguments[i]));
          return ow.apply(console, arguments);
        };
        try {
          var tabs = document.querySelectorAll('[data-testid="notebook-tabs"] button');
          if (tabs.length > 1 && tabs[1]) tabs[1].click(); // 笔记 tab(理解区所在)
          var svg = null;
          for (var i = 0; i < 60; i++) {
            await sleep(250);
            svg = document.querySelector('[data-testid="notebook-panel"] [data-testid="mermaid-svg"]');
            if (svg) break;
          }
          if (!svg) return { ok: false, why: "mermaid svg 未渲染" };
          var fallbackPre = document.querySelector('[data-testid="artifact-mermaid"] pre');
          var elkWarn = warned.filter(function(w){ return w.indexOf("flowchart-elk was moved") >= 0; });
          return { ok: elkWarn.length === 0 && !fallbackPre, elkFallbackWarn: elkWarn.length, warnedCount: warned.length, hasFallback: !!fallbackPre };
        } finally {
          console.warn = ow;
          var back = document.querySelectorAll('[data-testid="notebook-tabs"] button');
          if (back.length && back[0]) back[0].click(); // 回讲解 tab,还原现场
        }
      })()
    `).catch(() => ({}));
  } catch (e) {
    mermaidElkRes = { ok: false, error: String(e) };
  }
  results.push({
    name: "mermaid ELK: flowchart card renders + elk layout engaged (no dagre-fallback warn)",
    ok: mermaidElkRes?.ok === true,
    detail: mermaidElkRes,
  });

  // T-ASR (v0.14 听写,飞书式): mic 点击切语音模式 → 按住说话(dispatch 原生
  // pointerdown/up,React 根委托可收到)→ 录音浮层 → 松开 → 转录 → 复查浮层
  // (可编辑 textarea)/错误浮层。双分支:本机已下 Whisper → 复查浮层出现(假设备
  // 蜂鸣,文本内容不校验,可能为空或触发 no-speech 错误浮层);无模型环境(CI)
  // → model-missing → 错误浮层出现(降级断言)。收尾:切回键盘并断言输入框复位。
  let asrInput: { branch?: string; ok?: boolean; error?: string; [k: string]: unknown } = {};
  try {
    // v0.20 加续录环节(issue #20)后单次 JS 要跑两轮"录音→转录",30s 默认帽会误杀——放宽到 120s
    asrInput = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        function q(sel){ return document.querySelector(sel); }
        function dispatch(el, type) {
          el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true }));
        }
        async function backToKeyboard() {
          var kb = q('[data-testid="voice-keyboard-toggle"]');
          if (kb) kb.click();
          await sleep(300);
          return !!q('[data-testid="chat-input"]');
        }
        try {
          var mic = q('[data-testid="composer-mic"]');
          if (!mic) return { ok: false, error: "no mic button" };
          var status = await window.api.getSpeechModelStatus();
          var whisper = (status || []).filter(function(s){ return s.id === "asr-whisper-turbo" || s.id === "asr-whisper-small"; });
          var modelReady = whisper.some(function(s){ return s.state === "ready"; });
          mic.click(); // → 语音模式:整卡换成「按住说话」大按钮
          var hold = null;
          for (var j = 0; j < 20; j++) { await sleep(250); hold = q('[data-testid="voice-hold-btn"]'); if (hold) break; }
          if (!hold) return { ok: false, error: "voice mode never appeared" };
          dispatch(hold, "pointerdown"); // 按住 → 起录
          var rec = null;
          for (var j2 = 0; j2 < 24; j2++) { await sleep(250); rec = q('[data-testid="voice-panel-recording"]'); if (rec) break; }
          if (!rec) {
            var err0 = q('[data-testid="voice-panel-error"]');
            dispatch(hold, "pointerup");
            if (err0) return { ok: true, branch: "mic-unavailable", back: await backToKeyboard() };
            return { ok: false, error: "recording panel never appeared" };
          }
          await sleep(700); // 让假设备音频攒一小段
          var active = q('[data-testid="voice-hold-btn-active"]') || hold;
          dispatch(active, "pointerup"); // 松开 → 停录转录
          if (!modelReady) {
            for (var i = 0; i < 40; i++) {
              await sleep(250);
              if (q('[data-testid="voice-panel-error"]')) {
                return { ok: true, branch: "model-missing", back: await backToKeyboard() };
              }
            }
            return { ok: false, error: "error panel never appeared after model-missing transcribe" };
          }
          // 有模型:等复查浮层(假设备蜂鸣内容不校验)或错误浮层(no-speech 判空等仍是有效闭环)
          for (var m = 0; m < 120; m++) {
            await sleep(500);
            var panel = q('[data-testid="voice-panel-review"]');
            if (panel) {
              var ta = q('[data-testid="voice-result-text"]');
              // v0.20 续录(issue #20):复查浮层「继续说」按住 → recording 浮层 →
              // window 释放(按钮随视图切换卸载,释放监听在 ChatComposer 挂 window)→
              // 复查文本只增不减(追加不截断);续录段失败 → 错误浮层「重试」保留旧文本
              var firstText = ta && ta.value ? ta.value : "";
              var cont = q('[data-testid="voice-continue-btn"]');
              if (!cont) return { ok: false, error: "no continue button", branch: "ready" };
              dispatch(cont, "pointerdown");
              var rec2 = null;
              for (var c1 = 0; c1 < 24; c1++) { await sleep(250); rec2 = q('[data-testid="voice-panel-recording"]'); if (rec2) break; }
              if (!rec2) {
                window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
                return { ok: false, error: "continue recording never appeared", branch: "ready+continue" };
              }
              await sleep(700); // 假设备再攒一小段(与首段同节奏,再释放)
              window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
              for (var c2 = 0; c2 < 120; c2++) {
                await sleep(500);
                var panel2 = q('[data-testid="voice-panel-review"]');
                if (panel2) {
                  var ta2 = q('[data-testid="voice-result-text"]');
                  var txt2 = ta2 && ta2.value ? ta2.value : "";
                  if (!txt2.startsWith(firstText)) {
                    return { ok: false, error: "continue clobbered text", first: firstText.length, after: txt2.length, branch: "ready+continue" };
                  }
                  return { ok: true, branch: "ready+continue", len: txt2.length, back: await backToKeyboard() };
                }
                var errp = q('[data-testid="voice-panel-error"]');
                if (errp) {
                  var retryBtn = q('[data-testid="voice-error-retry"]');
                  if (retryBtn) retryBtn.click();
                  await sleep(400);
                  var panel3 = q('[data-testid="voice-panel-review"]');
                  var ta3 = q('[data-testid="voice-result-text"]');
                  var txt3 = ta3 && ta3.value ? ta3.value : "";
                  return {
                    ok: !!panel3 && txt3.startsWith(firstText),
                    branch: "ready+continue-error",
                    len: txt3.length,
                    back: await backToKeyboard(),
                  };
                }
              }
              return { ok: false, error: "continue review never settled", branch: "ready+continue" };
            }
            if (q('[data-testid="voice-panel-error"]')) {
              return { ok: true, branch: "ready-error", back: await backToKeyboard() };
            }
          }
          return { ok: false, error: "review panel never settled", branch: "ready" };
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `, 120_000);
  } catch (e) {
    asrInput = { error: String(e) };
  }
  results.push({
    name: "asr dictation: voice mode → hold → release → review/error panel → continue-say append → back to keyboard (fake device)",
    ok: asrInput?.ok === true,
    detail: asrInput,
  });

  // T-VOICE-SETTINGS (v0.15): 语音模型区 —— 按钮组(朗读 Edge/本地/自定义,听写 本地/自定义)+
  // whisper 模型下拉 + 讲解 tab 🔊(provider 下拉已退役;新库无 azure/groq 旧值 pill)。
  let voiceSettings: { ok?: boolean; error?: string; [k: string]: unknown } = {};
  try {
    voiceSettings = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        function q(sel){ return document.querySelector(sel); }
        function qAll(sel){ return Array.prototype.slice.call(document.querySelectorAll(sel)); }
        try {
          // 讲解 🔊(笔记本默认在讲解 tab;宽窗三栏在位)
          var speakBtn = null;
          for (var w = 0; w < 10; w++) { speakBtn = q('[data-testid="node-content-speak"]'); if (speakBtn) break; await sleep(300); }
          var notebookSpeak = !!speakBtn;
          // 打开设置(header 齿轮,与 T8c 同入口)
          var gearBtn = q('[data-testid="header-settings"]');
          if (!gearBtn) return { ok: false, error: "no header-settings button", notebookSpeak: notebookSpeak };
          gearBtn.click();
          var speech = null;
          for (var i = 0; i < 20; i++) { await sleep(300); speech = q('[data-testid="settings-speech"]'); if (speech) break; }
          if (!speech) return { ok: false, error: "settings speech group missing", notebookSpeak: notebookSpeak };
          speech.scrollIntoView({ block: "center" });
          await sleep(200);
          var has = function(id){ var el = q('[data-testid="' + id + '"]'); return !!el; };
          var r = {
            notebookSpeak: notebookSpeak,
            ttsEdge: has("tts-engine-edge"), ttsLocal: has("tts-engine-local"), ttsCustom: has("tts-engine-custom"), ttsSystem: has("tts-engine-system"),
            asrLocal: has("asr-engine-local"), asrCustom: has("asr-engine-custom"),
            asrModelSelect: has("asr-model-select"),
            selectGone: !q('[data-testid="tts-engine-select"]'),
            legacyGone: !q('[data-testid="tts-engine-azure"]') && !q('[data-testid="asr-engine-groq"]'),
          };
          r.ok = r.notebookSpeak && r.ttsEdge && r.ttsLocal && r.ttsCustom && r.ttsSystem && r.asrLocal && r.asrCustom && r.asrModelSelect && r.selectGone && r.legacyGone;
          // 关设置(别污染后续步骤的界面状态)
          var closeBtn = q('[data-testid="settings-close"]');
          if (closeBtn) closeBtn.click();
          return r;
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `);
  } catch (e) {
    voiceSettings = { error: String(e) };
  }
  results.push({
    name: "voice settings: engine pill groups + custom pills + whisper model select + notebook read-aloud",
    ok: voiceSettings?.ok === true,
    detail: voiceSettings,
  });

  // T-SPEECH (v0.12 语音朗读): 种一条 assistant 消息 → 点朗读按钮。
  // 双分支(可移植):本机 userData 已有 tts 模型 → 完整环(speak→stop→复原);
  // 无模型环境(CI/新机)→ toast 引导下载(模型缺失路径)。语音模型在 userData(非临时 DB),
  // 与 --ui-test 的临时库互不影响。
  let speechLoop: { branch?: string; ok?: boolean; error?: string; [k: string]: unknown } = {};
  try {
    // 1) 点第一个可用课时球,拿 nodeId
    const pick = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
          .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
        if (balls.length < 2) return { error: 'need 2 lesson balls, got ' + balls.length };
        balls[0].click();
        await sleep(700);
        return { nodeId: (balls[0].getAttribute('data-testid') || '').replace('map-node-', '') };
      })()
    `);
    if (pick?.nodeId) {
      // 2) testid 是 id 前 8 位(map-node-{id.slice(0,8)}),先解析成完整节点 id
      let fullNodeId = "";
      try {
        const like = `${pick.nodeId}%`;
        const rows = getDb().select({ id: contentNodes.id }).from(contentNodes)
          .where(and(eq(contentNodes.courseId, "seed-lookatstudy-guide"), like_(contentNodes.id, like)))
          .all();
        fullNodeId = rows[0]?.id ?? "";
      } catch (e) {
        console.error("[lookatstudy] ui-test speech node resolve failed:", e);
      }
      try {
        getDb().insert(threadsTable).values({
          id: "ui-speech-thread",
          courseId: "seed-lookatstudy-guide",
          focusNodeId: fullNodeId,
          status: "active",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }).onConflictDoNothing().run();
        getDb().insert(chatMessages).values({
          id: "ui-speech-msg",
          threadId: "ui-speech-thread",
          role: "assistant",
          content: "你好。递归就像俄罗斯套娃,一层套一层。理解它之后,编程会变得轻松许多。",
          partsJson: JSON.stringify([{ type: "text", text: "你好。递归就像俄罗斯套娃,一层套一层。理解它之后,编程会变得轻松许多。" }]),
          createdAt: new Date().toISOString(),
        }).onConflictDoNothing().run();
        markDirty();
        if (!fullNodeId) throw new Error("node id prefix unresolved: " + pick.nodeId);
      } catch (e) {
        console.error("[lookatstudy] ui-test speech seed failed:", e);
      }
      // 3) 换节点再换回(强制 useThreads reload)→ 断言朗读环
      speechLoop = await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          function q(sel){ return document.querySelector(sel); }
          try {
            var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
              .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
            balls[1].click(); await sleep(600);
            balls[0].click(); await sleep(800);
            if (!q('[data-testid="msg-assistant"]')) {
              var diag = { tabs: document.querySelectorAll('[data-testid^="thread-tab-"]').length };
              try {
                var th = await window.api.threadList("seed-lookatstudy-guide", "active");
                diag.threads = (th || []).map(function(t){ return { id: t.id, f: t.focusNodeId, mc: t.messageCount }; });
              } catch (e2) { diag.threadsErr = String(e2); }
              try {
                var msgs = await window.api.threadGetMessages("ui-speech-thread");
                diag.msgCount = (msgs || []).length;
              } catch (e3) { diag.msgsErr = String(e3); }
              diag.hasEmpty = !!q('[data-testid="thread-switcher-empty"]');
              return { ok: false, error: "no assistant msg after nav", diag: diag };
            }
            var speakBtn = q('[data-testid="speech-speak-btn"]');
            if (!speakBtn) return { ok: false, error: "no speak button" };
            // 探针:陷阱监听 app 自身发出的 talking 事件(隔离 ContentTab 接线 vs 总线)
            var talkingSeen = [];
            window.addEventListener("companion-talking", function(ev) { talkingSeen.push(String(ev.detail)); });
            var status = await window.api.getSpeechModelStatus();
            var tts = (status || []).filter(function(s){ return s.id === "tts-kokoro"; })[0];
            if (!tts || tts.state !== "ready") {
              speakBtn.click();
              var toastSeen = false;
              for (var i = 0; i < 30; i++) { await sleep(200); if (q('[data-testid^="toast-"]')) { toastSeen = true; break; } }
              return { ok: toastSeen, branch: "model-missing", toastSeen: toastSeen };
            }
            speakBtn.click();
            var stopBtn = null;
            for (var j = 0; j < 240; j++) { await sleep(250); stopBtn = q('[data-testid="speech-stop-btn"]'); if (stopBtn) break; }
            // companion v3:朗读中(talking)→ 单生物飞去右栏助教世界(zone=notebook)。
            // 先等一拍(tick 500ms + 飞行),读 zone + 表情类(cp-expr-talking 证 talking 标志);
            // 真实链路没走通时手动派发同款事件隔离断点(总线 vs ContentTab 接线)。
            await sleep(900);
            var nbZone = null;
            var cc = document.querySelector('[data-testid="companion-creature"]');
            if (cc) nbZone = cc.dataset.zone;
            var mm = document.querySelector('[data-testid="companion-mascot"]');
            var exprTalking = mm ? String(mm.getAttribute('class')).indexOf('cp-expr-talking') >= 0 : null;
            var manualZone = null;
            if (nbZone !== "notebook") {
              window.dispatchEvent(new CustomEvent("companion-talking", { detail: true }));
              await sleep(700);
              var cc2 = document.querySelector('[data-testid="companion-creature"]');
              manualZone = cc2 ? cc2.dataset.zone : null;
            }
            if (!stopBtn) {
              try { await window.api.ttsStop(); } catch (e) {}
              return { ok: false, error: "stop button never appeared (60s)", branch: "ready", nbZone: nbZone };
            }
            stopBtn.click();
            var back = false;
            for (var k = 0; k < 40; k++) { await sleep(250); if (q('[data-testid="speech-speak-btn"]')) { back = true; break; } }
            return { ok: back, branch: "ready", stoppedBack: back, nbZone: nbZone, exprTalking: exprTalking, manualZone: manualZone, talkingEvents: talkingSeen.join(",") };
          } catch (e) { return { ok: false, error: String(e) }; }
        })()
      `);
    } else {
      speechLoop = { ok: false, error: String(pick?.error ?? "no nodeId") };
    }
  } catch (e) {
    speechLoop = { error: String(e) };
  } finally {
    // 现场清理(ui-test 状态卫生):thread + 消息直删,防污染后续步骤
    try {
      getDb().delete(chatMessages).where(eq(chatMessages.threadId, "ui-speech-thread")).run();
      getDb().delete(threadsTable).where(eq(threadsTable.id, "ui-speech-thread")).run();
      markDirty();
    } catch { /* 非关键 */ }
  }
  results.push({
    name: "speech: read-aloud button full loop (speak→stop→restore) or model-missing toast",
    ok: speechLoop?.ok === true,
    detail: speechLoop,
  });
  // companion v3:ready 分支(真朗读)时,朗读中单生物必须在右栏助教世界
  if (speechLoop?.branch === "ready") {
    results.push({
      name: "companion v3: talking sends creature to notebook zone (TA world)",
      ok: speechLoop.nbZone === "notebook",
      detail: { nbZone: speechLoop.nbZone },
    });
  }

  // ── ui-polish 批次 1:可访问性红线(真键盘事件)──────────────────────────
  // 此前会话标签页是不可聚焦的 div(键盘只能靠 Ctrl+Tab);全局焦点环规则给元素写死
  // border-radius(未分层,压过所有 Tailwind 圆角);对话流无 role=log(读屏不播报导师
  // 回复);工具失败把原始错误串当正文裸渲染;JS behavior:"smooth" 无视减少动效
  // (Electron 44 实测:reduce 下照样播 ~800ms 动画)。
  // 键盘事件走 webContents.sendInputEvent——合成 KeyboardEvent 是 untrusted,不触发
  // 按钮的默认激活,证不了"回车可切换"。减少动效用 CDP Emulation.setEmulatedMedia 模拟。
  // 造数:当前课时下三条线程——A 六条长消息(撑出可滚动的对话流)、B 空线程、
  // C 一条带 output-error 工具块的消息。现场清理:消息与线程直删 + 还原模拟。
  {
    const COURSE = "seed-lookatstudy-guide";
    const RAW = "UITABKEY_RAW_ERROR_TOKEN";
    type Bag = Record<string, any>;
    let facts: Bag = {};
    let tabReach: Bag = {};
    let arrow: Bag = {};
    let enter: Bag = {};
    let toolErr: Bag = {};
    let ring: Bag = {};
    let motion: Bag = {};
    let speechReduce: Bag | null = null;
    let speechControl: Bag | null = null;
    let created: Bag = {};
    let dbg: Electron.Debugger | null = null;
    // 真实按键是 keydown → keypress → keyup:sendInputEvent 的 keyDown 不带字符事件时
    // Chromium 不产生 keypress,而按钮的回车激活恰恰挂在 keypress 上(首轮实测:回车无反应)。
    // 可产生字符的键补一个 char 事件。方向键/Tab 不产生字符,不补。
    const press = async (keyCode: string, char?: string) => {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode });
      if (char) win.webContents.sendInputEvent({ type: "char", keyCode: char });
      await new Promise((r) => setTimeout(r, 40));
      win.webContents.sendInputEvent({ type: "keyUp", keyCode });
      await new Promise((r) => setTimeout(r, 160));
    };
    const Balls = `
      var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
        .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });`;
    try {
      // 0) 当前课时 = 第一个可用课时球(与 speech/math 段同一个);解析完整节点 id
      const pick = await jsTimeout(win.webContents, `
        (function() { ${Balls}
          return { nodeId: balls.length ? (balls[0].getAttribute('data-testid') || '').replace('map-node-', '') : null };
        })()
      `);
      let fullNodeId = "";
      if (pick?.nodeId) {
        const rows = getDb().select({ id: contentNodes.id }).from(contentNodes)
          .where(and(eq(contentNodes.courseId, COURSE), like_(contentNodes.id, `${pick.nodeId}%`)))
          .all();
        fullNodeId = rows[0]?.id ?? "";
      }
      // 1) 建三条线程(逐条隔 30ms:列表按 updatedAt 倒序,保证 C>B>A 的稳定序)
      created = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          try {
            var mk = async function(title) {
              var th = await window.api.threadCreate({ courseId: ${JSON.stringify(COURSE)}, focusNodeId: ${JSON.stringify(fullNodeId)}, title: title });
              await sleep(30);
              return th ? th.id : null;
            };
            return { a: await mk("UITAB-ALPHA"), b: await mk("UITAB-BETA"), c: await mk("UITAB-GAMMA") };
          } catch (e) { return { error: String(e) }; }
        })()
      `)) ?? {};
      if (created?.a && created?.b && created?.c) {
        const now = new Date().toISOString();
        const filler = "这一段是撑高对话流用的正文,不承载语义;理解一个概念最好的办法是把它讲给别人听,讲到对方点头为止。".repeat(6);
        for (let i = 1; i <= 6; i++) {
          const text = `UITAB-A-${i} ${filler}`;
          getDb().insert(chatMessages).values({
            id: `uitabkey-a-m${i}`, threadId: created.a, role: "assistant", content: text,
            partsJson: JSON.stringify([{ type: "text", text }]), createdAt: now,
          }).run();
        }
        getDb().insert(chatMessages).values({
          id: "uitabkey-c-m1", threadId: created.c, role: "assistant",
          content: "UITAB-TOOLERR-MSG 这一步没有成功。",
          partsJson: JSON.stringify([
            { type: "text", text: "UITAB-TOOLERR-MSG 这一步没有成功。" },
            { type: "tool-call", toolName: "generate_quiz", state: "output-error",
              error: `${RAW} {"code":"AUDIT_FIXTURE","path":["questions",0,"options"],"message":"${"TooLongWithoutBreak ".repeat(28)}"}` },
          ]),
          createdAt: now,
        }).run();
        for (const [id, n] of [[created.a, 6], [created.c, 1]] as const) {
          // 只补 messageCount,不动 updatedAt(列表按它倒序,序 C>B>A 是后续断言的前提)
          getDb().update(threadsTable).set({ messageCount: n }).where(eq(threadsTable.id, id)).run();
        }
        markDirty();
      }
      // 2) 换节点再换回 → useThreads reload;读标签结构
      facts = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          ${Balls}
          if (balls.length < 2) return { error: "need 2 lesson balls" };
          balls[1].click(); await sleep(600); balls[0].click(); await sleep(900);
          var all = Array.prototype.slice.call(document.querySelectorAll('[data-testid^="thread-tab-"]'));
          // 右栏笔记本也是 tablist:取会话标签所在的那个,别拿文档里第一个
          var list = all.length ? all[0].closest('[role="tablist"]') : null;
          var stream = document.querySelector('[data-testid="chat-stream"]');
          var byTitle = function(s){ return all.filter(function(el){ return (el.textContent || "").indexOf(s) >= 0; })[0] || null; };
          var desc = function(el) { return el ? { tag: el.tagName, type: el.getAttribute("type"), role: el.getAttribute("role"), selected: el.getAttribute("aria-selected"), tabIndex: el.tabIndex } : null; };
          var a = byTitle("UITAB-ALPHA"), b = byTitle("UITAB-BETA"), c = byTitle("UITAB-GAMMA");
          var stops = all.filter(function(el){ return el.tabIndex === 0; });
          return {
            count: all.length,
            tablistRole: list ? list.getAttribute("role") : null,
            tablistLabel: list ? (list.getAttribute("aria-label") || "") : null,
            a: desc(a), b: desc(b), c: desc(c),
            order: !!a && !!b && !!c && all.indexOf(c) < all.indexOf(b) && all.indexOf(b) < all.indexOf(a),
            stops: stops.length,
            stopIsSelected: stops.length === 1 ? stops[0].getAttribute("aria-selected") === "true" : null,
            nestedButton: c ? c.querySelector("button, input") !== null : null,
            streamRole: stream ? stream.getAttribute("role") : null,
            streamLive: stream ? stream.getAttribute("aria-live") : null,
          };
        })()
      `)) ?? {};
      // 3) 真实 Tab:从标签行前一个可聚焦元素按 Tab,必须落到标签行的漫游停靠点
      tabReach = (await jsTimeout(win.webContents, `
        (function() {
          var all = Array.prototype.slice.call(document.querySelectorAll('[data-testid^="thread-tab-"]'));
          var stop = all.filter(function(el){ return el.tabIndex === 0; })[0] || null;
          if (!stop) return { stop: null };
          var vis = function(el){ var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
          var tabbables = Array.prototype.slice.call(document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]'))
            .filter(function(el){ return el.tabIndex >= 0 && !el.disabled && vis(el); });
          var idx = tabbables.indexOf(stop);
          var prev = idx > 0 ? tabbables[idx - 1] : null;
          if (prev) prev.focus();
          return { idx: idx, prev: prev ? prev.tagName + (prev.getAttribute("data-testid") ? "#" + prev.getAttribute("data-testid") : "") : null, focusedPrev: prev ? document.activeElement === prev : null };
        })()
      `)) ?? {};
      win.focus();
      win.webContents.focus();
      const focusDesc = `
        var f = document.activeElement;
        var name = function(el){ return el ? el.tagName + (el.getAttribute("data-testid") ? "#" + el.getAttribute("data-testid") : "") : "null"; };
        return { at: name(f), isTab: !!(f && f.matches && f.matches('[role="tab"]')), tabIndex: f ? f.tabIndex : null,
                 selected: f ? f.getAttribute("aria-selected") : null, outline: f ? getComputedStyle(f).outlineStyle : null };`;
      if (tabReach?.idx > 0) {
        for (let n = 1; n <= 4 && !tabReach.onTab; n++) {
          await press("Tab");
          const at = await jsTimeout(win.webContents, `(function(){ ${focusDesc} })()`);
          tabReach.presses = n;
          tabReach.path = `${tabReach.path || ""}${tabReach.path ? " → " : ""}${at?.at}`;
          tabReach.onTab = at?.isTab === true;
          tabReach.at = at;
        }
      }
      // 4) 方向键漫游:焦点在 C 上按 →,焦点与选中态一起到 B(自动激活)
      const focusTab = (title: string) => jsTimeout(win.webContents, `
        (function() {
          var all = Array.prototype.slice.call(document.querySelectorAll('[data-testid^="thread-tab-"]'));
          var el = all.filter(function(x){ return (x.textContent || "").indexOf(${JSON.stringify(title)}) >= 0; })[0] || null;
          if (el) el.focus();
          return { found: !!el, focused: !!el && document.activeElement === el };
        })()
      `);
      const selState = () => jsTimeout(win.webContents, `
        (function() {
          var all = Array.prototype.slice.call(document.querySelectorAll('[data-testid^="thread-tab-"]'));
          var pick = function(s){ return all.filter(function(x){ return (x.textContent || "").indexOf(s) >= 0; })[0] || null; };
          var b = pick("UITAB-BETA"), c = pick("UITAB-GAMMA"), f = document.activeElement;
          return { bSelected: b ? b.getAttribute("aria-selected") : null, cSelected: c ? c.getAttribute("aria-selected") : null,
                   bTabIndex: b ? b.tabIndex : null, cTabIndex: c ? c.tabIndex : null,
                   focusOn: f === b ? "b" : f === c ? "c" : "other" };
        })()
      `);
      const cFocus = await focusTab("UITAB-GAMMA");
      await press("Right");
      arrow = { cFocus, ...(await selState()) };
      // 5) 回车选中:焦点移到未选中的 C,按回车 → C 成为当前会话
      const cFocus2 = await focusTab("UITAB-GAMMA");
      await press("Enter", "\r");
      enter = { cFocus: cFocus2, ...(await selState()) };
      // 6) 工具错误块:友好摘要 + 原始错误折叠可展开 + 不横向溢出
      toolErr = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          await sleep(300);
          var stream = document.querySelector('[data-testid="chat-stream"]');
          var pill = stream ? stream.querySelector('[data-testid="part-tool"][data-state="output-error"]') : null;
          var det = pill ? pill.querySelector('[data-testid="tool-error-detail"]') : null;
          var pre = det ? det.querySelector("pre") : null;
          var sum = det ? det.querySelector("summary") : null;
          var sr = stream ? stream.getBoundingClientRect() : null;
          var pr = pill ? pill.getBoundingClientRect() : null;
          var r = {
            hasMsg: !!(stream && (stream.textContent || "").indexOf("UITAB-TOOLERR-MSG") >= 0),
            pill: !!pill, detail: !!det, open: det ? det.open : null,
            // 真正显示出来的那行(友好摘要);pill.textContent 会连收起的 <details> 里的原文一起算
            label: pill ? ((pill.querySelector("span.text-warning") || {}).textContent || "") : null,
            summaryText: sum ? (sum.textContent || "").trim() : null,
            // 收起的 <details> 内容在 Chromium 里是 content-visibility:hidden:仍有(未排版的)布局盒,
            // getClientRects 非空、offsetHeight 是假值——只有 checkVisibility() 真反映"有没有被绘制"
            rawRenderedClosed: pre ? pre.checkVisibility() : null,
            withinStream: !!(sr && pr) && pr.right <= sr.right + 1,
            pillW: pr ? Math.round(pr.width) : null, streamW: sr ? Math.round(sr.width) : null,
          };
          if (det) det.open = true;
          await sleep(120);
          r.rawRenderedOpen = pre ? pre.checkVisibility() : null,
          r.rawTextOk = pre ? (pre.textContent || "").indexOf(${JSON.stringify(RAW)}) >= 0 : null;
          var pr2 = pill ? pill.getBoundingClientRect() : null;
          r.withinStreamOpen = !!(sr && pr2) && pr2.right <= sr.right + 1;
          r.streamOverflow = stream ? stream.scrollWidth - stream.clientWidth : null;
          return r;
        })()
      `)) ?? {};
      // 7) 焦点环不改几何:圆角探针(非 4px)在 :focus-visible 下圆角必须原样
      ring = (await jsTimeout(win.webContents, `
        (function() {
          var p = document.createElement("button");
          p.id = "uitabkey-probe"; p.className = "rounded-full px-3"; p.textContent = "probe";
          document.body.appendChild(p);
          var before = getComputedStyle(p).borderRadius;
          p.focus();
          var cs = getComputedStyle(p);
          var r = { before: before, after: cs.borderRadius, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, focusVisible: p.matches(":focus-visible") };
          p.blur(); p.remove();
          return r;
        })()
      `)) ?? {};
      // 8) 减少动效 → 跳转消息的滚动瞬时;对照(不模拟)→ 平滑动画
      try {
        dbg = win.webContents.debugger;
        dbg.attach("1.3");
      } catch { dbg = null; }
      const jumpScroll = () => jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var all = Array.prototype.slice.call(document.querySelectorAll('[data-testid^="thread-tab-"]'));
          var a = all.filter(function(x){ return (x.textContent || "").indexOf("UITAB-ALPHA") >= 0; })[0] || null;
          if (!a) return { error: "no ALPHA tab" };
          a.click();
          await sleep(500);
          var stream = document.querySelector('[data-testid="chat-stream"]');
          if (!stream) return { error: "no stream" };
          stream.scrollTop = 0;
          await sleep(60);
          var s0 = stream.scrollTop;
          window.dispatchEvent(new CustomEvent("lookatstudy-highlight-message", { detail: { msgId: "uitabkey-a-m6" } }));
          var t0 = performance.now();
          var at = async function(ms) { await sleep(Math.max(0, ms - (performance.now() - t0))); return Math.round(stream.scrollTop); };
          var s60 = await at(60), s250 = await at(250), s1500 = await at(1500);
          return { reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, s0: s0, s60: s60, s250: s250, s1500: s1500,
                   max: stream.scrollHeight - stream.clientHeight };
        })()
      `);
      if (dbg) {
        await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        motion.reduced = await jumpScroll();
        await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "" }] });
      }
      motion.control = await jumpScroll();
      // 9) 验收标准 2 后半:减少动效下**真朗读**——高亮仍逐句推进、按正文顺序、每句起于句首,
      //    跟句滚动是单步跳变而非滑行。需要本机 kokoro 就绪(ui-test 的 speech-models junction);
      //    模型缺失的环境不产生这两条结果(与 speech 段 ready 分支同口径),打一行 stderr 说明。
      //    探针口径:高亮读 CSS Highlight API 的首 Range 原文(CSS.highlights.get() 返回的是
      //    Highlight 对象,直接 String() 只得到 "[object Highlight]"——首轮实测踩过);滚动行为
      //    记原生 scroll 事件(瞬时跳变 = 一次事件;平滑动画 = 逐帧连发),比定时采样精确;
      //    跟句滚动只在句子滚出视野时才发生,所以把讲解视口临时压到 150px(结束时还原),
      //    第 2-3 句必然触发。每趟末尾在同一容器上标定一次原生平滑滚动(减少动效下 Chromium
      //    照样播它,实测),证明事件日志看得见逐帧动画——「没有滑行」不是没采到。
      //    跑两趟:模拟减少动效 → 单步;对照(不模拟)→ 跟句滚动仍逐帧连发。
      const modelList = await jsTimeout(win.webContents, `window.api.getSpeechModelStatus()`);
      const kokoroReady = (Array.isArray(modelList) ? modelList : []).some(
        (m: { id?: string; state?: string } | null) => m?.id === "tts-kokoro" && m?.state === "ready",
      );
      const karaokeProbe = () => jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var isWordChar = function(ch) {              // 句首判定:前一个字符不能还是「词字符」
            if (!ch) return false;
            var c = ch.charCodeAt(0);
            return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
                   (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf);
          };
          var burstStats = function(ev) {              // 间隔 >200ms 算两段
            var bursts = 0, maxBurst = 0, run = 0, prevT = null;
            for (var k = 0; k < ev.length; k++) {
              if (prevT !== null && ev[k][0] - prevT > 200) { bursts++; if (run > maxBurst) maxBurst = run; run = 0; }
              run++; prevT = ev[k][0];
            }
            if (run > 0) { bursts++; if (run > maxBurst) maxBurst = run; }
            return { bursts: bursts, maxBurst: maxBurst };
          };
          var out = {}, scroller = null, onScroll = null, prevMax = null;
          try {
            var idleBtn = null;
            for (var w = 0; w < 20; w++) { idleBtn = document.querySelector('[data-testid="node-content-speak"]'); if (idleBtn) break; await sleep(250); }
            var content = document.querySelector('[data-testid="node-content"]');
            if (!idleBtn || !content) return { error: "no idle node-content-speak / node-content" };
            scroller = content.closest(".overflow-y-auto");            // 与产品同源:prose.closest(".overflow-y-auto")
            if (!scroller) return { error: "no scroller" };
            var text = content.textContent || "";
            var readRange = function() {
              try {
                var h = CSS.highlights && CSS.highlights.get("cp-reading");
                if (h) { var it = h.values().next(); if (!it.done && it.value) return it.value; }
              } catch (e) {}
              var mk = content.querySelector(".cp-reading-mark");      // 无 Highlight API 的环境回退 span 包裹
              return mk ? { toString: function() { return mk.textContent || ""; }, startContainer: mk.parentNode, startOffset: 0 } : null;
            };
            out.staleBefore = !!readRange();
            prevMax = scroller.style.maxHeight;
            scroller.style.maxHeight = "150px";
            var events = [];
            onScroll = function() { events.push([Math.round(performance.now()), Math.round(scroller.scrollTop)]); };
            scroller.addEventListener("scroll", onScroll);
            scroller.scrollTop = 0;
            await sleep(150);
            events.length = 0;
            var t0 = performance.now();
            idleBtn.click();
            var seq = [], startOk = [], atMs = [], last = null, speakingEver = false, iters = 0, bursts = 0;
            for (var i = 0; i < 240; i++) {            // 最长 60s(250ms × 240),采够了提前退
              iters = i + 1;
              await sleep(250);
              var rg = readRange();
              if (rg) {
                var hl = String(rg);
                if (hl !== last) {
                  if (last && hl.indexOf(last) === 0 && seq.length) {
                    seq[seq.length - 1] = hl.slice(0, 24);           // 同一句:已播前缀在变长,更新末项
                  } else {
                    var ok = true;                                    // 新句:是否起于句首
                    try {
                      var n = rg.startContainer;
                      if (n && n.nodeType === 3 && rg.startOffset > 0) ok = !isWordChar(String(n.data).slice(rg.startOffset - 1, rg.startOffset));
                    } catch (e2) { ok = null; }
                    startOk.push(ok); seq.push(hl.slice(0, 24)); atMs.push(Math.round(performance.now() - t0));
                  }
                  last = hl;
                }
              }
              bursts = burstStats(events).bursts;
              var speaking = !!document.querySelector('[data-testid="node-content-speak-active"]');
              if (speaking) speakingEver = true;
              // 首句合成要几秒(kokoro 首次加载更久):进入朗读态之前不按「没在读」提前退
              if (seq.length >= 4 && bursts >= 1) break;               // 采够了
              if (!speakingEver && i > 80) break;                      // 20s 没起播
              if (speakingEver && !speaking && i > 8) break;           // 读完了
            }
            var stopBtn = document.querySelector('[data-testid="node-content-speak-active"]');
            if (stopBtn) stopBtn.click(); else { try { await window.api.ttsStop(); } catch (e3) {} }
            await sleep(300);
            out.clearedAfterStop = !readRange();
            var st = burstStats(events);
            out.followLog = events.slice(0, 10).map(function(e) { return (e[0] - Math.round(t0)) + ":" + e[1]; }).join(" ");
            out.bursts = st.bursts; out.maxBurst = st.maxBurst; out.scrollEvents = events.length;
            // 标定:同一容器上的原生平滑滚动(旧实现 scrollIntoView({behavior:"smooth"}) 同一款引擎动画)。
            // 先瞬时回到顶部——跟句滚动结束时容器可能已经停在底部,那样标定那一下无距离可滚、零事件
            // (对照趟实测踩过:calibFrom 116 = calibTo 116)。reduce 下 instant 滚动也只发 1 个事件,不影响判据。
            scroller.scrollTo({ top: 0, behavior: "instant" });
            await sleep(80);
            events.length = 0;
            var calibFrom = Math.round(scroller.scrollTop), calibMax = scroller.scrollHeight - scroller.clientHeight;
            scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
            await sleep(1500);
            var cal = burstStats(events);
            out.calibMaxBurst = cal.maxBurst; out.calibEvents = events.length; out.calibFrom = calibFrom;
            out.calibTo = Math.round(scroller.scrollTop); out.calibMax = calibMax;
            // 正文位置用最终(最长)前缀、从前一句位置向后找——天然单调;p<0 才是找不到
            var pos = [];
            for (var q = 0; q < seq.length; q++) pos.push(text.indexOf(seq[q], q ? pos[q - 1] : 0));
            out.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
            out.seq = seq; out.pos = pos; out.startOk = startOk; out.sentenceAtMs = atMs;
            out.ordered = seq.length >= 3 && pos.every(function(p) { return p >= 0; }) && startOk.every(function(o) { return o === true; });
            out.speakingEver = speakingEver; out.iters = iters; out.elapsedMs = Math.round(performance.now() - t0);
            return out;
          } catch (e) { out.error = String(e); return out; } finally {
            if (scroller) {
              if (onScroll) scroller.removeEventListener("scroll", onScroll);
              if (prevMax !== null) scroller.style.maxHeight = prevMax;
              scroller.scrollTop = 0;
            }
          }
        })()
      `, 90_000);
      if (kokoroReady && dbg) {
        await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        speechReduce = await karaokeProbe();
        await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [] });
        speechControl = await karaokeProbe();
      } else {
        console.error("[lookatstudy] ui-test speech-under-reduce skipped: kokoro not ready (or no debugger)");
      }
    } catch (e) {
      facts.error = String(e);
    } finally {
      // 现场清理(状态卫生):消息 + 线程直删;还原媒体模拟;切节点让标签行刷新
      if (dbg) {
        try {
          await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [] });
          dbg.detach();
        } catch { /* 非关键 */ }
      }
      for (const id of [created?.a, created?.b, created?.c]) {
        if (!id) continue;
        try {
          getDb().delete(chatMessages).where(eq(chatMessages.threadId, id)).run();
          getDb().delete(threadsTable).where(eq(threadsTable.id, id)).run();
        } catch { /* 非关键 */ }
      }
      markDirty();
      await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          ${Balls}
          if (balls.length < 2) return;
          balls[1].click(); await sleep(500); balls[0].click(); await sleep(700);
        })()
      `);
    }
    const tabsOk = ["a", "b", "c"].every((k) => {
      const d = facts[k];
      return d?.tag === "BUTTON" && d?.type === "button" && d?.role === "tab" && typeof d?.tabIndex === "number";
    });
    results.push({
      name: "ui-polish a11y: thread tabs are <button role=tab> in a labelled tablist, roving tabindex, gear not nested",
      ok: tabsOk && facts.count >= 3 && facts.tablistRole === "tablist" && !!facts.tablistLabel &&
        facts.stops === 1 && facts.stopIsSelected === true && facts.nestedButton === false && facts.order === true,
      detail: { created: !!created?.c, facts },
    });
    results.push({
      name: "ui-polish a11y: Tab key reaches the thread tab stop (real key event)",
      ok: tabReach?.onTab === true && tabReach?.at?.tabIndex === 0 && tabReach?.at?.outline === "solid",
      detail: { idx: tabReach?.idx, prev: tabReach?.prev, presses: tabReach?.presses, path: tabReach?.path, at: tabReach?.at },
    });
    results.push({
      name: "ui-polish a11y: ArrowRight moves focus + activates next tab; Enter selects the focused tab (real key events)",
      ok: arrow?.cFocus?.focused === true && arrow?.focusOn === "b" && arrow?.bSelected === "true" && arrow?.cSelected === "false" &&
        arrow?.bTabIndex === 0 && arrow?.cTabIndex === -1 &&
        enter?.focusOn === "c" && enter?.cSelected === "true" && enter?.bSelected === "false" &&
        enter?.cTabIndex === 0 && enter?.bTabIndex === -1,
      detail: { arrow, enter },
    });
    results.push({
      name: "ui-polish: tool error = friendly summary + collapsed raw detail (expandable), no horizontal overflow",
      ok: toolErr?.hasMsg === true && toolErr?.pill === true && toolErr?.detail === true && toolErr?.open === false &&
        toolErr?.rawRenderedClosed === false && toolErr?.rawRenderedOpen === true && toolErr?.rawTextOk === true &&
        toolErr?.label === "出练习题没有成功" && (toolErr?.summaryText || "").indexOf(RAW) < 0 &&
        toolErr?.withinStream === true && toolErr?.withinStreamOpen === true && toolErr?.streamOverflow <= 1,
      detail: toolErr,
    });
    results.push({
      name: "ui-polish a11y: focus ring keeps element geometry (rounded-full probe stays 9999px under :focus-visible)",
      ok: ring?.focusVisible === true && ring?.outlineStyle === "solid" && ring?.before === ring?.after && ring?.before === "9999px",
      detail: ring,
    });
    results.push({
      name: "ui-polish a11y: chat stream is role=log with aria-live=polite",
      ok: facts?.streamRole === "log" && facts?.streamLive === "polite",
      detail: { role: facts?.streamRole, live: facts?.streamLive },
    });
    const mr = motion?.reduced, mc = motion?.control;
    results.push({
      name: "ui-polish: prefers-reduced-motion → jump-to-message scroll is instant (control run animates)",
      ok: mr?.reduced === true && mr?.max > 200 && mr?.s60 === mr?.s1500 && mr?.s1500 > 0 &&
        mc?.reduced === false && mc?.max > 200 && mc?.s0 < mc?.s250 && mc?.s250 < mc?.s1500 - 2,
      detail: motion,
    });
    // 单步 = 每次跟句滚动只有 1 次 scroll 事件(阈值 2 留余量);标定 = 同一容器的原生平滑滚动
    // 一次连发 ≥8 次事件——两者同趟测得,「没有滑行」才不是探针瞎。
    if (speechReduce && !speechReduce.error) {
      results.push({
        name: "ui-polish: under prefers-reduced-motion, real read-aloud (kokoro) still highlights sentence by sentence in content order and follow-scroll is a single-step jump",
        ok: speechReduce.reduced === true && speechReduce.seq?.length >= 3 && speechReduce.ordered === true &&
          speechReduce.bursts >= 1 && speechReduce.maxBurst <= 2 && speechReduce.calibMaxBurst >= 8 &&
          speechReduce.clearedAfterStop === true,
        detail: speechReduce,
      });
    } else if (speechReduce?.error) {
      console.error("[lookatstudy] ui-test speech-under-reduce error:", speechReduce.error);
    }
    if (speechControl && !speechControl.error && speechControl.reduced === false) {
      results.push({
        name: "ui-polish: control run without reduced-motion → the same read-aloud keeps sentence highlights ordered and its follow-scroll animates over several frames",
        ok: speechControl.seq?.length >= 3 && speechControl.ordered === true &&
          speechControl.bursts >= 1 && speechControl.maxBurst >= 2 && speechControl.calibMaxBurst >= 8,
        detail: speechControl,
      });
    }
  }

  // ── ui-polish 批次 2:设置页「界面字号」入口 ─────────────────────────────
  // 单栏档(T3)没有标题栏 A-/A+,设置页是唯一入口。断言:三档直选真改 html 基准字号
  // (16/17/18px)、aria-pressed 跟随、与标题栏同一真源(小档时 A- 禁用)、localStorage
  // 持久化;结束恢复成进来时的档(不污染后续步骤的布局——前面步骤可能停在小档)。
  {
    type Bag = Record<string, any>;
    let fontEntry: Bag = {};
    try {
      fontEntry = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var root = document.documentElement;
          var px = function() { return getComputedStyle(root).fontSize; };
          var q = function(id) { return document.querySelector('[data-testid="' + id + '"]'); };
          var out = { before: px(), beforeKey: localStorage.getItem("lookatstudy-font-size") };
          try {
            q("header-settings").click();
            var large = null;
            for (var i = 0; i < 20; i++) { await sleep(200); large = q("settings-font-large"); if (large) break; }
            if (!large) { out.error = "no settings-font-large (settings lazy chunk not loaded?)"; return out; }
            large.scrollIntoView({ block: "center" });
            large.click();
            await sleep(250);
            out.large = px(); out.largePressed = large.getAttribute("aria-pressed");
            out.persistedLarge = localStorage.getItem("lookatstudy-font-size");
            q("settings-font-small").click();
            await sleep(250);
            out.small = px(); out.smallPressed = q("settings-font-small").getAttribute("aria-pressed");
            out.largePressedAfter = large.getAttribute("aria-pressed");
            out.persistedSmall = localStorage.getItem("lookatstudy-font-size");
            var smaller = q("font-smaller");
            out.headerSmallerDisabled = smaller ? smaller.disabled : null;   // 与标题栏同一真源:小档时 A- 禁用
            var restoreKey = out.beforeKey || "medium";
            var restoreBtn = q("settings-font-" + restoreKey);
            if (!restoreBtn) { out.error = "no settings-font-" + restoreKey + " to restore to"; return out; }
            restoreBtn.click();
            await sleep(250);
            out.restored = px();
            out.restoredKey = localStorage.getItem("lookatstudy-font-size");
            var close = q("settings-close"); if (close) close.click();
            await sleep(200);
            out.drawerClosed = !q("settings-drawer");
            return out;
          } catch (e) { out.error = String(e); return out; } finally {
            try {
              var rk = out.beforeKey || "medium";
              var rb = q("settings-font-" + rk);
              if (rb && localStorage.getItem("lookatstudy-font-size") !== (out.beforeKey || "medium")) rb.click();
            } catch (e2) {}
          }
        })()
      `, 20_000)) ?? {};
    } catch (e) { fontEntry = { error: String(e) }; }
    results.push({
      name: "ui-polish: settings font-size entry sets the html font size (small/medium/large), aria-pressed follows, and puts the size back the way it found it",
      ok: fontEntry.large === "18px" && fontEntry.small === "16px" && fontEntry.largePressed === "true" && fontEntry.smallPressed === "true" &&
        fontEntry.largePressedAfter === "false" && fontEntry.persistedLarge === "large" && fontEntry.persistedSmall === "small" &&
        fontEntry.headerSmallerDisabled === true && fontEntry.restored === fontEntry.before && fontEntry.drawerClosed === true,
      detail: fontEntry,
    });
  }

  // ── ui-polish 批次 2:粗指针命中区(真渲染断言)────────────────────────────
  // 本窗口是细指针桌面窗;CDP 触摸仿真让 (pointer: coarse) 成立(setEmulatedMedia 的
  // features 覆盖不了 pointer,实测),触屏命中区规则真的生效后再量:每个目标从中心向四向
  // 逐像素扩到不再命中,命中盒 = 左 + 右 + 1(含中心点)。合格 = 清单内每个在场目标
  // 命中盒 ≥44×44;图标字形不变;伪元素外扩的目标(touch-hit)盒子也不变,长盒子的
  // (touch-box)只大不小;关掉仿真后逐像素复原。
  {
    type Bag = Record<string, any>;
    const probe = `
      (function() {
        var targets = [
          ["profile", '[data-testid="header-profile"]', "hit"],
          ["toggle-left", '[data-testid="layout-toggle-left"]', "box"],
          ["toggle-right", '[data-testid="layout-toggle-right"]', "box"],
          ["font-smaller", '[data-testid="font-smaller"]', "box"],
          ["font-larger", '[data-testid="font-larger"]', "box"],
          ["settings", '[data-testid="header-settings"]', "box"],
          ["thread-gear", '[data-testid^="thread-gear-"]', "box"],
          ["thread-new", '[data-testid="thread-new"]', "box"],
          ["map-search", '[data-testid="map-search-btn"]', "hit"],
          ["map-review", '[data-testid="map-search-btn"] + button', "hit"],
          ["toast-close", '[data-testid^="toast-"] button[aria-label]', "hit"],
        ];
        var round = function(n) { return Math.round(n * 10) / 10; };
        var res = {};
        for (var i = 0; i < targets.length; i++) {
          var el = document.querySelector(targets[i][1]);
          if (!el) continue;
          var b = el.getBoundingClientRect();
          if (!b.width || !b.height) continue;
          var hit = function(x, y) { var e = document.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)); };
          var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
          var svg = el.querySelector("svg");
          var r = { mode: targets[i][2], box: [round(b.width), round(b.height)],
                    glyph: svg ? [round(svg.getBoundingClientRect().width), round(svg.getBoundingClientRect().height)] : null };
          if (hit(cx, cy)) {
            var l = 0, rr = 0, t = 0, bt = 0;
            while (l < 60 && hit(cx - l - 1, cy)) l++;
            while (rr < 60 && hit(cx + rr + 1, cy)) rr++;
            while (t < 60 && hit(cx, cy - t - 1)) t++;
            while (bt < 60 && hit(cx, cy + bt + 1)) bt++;
            r.hitW = l + rr + 1; r.hitH = t + bt + 1;
          } else { r.covered = true; }
          res[targets[i][0]] = r;
        }
        var list = document.querySelector('[data-testid="thread-switcher"] [role="tablist"]');
        // 触屏没有 hover:靠 pointer-coarse:opacity-100 常显的两个控件(会话齿轮 / 代码块复制)在粗指针下必须真的可见
        var gearEl = document.querySelector('[data-testid^="thread-gear-"]');
        var copyEl = document.querySelector('[data-testid="md-copy"]');
        // 标签条溢出(「+」钉在行右端)时:它右缘到行右缘之间只许是行自己的底,不许露出被裁断的标签文字
        // (420 宽实测露 13px:行的右留白留在滚动容器内,那一带照样滚着标签)。
        var rowEl = document.querySelector('[data-testid="thread-switcher"]');
        var plusEl = document.querySelector('[data-testid="thread-new"]');
        var sliverRight = null;
        if (rowEl && plusEl) {
          var rb = rowEl.getBoundingClientRect(), pb = plusEl.getBoundingClientRect();
          if (pb.right < rb.right - 1.5) {
            var under = document.elementFromPoint((pb.right + rb.right) / 2, pb.top + pb.height / 2);
            sliverRight = !!under && !!(under.closest && under.closest('[role="tab"]'));
          }
        }
        return { coarse: matchMedia("(pointer: coarse)").matches, hoverNone: matchMedia("(hover: none)").matches,
                 innerWidth: window.innerWidth,
                 sliverRight: sliverRight,
                 // 标签条宽度:命中区不得把它撑宽(撑宽会把条尾的「+」滚出可视区——实测踩过)。粗指针下每个标签
                 // 允许 +2.55px(齿轮净空的右衬 0.5rem → 0.65rem);出问题的那一版是每个 +27px
                 stripW: list ? Math.round(list.getBoundingClientRect().width * 10) / 10 : null,
                 tabCount: list ? list.children.length : 0,
                 gearOpacity: gearEl ? getComputedStyle(gearEl).opacity : null,
                 copyOpacity: copyEl ? getComputedStyle(copyEl).opacity : null,
                 targets: res };
      })()
    `;
    const coarseRes: Bag = {};
    const dbgC = win.webContents.debugger;
    try { dbgC.attach("1.3"); } catch { /* 已在批次 1 块里 attach 过 */ }
    // 探针要有东西可量:前面的步骤可能已把会话清空(标签行退回空态,齿轮 / 「+」/ 标签条都不在场)。
    // 这里点第一颗球,给它补一条会话(量完删掉)——否则「齿轮在触屏上可见」「标签条不被撑宽」成了空转。
    try {
      coarseRes.setup = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          try {
            var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
              .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
            if (balls.length < 2) return { error: "need 2 lesson balls" };
            var nodeId = balls[0].closest('[data-node-id]').getAttribute('data-node-id');
            var gearQ = '[data-testid^="thread-gear-"]';
            balls[0].click();
            await sleep(500);
            if (document.querySelector(gearQ)) return { created: null, nodeId: nodeId };
            var th = await window.api.threadCreate({ courseId: "seed-lookatstudy-guide", focusNodeId: nodeId, title: "UITOUCH-GEAR" });
            if (!th) return { error: "threadCreate failed", nodeId: nodeId };
            await sleep(300);
            // 会话列表在换节点时重载(useThreads):直连 API 建完不会自动出现——换节点再换回(与批次 1 同款)
            balls[1].click(); await sleep(600); balls[0].click(); await sleep(900);
            for (var i = 0; i < 8; i++) { await sleep(200); if (document.querySelector(gearQ)) break; }
            if (!document.querySelector(gearQ)) return { error: "thread created but not listed in the switcher", nodeId: nodeId };
            // 前面步骤留下的 Toast 停在标签行上(批次 3 要修的那个遮挡),会压住齿轮的命中区——先关掉再量
            for (var k = 0; k < 10 && document.querySelector('[data-testid^="toast-"]'); k++) {
              var closes = document.querySelectorAll('[data-testid^="toast-"] button[aria-label]');
              if (!closes.length) break;
              Array.prototype.forEach.call(closes, function(b) { b.click(); });
              await sleep(450);
            }
            return { created: th.id, nodeId: nodeId, toastsLeft: document.querySelectorAll('[data-testid^="toast-"]').length };
          } catch (e) { return { error: String(e) }; }
        })()
      `, 15_000)) ?? {};
    } catch (e) { coarseRes.setup = { error: String(e) }; }
    const settle = () => new Promise((r) => setTimeout(r, 450)); // 等过渡走完(齿轮带 transition-all:媒体查询翻转后 opacity 从 0 过渡到 1,立刻读是 0)
    try {
      coarseRes.fine = await jsTimeout(win.webContents, probe);
      await dbgC.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await settle();
      coarseRes.coarse = await jsTimeout(win.webContents, probe);
    } catch (e) { coarseRes.error = String(e); }
    finally {
      try { await dbgC.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: false }); } catch { /* 留给下一块 */ }
    }
    await settle();
    try { coarseRes.after = await jsTimeout(win.webContents, probe); } catch (e) { coarseRes.error = String(e); }
    // 收尾:补建的会话删掉(不影响后面的步骤)
    if (typeof coarseRes.setup?.created === "string") {
      try {
        await jsTimeout(win.webContents, `(async function(){ try { await window.api.threadDelete(${JSON.stringify(coarseRes.setup.created)}); } catch (e) {} })()`, 8000);
        await new Promise((r) => setTimeout(r, 300));
      } catch { /* 留给后面的步骤自己处理 */ }
    }

    const fine = coarseRes.fine ?? {};
    const coarse = coarseRes.coarse ?? {};
    const after = coarseRes.after ?? {};
    const names = Object.keys(coarse.targets ?? {});
    const measurable = names.filter((k) => !coarse.targets[k].covered && coarse.targets[k].hitW);
    const brief = (src: Bag, k: string) => { const t = src.targets?.[k]; return t ? { mode: t.mode, box: t.box, glyph: t.glyph, hitW: t.hitW, hitH: t.hitH } : null; };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const detail = {
      error: coarseRes.error,
      pointer: { fine: fine.coarse, coarse: [coarse.coarse, coarse.hoverNone], after: after.coarse },
      innerWidth: [fine.innerWidth, after.innerWidth],
      stripW: [fine.stripW, coarse.stripW, coarse.tabCount],
      measured: measurable.map((k) => `${k}:${coarse.targets[k].hitW}×${coarse.targets[k].hitH}`),
      covered: names.filter((k) => coarse.targets[k].covered),
      // 读数口径 = 左扩 + 右扩 + 1(1px 步进数像素):44 的盒子在整数像素对齐的窗口里读 44,设备像素比
      // 不是 1 的机器上可能读 43——阈值取 43.5,真实不足的目标(17、26、38)远在阈值之下
      under44: measurable.filter((k) => coarse.targets[k].hitW < 43.5 || coarse.targets[k].hitH < 43.5),
      glyphChanged: names.filter((k) => fine.targets?.[k] && !same(coarse.targets[k].glyph, fine.targets[k].glyph)),
      hitBoxChanged: names.filter((k) => coarse.targets[k].mode === "hit" && fine.targets?.[k] && !same(coarse.targets[k].box, fine.targets[k].box)),
      boxShrank: names.filter((k) => coarse.targets[k].mode === "box" && fine.targets?.[k] && (coarse.targets[k].box[0] < fine.targets[k].box[0] || coarse.targets[k].box[1] < fine.targets[k].box[1])),
      notRestored: names.filter((k) => fine.targets?.[k] && !same(brief(after, k), brief(fine, k))),
      // 标签条被命中区撑宽(每标签超过 3px)/ 细指针下点得到的「+」粗指针下反而被挤出可视区。
      // 允许的固有增量:包裹层右衬 pr-2(8.5px)换成 0.65rem(每标签 +2.55px)+ 末位标签 22px(+13.5px,给齿轮与
      // 「+」两个 44px 命中区留中心距)——折成 3px/标签 + 11.5px;盒子长到 44 的回归(27px/标签)仍远超阈值
      stripInflated: coarse.stripW != null && (coarse.stripW - fine.stripW > 3 * coarse.tabCount + 11.5 || coarse.stripW < fine.stripW - 0.5),
      newThreadLost: !!fine.targets?.["thread-new"] && !fine.targets["thread-new"].covered && !!coarse.targets?.["thread-new"]?.covered,
      // 「+」钉住时右侧露出被裁断的标签文字(true = 露了;null = 标签条没溢出,「+」在自然位置,无从比较)
      sliverRight: coarse.sliverRight ?? null,
      // 粗指针下「触屏常显」的控件不可见(pointer-coarse 变体失效时齿轮有 44 命中区却看不见)
      hiddenOnTouch: [
        ...(coarse.gearOpacity != null && coarse.gearOpacity !== "1" ? ["thread-gear"] : []),
        ...(coarse.copyOpacity != null && coarse.copyOpacity !== "1" ? ["md-copy"] : []),
      ],
      opacity: { fine: [fine.gearOpacity, fine.copyOpacity], coarse: [coarse.gearOpacity, coarse.copyOpacity] },
      setup: coarseRes.setup?.error ?? (coarseRes.setup?.created ? "thread created for the probe" : "thread already present"),
    };
    results.push({
      name: "ui-polish: coarse pointer gives every batch-2 control a ≥44×44 hit area without changing what it looks like",
      ok: coarseRes.error === undefined && !coarseRes.setup?.error && fine.coarse === false && after.coarse === false && coarse.coarse === true && coarse.hoverNone === true &&
        measurable.length >= 6 && detail.under44.length === 0 && detail.glyphChanged.length === 0 && detail.hitBoxChanged.length === 0 &&
        detail.boxShrank.length === 0 && detail.notRestored.length === 0 && after.innerWidth === fine.innerWidth &&
        detail.stripInflated === false && detail.newThreadLost === false && detail.sliverRight !== true && detail.hiddenOnTouch.length === 0 && coarse.gearOpacity === "1" && fine.stripW != null,
      detail,
    });
  }

  // ── ui-polish 批次 2:刘海屏安全区(真渲染断言)───────────────────────────
  // CDP 给 env(safe-area-inset-*) 喂非零值:标题栏整体垫高一个上 inset(内容行不被吃,
  // 行顶/行高逐像素可证)、中栏底衬 = 下 inset(输入卡整体上移);清零后逐像素复原
  // (Electron 桌面 env() 恒 0,所以复原态就是桌面常态)。
  {
    type Bag = Record<string, any>;
    const geom = `
      (function() {
        var h = document.querySelector(".app-header");
        var row = h ? h.firstElementChild : null;
        var chat = document.querySelector('[data-testid="chat-panel"]');
        var card = document.querySelector('[data-testid="composer-card"]');
        var r = function(el) { return el ? el.getBoundingClientRect() : null; };
        var hb = r(h), rb = r(row), cb = r(card);
        var n = function(v) { return v === null ? null : Math.round(v * 10) / 10; };
        return { headerH: n(hb ? hb.height : null), rowTop: n(rb ? rb.top : null), rowH: n(rb ? rb.height : null),
                 headerPadTop: h ? getComputedStyle(h).paddingTop : null,
                 chatPadBottom: chat ? getComputedStyle(chat).paddingBottom : null,
                 composerBottom: n(cb ? cb.bottom : null), innerHeight: window.innerHeight };
      })()
    `;
    const g: Bag = {};
    const dbgS = win.webContents.debugger;
    try { dbgS.attach("1.3"); } catch { /* 已 attach */ }
    try {
      g.base = await jsTimeout(win.webContents, geom);
      await dbgS.sendCommand("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
      g.notched = await jsTimeout(win.webContents, geom);
    } catch (e) { g.error = String(e); }
    finally {
      try { await dbgS.sendCommand("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } }); } catch { /* 留给下一块 */ }
    }
    try { g.cleared = await jsTimeout(win.webContents, geom); } catch (e) { g.error = String(e); }
    const b = g.base ?? {}, n = g.notched ?? {}, c = g.cleared ?? {};
    results.push({
      name: "ui-polish: notched-viewport insets push the header row and the composer clear of the insets (and clear back to zero)",
      ok: g.error === undefined && typeof b.headerH === "number" && typeof n.headerH === "number" &&
        Math.round((n.headerH - b.headerH) * 10) === 470 && Math.round((n.rowTop - b.rowTop) * 10) === 470 && n.rowH === b.rowH &&
        b.headerPadTop === "0px" && n.headerPadTop === "47px" && b.chatPadBottom === "0px" && n.chatPadBottom === "34px" &&
        typeof b.composerBottom === "number" && typeof n.composerBottom === "number" &&
        Math.abs((b.composerBottom - n.composerBottom) - 34) <= 1 && JSON.stringify(c) === JSON.stringify(b),
      detail: g,
    });
  }

  // ── ui-polish 批次 3a:胶囊落点 / 右栏标题去重 / 浅色主题文字对比度 ───────────────────
  {
    type Bag = Record<string, any>;
    // 先清掉在场的胶囊(选课 / 选节点会弹「待复习」提醒),保证下面量到的是本次触发的那一条
    await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        for (var i = 0; i < 10; i++) {
          var closes = document.querySelectorAll('[data-testid^="toast-"] button[aria-label]');
          if (!closes.length) break;
          for (var k = 0; k < closes.length; k++) closes[k].click();
          await sleep(450);
        }
        return true;
      })()
    `, 15_000).catch(() => false);

    // ① 点「新建会话 +」触发一条真实 toast:量它与两条顶部行的交集、与中栏的中心偏差;
    //    顺手开一次设置抽屉比 z 层级(胶囊必须仍在抽屉之上)。建出来的会话在 ③ 之后删掉。
    const toastProbe = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var out = { innerWidth: window.innerWidth };
        try {
          var plus = document.querySelector('[data-testid="thread-new"]');
          if (!plus) { out.error = "no thread-new"; return out; }
          plus.click();
          var toast = null;
          for (var i = 0; i < 20 && !toast; i++) { await sleep(100); toast = document.querySelector('[data-testid^="toast-"]:not([data-testid^="toast-action-"])'); }
          if (!toast) { out.error = "no toast after thread-new"; return out; }
          await sleep(400);
          var r = function(el) { if (!el) return null; var b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
          var inter = function(a, b) { return !!a && !!b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b; };
          var n = function(v) { return v == null ? null : Math.round(v * 10) / 10; };
          var chat = document.querySelector('[data-testid="chat-panel"]');
          var thrRow = document.querySelector('[data-testid="thread-switcher"]');
          var nbTabs = document.querySelector('[data-testid="notebook-tabs"]');
          var tr = r(toast), cr = r(chat), thr = r(thrRow), nbr = r(nbTabs);
          out.tier = window.innerWidth >= 1240 ? "T1" : window.innerWidth >= 920 ? "T2" : "T3";
          out.toast = tr && { top: n(tr.t), h: n(tr.h) };
          out.chatCenter = cr ? n(cr.l + cr.w / 2) : null;
          out.toastCenter = tr ? n(tr.l + tr.w / 2) : null;
          out.threadRowBottom = thr ? n(thr.b) : null;
          out.notebookTabs = nbr ? { present: nbr.w > 0, bottom: n(nbr.b) } : null;
          out.overlapsThreadRow = inter(tr, thr);
          out.overlapsNotebookTabs = inter(tr, nbr);
          out.toastZ = getComputedStyle(toast.parentElement).zIndex;
          // 胶囊存活期间布局自己变了(切走 / 切回左栏 → 中栏整体平移):胶囊必须跟着重新落位。
          // 改前只在窗口 resize / 按键 / 指针按下时重量,面板自身的布局变化不触发——T2 实测胶囊停在
          // 上一次的位置,压在右栏标签栏上(切栏的那次指针按下发生在布局变化之前)。
          var tog = document.querySelector('[data-testid="layout-toggle-left"]');
          if (tog) {
            tog.click();
            await sleep(450);
            var tr2 = r(toast), cr2 = r(chat), nbr2 = r(nbTabs);
            out.afterToggle = {
              toastAlive: !!tr2 && tr2.w > 0,
              toastCenter: tr2 ? n(tr2.l + tr2.w / 2) : null,
              chatCenter: cr2 ? n(cr2.l + cr2.w / 2) : null,
              overlapsThreadRow: inter(tr2, r(thrRow)),
              overlapsNotebookTabs: inter(tr2, nbr2),
              notebookTabsBottom: nbr2 && nbr2.w > 0 ? n(nbr2.b) : null,
              toastTop: tr2 ? n(tr2.t) : null,
            };
            tog.click();
            await sleep(450);
          }
          var gear = document.querySelector('[data-testid="header-settings"]');
          if (gear) {
            gear.click();
            await sleep(400);
            var drawer = document.querySelector('[data-testid="settings-drawer"]');
            out.drawerZ = drawer ? getComputedStyle(drawer).zIndex : null;
            var close = document.querySelector('[data-testid="settings-close"]');
            if (close) { close.click(); await sleep(300); }
          }
          out.toastStillOnScreen = !!document.querySelector('[data-testid^="toast-"]:not([data-testid^="toast-action-"])');
          var active = document.querySelector('[data-testid="thread-switcher"] [role="tab"][aria-selected="true"]');
          out.createdId = active ? active.getAttribute("data-thread-id") : null;
          return out;
        } catch (e) { out.error = String(e); return out; }
      })()
    `, 20_000) ?? {};
    const tp: Bag = toastProbe;

    // ② 浅色主题下的三处文字(真实计算样式,WCAG 相对亮度):未选中的会话标签 / 输入框占位符 /
    //    左栏「课程地图」标签。②要趁 ① 建的会话还在(有两个标签才有「未选中」的那个)。
    const contrastProbe = await jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var out = {};
        var html = document.documentElement;
        var orig = html.className;
        try {
          var toRgb = function(c) { var m = /rgba?\\(([^)]+)\\)/.exec(c || ""); if (!m) return null; var p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(parseFloat); return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; };
          var lin = function(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
          var lum = function(rgb) { return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]); };
          var ratio = function(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          var over = function(fg, bg) { return fg.rgb.map(function(c, i) { return fg.a * c + (1 - fg.a) * bg[i]; }); };
          var r2 = function(v) { return Math.round(v * 100) / 100; };
          html.classList.remove("dark"); html.classList.add("light");
          await sleep(350);
          var pane = document.querySelector('[data-testid="chat-panel"]');
          var paneBg = pane ? toRgb(getComputedStyle(pane).backgroundColor) : null;
          var tab = document.querySelector('[data-testid="thread-switcher"] [role="tab"][aria-selected="false"]');
          var row = document.querySelector('[data-testid="thread-switcher"] > div');
          if (tab && row && paneBg) {
            var rowBg = toRgb(getComputedStyle(row).backgroundColor);
            var base = rowBg && rowBg.a > 0 ? over(rowBg, paneBg.rgb) : paneBg.rgb;
            var op = parseFloat(getComputedStyle(row).opacity);
            out.threadTab = r2(ratio(over({ rgb: toRgb(getComputedStyle(tab).color).rgb, a: op }, base), base));
            out.threadTabOpacity = op;
          }
          var ta = document.querySelector('[data-testid="composer-card"] textarea');
          if (ta && paneBg) {
            var cardBg = over(toRgb(getComputedStyle(ta.closest('[data-testid="composer-card"]')).backgroundColor), paneBg.rgb);
            var ph = toRgb(getComputedStyle(ta, "::placeholder").color);
            out.placeholder = r2(ratio(over(ph, cardBg), cardBg));
          }
          var mt = document.querySelector('[data-testid="map-tab-map"]');
          if (mt) {
            var mc = toRgb(getComputedStyle(mt).color); out.mapTabRgb = mc ? mc.rgb : null;
            // 文字色必须等于玻璃作用域里的亮 brand(--brand-rgb):浅色的 text-brand 覆盖(读 brand-dark)落到深玻璃上
            // 只有 4.4:1。对比度按「亮 brand 字压在自己的 20% 色底上」算,玻璃底取浅色下实测的 14 21 13
            // (玻璃是半透明 + 背景模糊,计算样式拿不到真实底色)。
            var brandRgb = getComputedStyle(mt).getPropertyValue("--brand-rgb").trim().split(/\\s+/).map(parseFloat);
            out.mapTabBrandRgb = brandRgb;
            out.mapTabMatchesGlassBrand = !!mc && brandRgb.length === 3 && brandRgb.every(function(v) { return !isNaN(v); }) &&
              mc.rgb.every(function(v, i) { return Math.abs(v - brandRgb[i]) <= 1; });
            out.mapTabContrast = mc && out.mapTabMatchesGlassBrand ? r2(ratio(mc.rgb, mc.rgb.map(function(v, i) { return v * 0.2 + [14, 21, 13][i] * 0.8; }))) : null;
          }
        } catch (e) { out.error = String(e); } finally { html.className = orig; }
        return out;
      })()
    `, 15_000) ?? {};
    const cp: Bag = contrastProbe;
    const mtRgb: number[] | null = Array.isArray(cp.mapTabRgb) ? cp.mapTabRgb : null;

    // 清场:删掉 ① 建的会话(接口直删,不走菜单——菜单会再弹一条胶囊)
    const createdDeleted = tp.createdId
      ? await jsTimeout(win.webContents, `window.api.threadDelete(${JSON.stringify(tp.createdId as string)}).then(function() { return true; }).catch(function() { return false; })`, 10_000).catch(() => false)
      : false;

    results.push({
      name: "ui-polish: toast is centred on the chat pane and lands below both top rows (never over the thread tabs or the notebook tab bar), still above drawers",
      ok: tp.error === undefined && tp.tier === "T1" && typeof tp.toastCenter === "number" && typeof tp.chatCenter === "number" &&
        Math.abs(tp.toastCenter - tp.chatCenter) <= 2 &&
        tp.overlapsThreadRow === false && tp.overlapsNotebookTabs === false &&
        typeof tp.toast?.top === "number" && (tp.threadRowBottom == null || tp.toast.top >= tp.threadRowBottom) &&
        (tp.notebookTabs == null || !tp.notebookTabs.present || tp.toast.top >= tp.notebookTabs.bottom) &&
        Number(tp.toastZ) > Number(tp.drawerZ) && createdDeleted === true &&
        // 布局变化后跟着重新落位(且中栏真的动了——没动就是这半截空转)
        tp.afterToggle?.toastAlive === true && typeof tp.afterToggle.chatCenter === "number" &&
        Math.abs(tp.afterToggle.chatCenter - tp.chatCenter) > 40 &&
        typeof tp.afterToggle.toastCenter === "number" && Math.abs(tp.afterToggle.toastCenter - tp.afterToggle.chatCenter) <= 2 &&
        tp.afterToggle.overlapsThreadRow === false && tp.afterToggle.overlapsNotebookTabs === false &&
        (tp.afterToggle.notebookTabsBottom == null || tp.afterToggle.toastTop >= tp.afterToggle.notebookTabsBottom),
      detail: { ...tp, createdDeleted },
    });
    results.push({
      name: "ui-polish: light-theme text that failed WCAG AA now clears 4.5:1 (inactive thread tab, composer placeholder, rail tab on dark glass)",
      ok: cp.error === undefined && typeof cp.threadTab === "number" && cp.threadTab >= 4.5 &&
        typeof cp.placeholder === "number" && cp.placeholder >= 4.5 &&
        mtRgb != null && mtRgb.length === 3 && mtRgb[1] >= 160 && mtRgb[0] <= 88 &&
        // 左栏玻璃上的选中标签:读玻璃作用域的亮 brand,名义对比 ≥4.5(此前只卡 RGB 范围,4.4:1 也能过)
        cp.mapTabMatchesGlassBrand === true && typeof cp.mapTabContrast === "number" && cp.mapTabContrast >= 4.5,
      detail: cp,
    });

    // ③ 右栏标题去重:面板标题只在「课文首个标题与它同文」时视觉隐藏,kicker 一律不再渲染。
    //    同文分支用第一颗可学球(种子里解锁的课时都以「# 课时标题」开头)。异文分支没有天然样本(锁住的球点不动),
    //    借 T-MATH 同款手法:临时把这一课的正文换成「以另一个标题开头的课文」,切走再切回;跑完恢复原正文并再切
    //    一次。三次读数 = 同文 → 异文 → 恢复后同文(第三次同时证明现场清理干净,界面回到原正文)。
    const dedupJs = `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var out = {};
        var norm = function(s) { return String(s || "").replace(/\\s+/g, " ").trim().toLowerCase(); };
        try {
          var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
            .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
          if (balls.length < 2) { out.error = "need 2 enabled lesson balls"; return out; }
          balls[1].click(); await sleep(450);
          balls[0].click();
          var titleEl = null, first = null;
          for (var k = 0; k < 30; k++) {
            await sleep(150);
            titleEl = document.querySelector('[data-testid="node-content-title"]');
            var prose = document.querySelector('[data-testid="notebook-panel"] .prose');
            var blocks = prose ? prose.children : [];
            if (titleEl && titleEl.textContent && blocks.length) { first = /^H[1-6]$/.test(blocks[0].tagName) ? blocks[0] : null; break; }
          }
          if (!titleEl) { out.error = "no-title"; return out; }
          await sleep(300);
          var tb = titleEl.getBoundingClientRect();
          var fb = first ? first.getBoundingClientRect() : null;
          var wrap = titleEl.parentElement;
          var prev = wrap ? wrap.previousElementSibling : null;
          out.title = norm(titleEl.textContent);
          out.firstHeading = first ? norm(first.textContent) : null;
          out.domDup = !!(first && out.firstHeading === out.title);
          out.titleRect = [Math.round(tb.width * 10) / 10, Math.round(tb.height * 10) / 10];
          out.titleHidden = tb.width <= 2 && tb.height <= 2;
          out.firstHeadingVisible = first ? (fb.width > 20 && fb.height > 10) : null;
          out.kicker = prev && /uppercase/.test(String(prev.className)) ? norm(prev.textContent) : null;
        } catch (e) { out.error = String(e); }
        return out;
      })()
    `;
    const dedupReads: Bag[] = [];
    let dedupError: string | undefined;
    try {
      const firstBallId = await jsTimeout(win.webContents, `
        (function(){ var b = Array.prototype.filter.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'), function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); })[0];
          return b ? (b.getAttribute('data-testid') || '').replace('map-node-', '') : null; })()
      `) as string | null;
      const row = firstBallId
        ? getDb().select({ id: contentNodes.id, content: contentNodes.content }).from(contentNodes)
            .where(and(eq(contentNodes.courseId, "seed-lookatstudy-guide"), like_(contentNodes.id, `${firstBallId}%`))).all()[0]
        : undefined;
      if (!row) dedupError = "node unresolved";
      else {
        const orig = row.content ?? "";
        dedupReads.push((await jsTimeout(win.webContents, dedupJs, 45_000)) ?? {});
        getDb().update(contentNodes).set({ content: "# 这段课文从另一个小节讲起\n\n正文第一段。\n\n## 小节" }).where(eq(contentNodes.id, row.id)).run();
        markDirty();
        try { dedupReads.push((await jsTimeout(win.webContents, dedupJs, 45_000)) ?? {}); }
        finally {
          getDb().update(contentNodes).set({ content: orig }).where(eq(contentNodes.id, row.id)).run();
          markDirty();
          dedupReads.push((await jsTimeout(win.webContents, dedupJs, 45_000)) ?? {});
        }
      }
    } catch (e) { dedupError = String(e); }
    const [sameCase = {}, distinctCase = {}, restoredCase = {}] = dedupReads;
    const dedupCaseOk = (c: Bag, dup: boolean) =>
      c.error === undefined && c.kicker === null && c.titleHidden === dup && (c.firstHeadingVisible ?? true) !== false;
    results.push({
      name: "ui-polish: notebook panel drops the kicker and hides its own title only when the lesson opens with the same heading",
      ok: dedupError === undefined && dedupCaseOk(sameCase, true) && sameCase.domDup === true &&
        dedupCaseOk(distinctCase, false) && distinctCase.domDup === false &&
        dedupCaseOk(restoredCase, true) && restoredCase.domDup === true,
      detail: { error: dedupError, same: sameCase, distinct: distinctCase, restored: restoredCase },
    });
  }

  // ── ui-polish 批次 4:笔记标签页支持方向键(真实按键)──────────────────────────────
  // 此前三个标签是没有 tabIndex 约定的 button(role=tab):方向键 / Home / End 全无反应,键盘用户只能
  // 一路 Tab。真实按键(sendInputEvent):→ 右移并自动激活、到尾回绕;← 左移;End / Home 跳尾 / 首。
  // 漫游 tabindex:只有当前标签在 Tab 序里(aria-selected=false 的标签 tabIndex=-1);
  // tabpanel 的 aria-labelledby 指向当前标签。结束时点回「讲解」(后面的断言读讲解区)。
  {
    const tapKey = async (keyCode: string) => {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode });
      await new Promise((r) => setTimeout(r, 40));
      win.webContents.sendInputEvent({ type: "keyUp", keyCode });
      await new Promise((r) => setTimeout(r, 160));
    };
    const tabStateJs = `
      (function() {
        var tabs = document.querySelectorAll('[data-testid="notebook-tabs"] [role="tab"]');
        var sel = document.querySelector('[data-testid="notebook-tabs"] [role="tab"][aria-selected="true"]');
        var a = document.activeElement;
        var panel = document.querySelector('[data-testid="notebook-panel"] [role="tabpanel"]');
        return {
          selected: sel ? sel.getAttribute('data-testid') : null,
          selectedId: sel ? sel.id : null,
          focus: a ? (a.getAttribute('data-testid') || a.tagName) : null,
          focusIsTab: !!(a && a.getAttribute('role') === 'tab'),
          inactiveInTabOrder: Array.prototype.filter.call(tabs, function(b){ return b.getAttribute('aria-selected') !== 'true' && b.tabIndex === 0; }).length,
          panelLabelledBy: panel ? panel.getAttribute('aria-labelledby') : null,
        };
      })()
    `;
    const steps: Array<Record<string, any>> = [];
    let tabError: string | undefined;
    try {
      win.focus();
      win.webContents.focus();
      await jsTimeout(win.webContents, `(function(){ var b = document.querySelector('[data-testid="tab-content"]'); if (b) b.focus(); return true; })()`);
      await new Promise((r) => setTimeout(r, 120));
      steps.push({ key: "(起点:聚焦「讲解」)", ...(await jsTimeout(win.webContents, tabStateJs)) });
      for (const key of ["Right", "Right", "Right", "Left", "End", "Home"]) {
        await tapKey(key);
        steps.push({ key, ...(await jsTimeout(win.webContents, tabStateJs)) });
      }
    } catch (e) {
      tabError = String(e);
    }
    // 还原:点回「讲解」标签(点标签是既有交互,不依赖方向键)
    await jsTimeout(win.webContents, `(function(){ var b = document.querySelector('[data-testid="tab-content"]'); if (b && b.getAttribute('aria-selected') !== 'true') b.click(); return true; })()`).catch(() => {});
    // 期望序列:讲解 → 笔记 → 黑板 →(回绕)讲解 →(← 回绕)黑板 → End 黑板 → Home 讲解
    const expected = ["tab-content", "tab-notes", "tab-board", "tab-content", "tab-board", "tab-board", "tab-content"];
    const ok = tabError === undefined && steps.length === expected.length
      && steps.every((s, i) => s.error === undefined && s.selected === expected[i] && s.focus === expected[i] && s.focusIsTab === true)
      && steps[expected.length - 1]?.inactiveInTabOrder === 0
      && steps[expected.length - 1]?.panelLabelledBy === steps[expected.length - 1]?.selectedId
      && !!steps[expected.length - 1]?.selectedId;
    results.push({
      name: "ui-polish: notebook tabs move and activate with arrow keys",
      ok,
      detail: { error: tabError, expected, steps },
    });
  }

  // ── ui-polish 批次 3b:图卡默认适屏 / 图卡工具钮触屏命中区(可见盒子不变)──────────────
  // 载体是播种阶段种下的第二张图卡「UI test wide flowchart」(三条并行链,最长路径 7 个节点,ELK 无论
  // 怎么排都远宽于卡片)。画布按课程整体加载(切节点不重拉),所以不能跑测到一半改库,只能在播种时种好。
  // 笔记 tab 的理解区默认折叠(grid-template-rows: 0fr,内容在 DOM 里但被裁)——量命中区必须先展开。
  // 读数:首渲 → 点放大 → 点复位 → 再等一会儿(适屏值稳定)。然后开/关触屏模拟量同一排工具钮:
  // 可见盒子必须一个像素不变,命中区靠伪元素外扩到 44。跑完收回理解区、回讲解 tab(现场卫生)。
  {
    type Bag = Record<string, any>;
    const openJs = `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var tabs = document.querySelectorAll('[data-testid="notebook-tabs"] button');
        if (!(tabs.length > 1)) return { error: "no notebook tabs" };
        tabs[1].click();
        var zone = null;
        for (var i = 0; i < 40 && !zone; i++) { await sleep(150); zone = document.querySelector('[data-testid="zone-understand-toggle"]'); }
        if (!zone) return { error: "no understand zone" };
        if (zone.getAttribute('aria-expanded') !== 'true') zone.click();
        var svg = null;
        for (var j = 0; j < 80; j++) {
          await sleep(250);
          var cards = document.querySelectorAll('[data-testid="notebook-panel"] [data-testid="artifact-mermaid"]');
          for (var k = 0; k < cards.length; k++) {
            var h = cards[k].querySelector('h3');
            if (h && h.textContent === 'UI test wide flowchart') svg = cards[k].querySelector('[data-testid="mermaid-svg"] svg');
          }
          if (svg) break;
        }
        if (!svg) return { error: "wide diagram not rendered" };
        await sleep(700); // 折叠展开的 200ms 过渡走完
        return { expandedByTest: zone.getAttribute('aria-expanded') };
      })()
    `;
    // 所有读数限定在那张宽图卡里(理解区里还有播种的另一张小图卡)
    const fitJs = `
      (function() {
        var card = null;
        var cards = document.querySelectorAll('[data-testid="notebook-panel"] [data-testid="artifact-mermaid"]');
        for (var i = 0; i < cards.length; i++) { var h = cards[i].querySelector('h3'); if (h && h.textContent === 'UI test wide flowchart') card = cards[i]; }
        var area = card ? card.querySelector('[data-testid="mermaid-render-area"]') : null;
        var svg = area ? area.querySelector('[data-testid="mermaid-svg"] svg') : null;
        var label = card ? card.querySelector('[data-testid="mermaid-zoom-reset"]') : null;
        if (!area || !svg || !label) return { error: "diagram gone" };
        var cs = getComputedStyle(area);
        var b = svg.getBoundingClientRect();
        var vb = svg.viewBox.baseVal;
        return {
          mode: area.getAttribute('data-zoom-mode'),
          label: label.textContent,
          clientW: area.clientWidth, scrollW: area.scrollWidth, clientH: area.clientHeight, scrollH: area.scrollHeight,
          innerW: area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
          svgW: b.width, svgH: b.height, naturalW: vb.width, naturalH: vb.height,
        };
      })()
    `;
    const toolbarJs = `
      (function() {
        var ids = ["mermaid-zoom-out", "mermaid-zoom-reset", "mermaid-zoom-in", "mermaid-expand"];
        var card = null;
        var cards = document.querySelectorAll('[data-testid="notebook-panel"] [data-testid="artifact-mermaid"]');
        for (var i = 0; i < cards.length; i++) { var h = cards[i].querySelector('h3'); if (h && h.textContent === 'UI test wide flowchart') card = cards[i]; }
        if (!card) return { error: "wide card gone" };
        card.scrollIntoView({ block: "center" });
        var out = { buttons: {}, hit: {}, coarse: window.matchMedia("(pointer: coarse)").matches };
        var els = {}, cx = {}, cy = {};
        ids.forEach(function(id) {
          var el = card.querySelector('[data-testid="' + id + '"]');
          if (!el) return;
          var b = el.getBoundingClientRect();
          els[id] = el; cx[id] = b.left + b.width / 2; cy[id] = b.top + b.height / 2;
          out.buttons[id] = { w: Math.round(b.width * 100) / 100, h: Math.round(b.height * 100) / 100, cx: cx[id], cy: cy[id] };
        });
        var owner = function(x, y) {
          var e = document.elementFromPoint(x, y);
          while (e && ids.every(function(id) { return els[id] !== e; })) e = e.parentElement;
          if (!e) return null;
          return ids.filter(function(id) { return els[id] === e; })[0] || null;
        };
        ids.forEach(function(id) {
          if (!els[id]) return;
          // 中心四向各 21px(合计 42,留 1px 给布局小数):外扩到 44 的命中区在这个半径内都归这个钮
          out.hit[id] = { l: owner(cx[id] - 21, cy[id]), r: owner(cx[id] + 21, cy[id]), u: owner(cx[id], cy[id] - 21), d: owner(cx[id], cy[id] + 21) };
        });
        var probe = els["mermaid-zoom-reset"] ? document.elementFromPoint(cx["mermaid-zoom-reset"], cy["mermaid-zoom-reset"]) : null;
        out.atResetCentre = probe ? (probe.tagName + "." + String(probe.className).slice(0, 40)) : null;
        return out;
      })()
    `;
    const wideClick = (testid: string) => `
      (function(){
        var cards = document.querySelectorAll('[data-testid="notebook-panel"] [data-testid="artifact-mermaid"]');
        for (var i = 0; i < cards.length; i++) {
          var h = cards[i].querySelector('h3');
          if (h && h.textContent === 'UI test wide flowchart') { var b = cards[i].querySelector('[data-testid="${testid}"]'); if (b) b.click(); }
        }
      })()
    `;
    const closeJs = `
      (function(){
        var zone = document.querySelector('[data-testid="zone-understand-toggle"]');
        if (zone && zone.getAttribute('aria-expanded') === 'true') zone.click();
        var t = document.querySelectorAll('[data-testid="notebook-tabs"] button');
        if (t.length && t[0]) t[0].click();
      })()
    `;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const f: Bag = {};
    let fitErr: string | undefined;
    let opened = false;
    try {
      const o: Bag = (await jsTimeout(win.webContents, openJs, 60_000)) ?? {};
      if (o.error) throw new Error(String(o.error));
      opened = true;
      f.first = await jsTimeout(win.webContents, fitJs);
      await jsTimeout(win.webContents, wideClick("mermaid-zoom-in"));
      await pause(300);
      f.zoomed = await jsTimeout(win.webContents, fitJs);
      await jsTimeout(win.webContents, wideClick("mermaid-zoom-reset"));
      await pause(300);
      f.reset = await jsTimeout(win.webContents, fitJs);
      await pause(900);
      f.settled = await jsTimeout(win.webContents, fitJs);
      const dbg = win.webContents.debugger;
      try { dbg.attach("1-3"); } catch { /* 已 attach */ }
      f.fine = await jsTimeout(win.webContents, toolbarJs);
      try {
        await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await pause(450);
        f.coarse = await jsTimeout(win.webContents, toolbarJs);
      } finally {
        try { await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: false }); } catch { /* 留给下一块 */ }
      }
      await pause(450);
      f.restored = await jsTimeout(win.webContents, toolbarJs);
    } catch (e) { fitErr = String(e); }
    finally {
      if (opened) await jsTimeout(win.webContents, closeJs).catch(() => {});
    }
    const n1: Bag = f.first ?? {}, z1: Bag = f.zoomed ?? {}, r1: Bag = f.reset ?? {}, s1: Bag = f.settled ?? {};
    const pct = (x: Bag) => parseInt(String(x.label ?? ""), 10);
    const fitOk = n1.naturalW > n1.innerW + 40 && n1.mode === "fit" && n1.scrollW <= n1.clientW + 1 &&
      n1.svgW <= n1.innerW + 0.5 && n1.svgW >= n1.innerW - n1.naturalW * 0.01 - 1 &&
      pct(n1) < 100 && pct(n1) === Math.round((n1.svgW / n1.naturalW) * 100) &&
      z1.mode === "manual" && z1.svgW > n1.svgW + 10 && pct(z1) > pct(n1) &&
      r1.mode === "fit" && Math.abs(r1.svgW - n1.svgW) < 0.5 && r1.label === n1.label &&
      s1.label === n1.label && s1.scrollW === n1.scrollW;
    results.push({
      name: "ui-polish: a diagram wider than its card fits on first render (no horizontal scroll), still zoomable, reset returns to fit",
      ok: fitErr === undefined && fitOk,
      detail: { error: fitErr, first: n1, zoomed: z1, reset: r1, settled: s1 },
    });
    const ids = ["mermaid-zoom-out", "mermaid-zoom-reset", "mermaid-zoom-in", "mermaid-expand"];
    const fine: Bag = f.fine ?? {}, coarse: Bag = f.coarse ?? {}, restored: Bag = f.restored ?? {};
    const sameSize = (a: Bag, b: Bag) => ids.every((id) => a.buttons?.[id] && b.buttons?.[id] &&
      Math.abs(a.buttons[id].w - b.buttons[id].w) < 0.02 && Math.abs(a.buttons[id].h - b.buttons[id].h) < 0.02);
    const centreGap = (a: string, b: string) => (coarse.buttons?.[a] && coarse.buttons?.[b] ? coarse.buttons[b].cx - coarse.buttons[a].cx : 0);
    const fullHit = ids.every((id) => coarse.hit?.[id] && ["l", "r", "u", "d"].every((k) => coarse.hit[id][k] === id));
    const toolbarOk = fine.coarse === false && coarse.coarse === true && restored.coarse === false &&
      sameSize(fine, coarse) && sameSize(fine, restored) && fullHit &&
      centreGap("mermaid-zoom-out", "mermaid-zoom-reset") >= 44 && centreGap("mermaid-zoom-reset", "mermaid-zoom-in") >= 44 &&
      centreGap("mermaid-zoom-in", "mermaid-expand") >= 44 &&
      // 细指针下邻居只隔 4px、也没有外扩:右探针落在复位钮上、左探针落空(证明模拟开关真的翻转了命中区)
      fine.hit?.["mermaid-zoom-out"]?.r === "mermaid-zoom-reset" && fine.hit?.["mermaid-zoom-out"]?.l !== "mermaid-zoom-out";
    results.push({
      name: "ui-polish: diagram toolbar buttons keep their visible size on touch screens while their hit area grows to 44",
      ok: fitErr === undefined && toolbarOk,
      detail: { error: fitErr, fine, coarse, restored },
    });

    // 复习抽屉层级:种子里有逾期项——到期区必须是抽屉里的主行动(品牌 3D 按钮、课名不截断、排在「交错复习」
    // 之前),交错复习退为中性;每一行章节都有进度条,0% 是空槽(不画存根)。只读不动,读完关抽屉。
    const reviewJs = `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var out = {};
        try {
          var badge = document.querySelector('[data-testid="map-review-badge"]');
          if (!badge) { out.error = "no map-review-badge"; return out; }
          badge.click();
          var panel = null;
          for (var i = 0; i < 40 && !panel; i++) { await sleep(150); panel = document.querySelector('[data-testid="review-panel"]'); }
          if (!panel) { out.error = "no review panel"; return out; }
          await sleep(300);
          var chips = Array.prototype.slice.call(panel.querySelectorAll('[data-testid^="review-overdue-"]'));
          out.overdueCount = chips.length;
          var top = function(el) { return Math.round(el.getBoundingClientRect().top * 10) / 10; };
          if (chips[0]) {
            var cs = getComputedStyle(chips[0]);
            out.chip = { bg: cs.backgroundColor, whiteSpace: cs.whiteSpace, maxWidth: cs.maxWidth, scrollW: chips[0].scrollWidth, clientW: chips[0].clientWidth, top: top(chips[0]), titleLen: (chips[0].textContent || "").length };
          }
          var il = panel.querySelector('[data-testid="review-interleave"]');
          if (il) out.interleave = { bg: getComputedStyle(il).backgroundColor, top: top(il) };
          out.sections = Array.prototype.slice.call(panel.querySelectorAll('button[data-testid^="review-section-"]')).map(function(b) {
            var bar = b.querySelector('[data-testid="review-section-progress"]');
            var fill = bar ? bar.firstElementChild.firstElementChild : null;
            return { hasBar: !!bar, label: bar ? (bar.lastElementChild.textContent || "").trim() : null, fillW: fill ? Math.round(fill.getBoundingClientRect().width * 10) / 10 : null };
          });
        } catch (e) { out.error = String(e); }
        finally { var c = document.querySelector('[data-testid="review-close"]'); if (c) c.click(); }
        return out;
      })()
    `;
    let review: Bag = {};
    try { review = (await jsTimeout(win.webContents, reviewJs, 30_000)) ?? {}; } catch (e) { review = { error: String(e) }; }
    const rvChip: Bag = review.chip ?? {}, rvIl: Bag = review.interleave ?? {};
    const sections: Bag[] = review.sections ?? [];
    const reviewOk = review.error === undefined && review.overdueCount >= 1 &&
      typeof rvChip.bg === "string" && typeof rvIl.bg === "string" && rvChip.bg !== rvIl.bg &&
      typeof rvChip.top === "number" && typeof rvIl.top === "number" && rvChip.top < rvIl.top &&
      rvChip.whiteSpace === "normal" && ["none", "100%"].includes(rvChip.maxWidth) && typeof rvChip.scrollW === "number" && rvChip.scrollW <= rvChip.clientW + 1 &&
      sections.length >= 1 && sections.every((s) => s.hasBar === true) &&
      sections.filter((s) => s.label === "0%").every((s) => typeof s.fillW === "number" && s.fillW <= 0.5);
    results.push({
      name: "ui-polish: review drawer puts due lessons first (brand buttons, full titles) and shows a progress bar on every section row",
      ok: reviewOk,
      detail: { ...review, zeroRows: sections.filter((s) => s.label === "0%").length },
    });

    // 导入面板底衬:面板透明、文字压在天空上。逐段文字算两样——①它和面板容器之间的「暗底衬」等效不透明度
    // (逐层累乘,只认深色的背景色;面板容器自己的底不算,天空 canvas 画在它上面);②文字自身的等效透明度
    // (颜色 alpha × 祖先 opacity)。① ≥ 0.78 且 ② ≥ 0.60(占位符 0.55)时,按「月亮正压在文字下面」的最坏情形
    // 仍有 ≥ 5:1(verify-ui-polish T22 实算)。细指针下悬浮才出现的导出 / 删除跳过。
    const importJs = `
      (async function() {
        var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
        var out = { texts: [] };
        try {
          var tab = document.querySelector('[data-testid="map-tab-import"]');
          if (!tab) { out.error = "no import tab"; return out; }
          tab.click();
          var panel = null;
          for (var i = 0; i < 40 && !panel; i++) { await sleep(150); panel = document.querySelector('[data-testid="import-panel"]'); }
          if (!panel) { out.error = "no import panel"; return out; }
          if (!panel.querySelector('[data-testid="import-url-section"]')) { var cta = panel.querySelector("button.border-dashed"); if (cta) cta.click(); out.expandedByTest = true; }
          await sleep(500);
          var pr = panel.getBoundingClientRect();
          var parse = function(c) {
            var s = String(c || ""); var o = s.indexOf("("), e = s.lastIndexOf(")");
            if (o < 0 || e < o) return null;
            var p = s.slice(o + 1, e).split(",").map(parseFloat);
            if (p.length < 3 || p.some(function(v) { return isNaN(v); })) return null;
            return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
          };
          var lum = function(c) { var f = function(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
          var seen = new Set();
          var check = function(el, kind) {
            if (!el || seen.has(el)) return;
            seen.add(el);
            var r = el.getBoundingClientRect();
            if (r.width < 6 || r.height < 6 || r.bottom <= pr.top + 2 || r.top >= pr.bottom - 2) return;
            var text = kind === "placeholder" ? (el.getAttribute("placeholder") || "") : Array.from(el.childNodes).filter(function(n) { return n.nodeType === 3; }).map(function(n) { return n.textContent; }).join(" ").trim();
            if (!text) return;
            var opacity = 1; var e = el;
            while (e && e !== document.body) { opacity *= parseFloat(getComputedStyle(e).opacity); e = e.parentElement; }
            if (opacity < 0.05) return;
            if (el.closest(":disabled")) return; // 禁用态的按钮(URL 栏还空着时那颗「导入」):WCAG 对禁用控件不设对比度要求
            var fg = parse(kind === "placeholder" ? getComputedStyle(el, "::placeholder").color : getComputedStyle(el).color);
            if (!fg) return;
            var backing = 0; e = el;
            while (e && e !== panel) {
              var b = parse(getComputedStyle(e).backgroundColor);
              if (b && b.a > 0 && lum(b.rgb) < 0.05) backing = 1 - (1 - backing) * (1 - b.a);
              e = e.parentElement;
            }
            out.texts.push({ text: text.slice(0, 14), kind: kind, white: fg.rgb[0] === 255 && fg.rgb[1] === 255 && fg.rgb[2] === 255, alpha: Math.round(fg.a * opacity * 100) / 100, backing: Math.round(backing * 100) / 100 });
          };
          panel.querySelectorAll("button, p, span, div, label").forEach(function(el) { check(el, "text"); });
          panel.querySelectorAll("input, textarea").forEach(function(el) { check(el, "placeholder"); });
        } catch (e) { out.error = String(e); }
        finally { var back = document.querySelector('[data-testid="map-tab-map"]'); if (back) back.click(); }
        return out;
      })()
    `;
    let importPanel: Bag = {};
    try { importPanel = (await jsTimeout(win.webContents, importJs, 30_000)) ?? {}; } catch (e) { importPanel = { error: String(e) }; }
    const ipTexts: Bag[] = importPanel.texts ?? [];
    // 占位符另走 0.55 的档(上一行注释的口径②),不并进正文 60% 那一组——首版漏了这一刀,断言恒差 0.05
    const whiteTexts = ipTexts.filter((x) => x.white === true && x.kind !== "placeholder");
    const placeholders = ipTexts.filter((x) => x.kind === "placeholder");
    const importOk = importPanel.error === undefined && ipTexts.length >= 8 &&
      ipTexts.every((x) => typeof x.backing === "number" && x.backing >= 0.78) &&
      whiteTexts.length >= 5 && whiteTexts.every((x) => typeof x.alpha === "number" && x.alpha >= 0.6) &&
      placeholders.length >= 1 && placeholders.every((x) => typeof x.alpha === "number" && x.alpha >= 0.55);
    results.push({
      name: "ui-polish: every text in the import panel sits on a dark backing (≥78%) and is at least 60% white",
      ok: importOk,
      detail: importPanel,
    });

    // 导入面板的小控件在触屏上的命中区:课程行「导出 / 删除」(38×19,手机上常显)与来源 tab(35 高,换行成两行)
    // 都靠伪元素外扩到 44。读数口径同批次 2:从中心沿中线 1px 步进数到命中边界,素盒读数 = 真实宽 + 0.98。
    const importTouchJs = `
      (function() {
        var panel = document.querySelector('[data-testid="import-panel"]');
        if (!panel) return { error: "no import panel" };
        var els = Array.prototype.slice.call(panel.querySelectorAll('[data-testid="course-row-export"], [data-testid="course-row-delete"], [data-testid="import-source-tabs"] button'));
        var hitBox = function(el) {
          var b = el.getBoundingClientRect();
          var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
          var hit = function(x, y) { var e = document.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)); };
          var l = 0, r = 0, u = 0, d = 0;
          while (l < 60 && hit(cx - l - 1, cy)) l++;
          while (r < 60 && hit(cx + r + 1, cy)) r++;
          while (u < 60 && hit(cx, cy - u - 1)) u++;
          while (d < 60 && hit(cx, cy + d + 1)) d++;
          return [Math.round((l + r + 0.98) * 10) / 10, Math.round((u + d + 0.98) * 10) / 10];
        };
        return {
          coarse: window.matchMedia("(pointer: coarse)").matches,
          targets: els.map(function(el) {
            var b = el.getBoundingClientRect();
            return { id: el.getAttribute("data-testid") || (el.textContent || "").trim(), visual: [Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10], hit: hitBox(el) };
          }),
        };
      })()
    `;
    let importTouch: Bag = {};
    let importTouchErr: string | undefined;
    try {
      const dbg = win.webContents.debugger;
      try { dbg.attach("1-3"); } catch { /* 已 attach */ }
      await jsTimeout(win.webContents, `(function(){ var t = document.querySelector('[data-testid="map-tab-import"]'); if (t) t.click(); })()`);
      await pause(450);
      try {
        await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await pause(450);
        importTouch = (await jsTimeout(win.webContents, importTouchJs)) ?? {};
      } finally {
        try { await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: false }); } catch { /* 留给下一块 */ }
      }
      await pause(300);
    } catch (e) { importTouchErr = String(e); }
    finally {
      await jsTimeout(win.webContents, `(function(){ var t = document.querySelector('[data-testid="map-tab-map"]'); if (t) t.click(); })()`).catch(() => {});
    }
    const ipTargets: Bag[] = importTouch.targets ?? [];
    const importTouchOk = importTouchErr === undefined && importTouch.error === undefined && importTouch.coarse === true &&
      ipTargets.length >= 5 && ipTargets.every((x) => Array.isArray(x.hit) && x.hit[0] >= 43.5 && x.hit[1] >= 43.5);
    results.push({
      name: "ui-polish: import panel's export / delete buttons and source tabs reach a 44px hit area on touch screens",
      ok: importTouchOk,
      detail: { error: importTouchErr, ...importTouch },
    });
  }

  // T-MATH (v0.19 数学渲染): 把当前课时的正文临时换成含 $..$/$$..$$ 的片段,
  // 切走再切回(强制重渲染)→ 断言 KaTeX 双层结构在场(视觉层+MathML annotation)。
  // 现场清理:恢复原 content(状态卫生,不污染后续步骤)。
  let mathRender: { ok?: boolean; error?: string; [k: string]: unknown } = {};
  try {
    const pick = await jsTimeout(win.webContents, `
      (async function() {
        var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
          .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
        return { nodeId: balls.length ? (balls[0].getAttribute('data-testid') || '').replace('map-node-', '') : null };
      })()
    `);
    let fullNodeId = "";
    if (pick?.nodeId) {
      const rows = getDb().select({ id: contentNodes.id, content: contentNodes.content }).from(contentNodes)
        .where(and(eq(contentNodes.courseId, "seed-lookatstudy-guide"), like_(contentNodes.id, `${pick.nodeId}%`)))
        .all();
      fullNodeId = rows[0]?.id ?? "";
      if (fullNodeId) {
        const orig = rows[0]!.content ?? "";
        getDb().update(contentNodes).set({
          content: "质能方程 $E=mc^2$ 很有名。\n\n行间公式:$$\\\\frac{a}{b}$$\n\n这是正文结尾。",
        }).where(eq(contentNodes.id, fullNodeId)).run();
        markDirty();
        try {
          mathRender = await jsTimeout(win.webContents, `
            (async function() {
              var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
              try {
                var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
                  .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
                if (balls.length < 2) return { ok: false, error: 'need 2 balls' };
                balls[1].click(); await sleep(500);
                balls[0].click(); await sleep(900);
                var katex = document.querySelectorAll('.katex').length;
                var vis = document.querySelectorAll('.katex .katex-html').length;
                var ann = document.querySelectorAll('.katex .katex-mathml annotation').length;
                return { ok: katex >= 2 && vis >= 2 && ann >= 2, katex: katex, vis: vis, ann: ann };
              } catch (e) { return { ok: false, error: String(e) }; }
            })()
          `);
        } finally {
          getDb().update(contentNodes).set({ content: orig }).where(eq(contentNodes.id, fullNodeId)).run();
          markDirty();
          // 恢复后再切一次,让界面回到原正文
          await jsTimeout(win.webContents, `
            (async function() {
              var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
              var balls = Array.prototype.slice.call(document.querySelectorAll('button[data-testid^="map-node-"]:enabled'))
                .filter(function(b){ return !/exam/.test(b.getAttribute('data-testid') || ''); });
              if (balls.length >= 2) { balls[1].click(); await sleep(300); balls[0].click(); }
            })()
          `);
        }
      } else {
        mathRender = { ok: false, error: "node unresolved" };
      }
    } else {
      mathRender = { ok: false, error: "no lesson ball" };
    }
  } catch (e) {
    mathRender = { error: String(e) };
  }
  results.push({
    name: "math render: lesson content with $..$/$$..$$ renders KaTeX (visual + MathML annotation)",
    ok: mathRender?.ok === true,
    detail: mathRender,
  });


  // 原 🤔 卡点 toggle+表单已撤(friction 折进"我没太懂"巩固选择)。
  // 巩固选择的"内容"由 verify-starter-prompts 覆盖;"语境前不出现"由 App 的 prop 门控(tsc 保证)。

  // T8c (v0.2 设置抽屉): 点 header settings → settings-drawer 出现
  const settingsDrawer = await jsTimeout(win.webContents, `
    (async function() {
      try {
        const btn = document.querySelector('[data-testid="header-settings"]');
        if (!btn) return { ok: false, reason: "settings btn not found" };
        btn.click();
        await new Promise(r => setTimeout(r, 300));
        const drawer = document.querySelector('[data-testid="settings-drawer"]');
        const closeBtn = document.querySelector('[data-testid="settings-close"]');
        // 关回去
        if (closeBtn) { closeBtn.click(); await new Promise(r => setTimeout(r, 200)); }
        return { ok: !!drawer };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "header settings → settings-drawer opens (设置抽屉)",
    ok: settingsDrawer?.ok === true,
    detail: settingsDrawer,
  });

  // v0.26 抽屉手机最小宽适配:窗口压到 420px(手机浏览器视口,不受桌面 minWidth
  // 560 保护)分别开设置/复习抽屉,断言抽屉滚动容器零水平溢出(布局在手机端
  // 不破);测完立即恢复 1280 宽,不污染后续断言。
  {
    await resizeViewport(win, 420, 800);
    await new Promise((r) => setTimeout(r, 400));
    const narrowDrawers = await jsTimeout(win.webContents, `
      (async function() {
        function overflowOf(sel) {
          var root = document.querySelector(sel);
          if (!root) return { present: false };
          var panel = root.querySelector('[role="dialog"]') || root;
          var scroller = panel.querySelector(".overflow-y-auto") || panel;
          return {
            present: true,
            sw: scroller.scrollWidth, cw: scroller.clientWidth,
            pw: panel.getBoundingClientRect().width,
            docSw: document.documentElement.scrollWidth, vw: window.innerWidth,
          };
        }
        function open(sel) {
          var btn = document.querySelector(sel);
          if (btn) btn.click();
        }
        var out = {};
        try {
          open('[data-testid="header-settings"]');
          await new Promise(function(r){ setTimeout(r, 500); });
          out.settings = overflowOf('[data-testid="settings-drawer"]');
          var close = document.querySelector('[data-testid="settings-close"]');
          if (close) { close.click(); await new Promise(function(r){ setTimeout(r, 300); }); }
          // 复习抽屉:420px 已是 T3 单栏,先切到地图栏再点复习徽章(徽章在 MapRail);
          // 入口不在就跳过该半场,只测设置半场
          var railBtn = document.querySelector('[data-testid="t3-btn-rail"]');
          if (railBtn) { railBtn.click(); await new Promise(function(r){ setTimeout(r, 500); }); }
          var revBtn = document.querySelector('[data-testid="map-review-badge"]');
          if (revBtn) {
            revBtn.click();
            await new Promise(function(r){ setTimeout(r, 500); });
            out.review = overflowOf('[data-testid="review-drawer"]');
            var rclose = document.querySelector('[data-testid="review-close"]');
            if (rclose) { rclose.click(); await new Promise(function(r){ setTimeout(r, 300); }); }
          }
        } catch (e) { out.error = String(e); }
        return out;
      })()
    `).catch(() => null);
    await resizeViewport(win, 1280, 800);
    await new Promise((r) => setTimeout(r, 400));
    const sOk = narrowDrawers?.settings?.present === true
      && narrowDrawers.settings.sw <= narrowDrawers.settings.cw + 1
      && narrowDrawers.settings.docSw <= narrowDrawers.settings.vw + 1;
    const rOk = !narrowDrawers?.review || (narrowDrawers.review.present === true
      && narrowDrawers.review.sw <= narrowDrawers.review.cw + 1
      && narrowDrawers.review.docSw <= narrowDrawers.review.vw + 1);
    results.push({
      name: "drawers: no horizontal overflow at 420px phone viewport (settings + review)",
      ok: sOk && rOk,
      detail: narrowDrawers,
    });
  }

  // T9 (M3): 切到 dashboard 视图 → 仪表盘渲染（3 stat 卡 + 热力图行）
  const dashboardOk = await jsTimeout(win.webContents, `
    (async function() {
      try {
        // 点 map-tab-map 切到地图视图
        const tab = document.querySelector('[data-testid="map-tab-map"]');
        if (!tab) return { ok: false, reason: "map-tab-map not found" };
        tab.click();
        await new Promise(r => setTimeout(r, 300));
        // v0.3:地图路径渲染——map-path 存在 + 至少 1 个 section + 节点
        const mapPath = document.querySelector('[data-testid="map-path"]');
        const sections = document.querySelectorAll('[data-testid^="map-section-"]').length;
        const nodes = document.querySelectorAll('[data-testid^="map-node-"]').length;
        return { ok: !!mapPath && sections >= 1 && nodes >= 1, sections, nodes };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "map-view-map renders path + sections + nodes",
    ok: dashboardOk?.ok === true,
    detail: dashboardOk,
  });

  // T9b (种子双语): 种子课程自带 en 翻译 → 🌐 切换器可见,切到 English 后按钮标签跟随。
  // 翻译内容的正确性由 verify-seed-bilingual.mjs 在 DB 层断言,这里测渲染链路(IPC→状态→DOM)。
  const langSwitch = await jsTimeout(win.webContents, `
    (async function() {
      try {
        const btn = document.querySelector('[data-testid="lang-switcher-btn"]');
        if (!btn) return { ok: false, reason: "lang-switcher-btn not found (seed bilingual broken?)" };
        btn.click();
        await new Promise(r => setTimeout(r, 250));
        const enOpt = document.querySelector('[data-testid="lang-option-en"]');
        if (!enOpt) return { ok: false, reason: "lang-option-en not found" };
        enOpt.click();
        await new Promise(r => setTimeout(r, 500));
        const labelAfter = (btn.textContent || "").trim();
        // 切回原文,不污染后续断言
        btn.click();
        await new Promise(r => setTimeout(r, 250));
        const origOpt = document.querySelector('[data-testid="lang-option-original"]');
        if (origOpt) { origOpt.click(); await new Promise(r => setTimeout(r, 400)); }
        return { ok: labelAfter.indexOf("English") !== -1, labelAfter };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "seed bilingual: 🌐 switcher offers English, label follows selection",
    ok: langSwitch?.ok === true,
    detail: langSwitch,
  });

  // T10 (release): getProviderPresets IPC 返回 ≥5 个 provider
  const presetsCheck = await jsTimeout(win.webContents, 
    `window.api.getProviderPresets().then(p => ({count: p.length})).catch(e => ({count: 0, error: String(e)}))`,
  );
  results.push({
    name: "getProviderPresets IPC returns ≥5 providers",
    ok: presetsCheck?.count >= 5,
    detail: presetsCheck,
  });

  // T11 (release): 导入课程视图渲染 URL 输入 + markdown 切换 + 课程列表
  // v0.7: 导入改左栏 tab → 点 map-tab-import 切面板 → 点"导入新课程"展开表单
  const importOk = await jsTimeout(win.webContents, `
    (async function() {
      try {
        document.querySelector('[data-testid="map-tab-import"]').click();
        await new Promise(r => setTimeout(r, 400));
        document.querySelectorAll('button').forEach(b => { if (b.textContent.includes('导入新课程')) b.click(); });
        for (let i = 0; i < 30; i++) {
          if (document.querySelector('[data-testid="import-url-section"]')) break;
          await new Promise(r => setTimeout(r, 100));
        }
        const urlSection = !!document.querySelector('[data-testid="import-url-section"]');
        const urlInput = !!document.querySelector('[data-testid="repo-url-input"]');
        const importBtn = !!document.querySelector('[data-testid="import-url-btn"]');
        const mdBtns = Array.from(document.querySelectorAll('button')).filter(b => b.textContent.includes('MD')).map(b => ({ text: b.textContent.trim().slice(0, 40), visible: b.offsetWidth > 0, inRail: !!b.closest('.rail-glass') }));
        document.querySelectorAll('button').forEach(b => { if (b.textContent.includes('MD')) b.click(); });
        // 固定 200ms 曾假红(前面用例的布局/渲染工作挤占了 flush):轮询到 3s
        let mdSection = false;
        for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 100)); if (document.querySelector('[data-testid="import-md-section"]')) { mdSection = true; break; } }
        // 黑匣子:仍没有 MD 区块时,单点重试(重新查询)+ 记录按钮状态与点击后的落点
        let mdRetry = null;
        if (!mdSection) {
          const again = Array.from(document.querySelectorAll('[data-testid="import-source-tabs"] button')).find(b => b.textContent.includes('MD'));
          if (again) {
            again.click();
            for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 100)); if (document.querySelector('[data-testid="import-md-section"]')) { mdSection = true; break; } }
            mdRetry = { disabled: again.disabled, cls: (again.getAttribute('class') || '').slice(0, 100), switched: mdSection, strip: Array.from(document.querySelectorAll('[data-testid="import-source-tabs"] button')).map(b => b.textContent.trim().slice(0, 12)) };
          } else mdRetry = { again: 'no-md-btn-in-strip' };
        }
        const courseList = document.querySelectorAll('[data-testid="course-list"] > *').length;
        return { ok: urlSection && urlInput && importBtn && mdSection, urlSection, urlInput, mdSection, courseList, mdBtns, vw: window.innerWidth, mdRetry };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "import view: URL import + markdown paste + course list",
    ok: importOk?.ok === true,
    detail: importOk,
  });

  // T12 (v0.2): 设置移到 Header 齿轮 + 左栏导航三视图 + 中栏 chat-stream
  const layoutOk = await jsTimeout(win.webContents, `
    (async function() {
      try {
        document.querySelector('[data-testid="map-tab-map"]').click();
        await new Promise(r => setTimeout(r, 300));
        const headerSettings = !!document.querySelector('[data-testid="header-settings"]');
        const navTree = !!document.querySelector('[data-testid="map-tab-map"]');
        const navImport = !!document.querySelector('[data-testid="map-tab-import"]');
        return { ok: headerSettings && navTree && navImport, headerSettings, navTree, navImport };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "v0.2 layout: header settings + nav 3-views + chat-stream",
    ok: layoutOk?.ok === true,
    detail: layoutOk,
  });

  // T13 (M2): Cmd+K 命令面板能打开 + 命令列表渲染
  const cmdPalette = await jsTimeout(win.webContents, `
    (async function() {
      try {
        // 切回地图视图(确保命令面板能用)
        document.querySelector('[data-testid="map-tab-map"]').click();
        await new Promise(r => setTimeout(r, 200));
        // 派发 Ctrl+K
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
        // 命令面板是懒加载 chunk,首次打开在负载高的机器上固定等 400ms 不够(2026-12-20 实测假红一次):轮询等到 3s
        for (var w = 0; w < 60; w++) { if (document.querySelector('[data-testid="command-palette"]')) break; await new Promise(r => setTimeout(r, 50)); }
        const palette = document.querySelector('[data-testid="command-palette"]');
        const input = document.querySelector('[data-testid="command-input"]');
        const cmds = document.querySelectorAll('[data-testid^="command-"]').length;
        // 关掉
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return { ok: !!palette && !!input && cmds > 0, palette: !!palette, input: !!input, cmds };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    })()
  `);
  results.push({
    name: "Cmd+K command palette opens with commands (M2)",
    ok: cmdPalette?.ok === true,
    detail: cmdPalette,
  });

  // T14 (M2): notebook tabs 容器存在(讲解/笔记 两标签结构在)
  const artifactTabs = await jsTimeout(win.webContents, `
    document.querySelector('[data-testid="notebook-tabs"]') !== null &&
    document.querySelector('[data-testid="tab-notes"]') !== null
  `);
  results.push({
    name: "notebook panel tabs rendered (content/notes)",
    ok: artifactTabs === true,
  });

  // T15 (v0.3.4): 切到笔记 tab → 三区(理解/记录/练习)toggle 存在且初始折叠
  // 验证:defaultOpen=false 生效(箭头带 -rotate-90 表示折叠态)
  let zoneCollapse: { switched?: boolean; zones?: number; collapsed?: number; titles?: string[]; error?: string } = {};
  try {
    zoneCollapse = await jsTimeout(win.webContents, `
      (function() {
        try {
          var tabBtn = document.querySelector('[data-testid="tab-notes"]');
          if (tabBtn) tabBtn.click();
          return { switched: true };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
    await new Promise((r) => setTimeout(r, 400));
    // 等 React 渲染后,检查三区 toggle 的折叠状态
    const zoneDetail = await jsTimeout(win.webContents, `
      (function() {
        var ids = ["zone-understand-toggle", "zone-note-toggle", "zone-practice-toggle"];
        var toggles = ids.map(function(id){ return document.querySelector('[data-testid="' + id + '"]'); });
        var found = toggles.filter(Boolean);
        // 折叠态:ChevronDown 带 -rotate-90 class;初始应全部折叠
        var collapsed = toggles.filter(function(t){
          return t && t.querySelector('svg.lucide-chevron-down, svg[class*="chevron-down"]');
        }).filter(function(t){
          var svg = t.querySelector('svg');
          return svg && svg.className && svg.className.baseVal && svg.className.baseVal.indexOf('-rotate-90') >= 0;
        }).length;
        var titles = toggles.map(function(t){ return t ? t.textContent : null; });
        return { zones: found.length, collapsed: collapsed, titles: titles };
      })()
    `);
    zoneCollapse = { ...zoneCollapse, ...zoneDetail };
  } catch (e) {
    zoneCollapse = { error: String(e) };
  }
  results.push({
    name: "three zones (理解/记录/练习) collapsed by default after switching to notes tab",
    ok: zoneCollapse?.switched === true && zoneCollapse?.zones === 3 && zoneCollapse?.collapsed === 3,
    detail: zoneCollapse,
  });

  // T16 (v0.8 a11y): 设置抽屉打开后具备 role=dialog + aria-modal(焦点管理语义)
  let drawerA11y: { opened?: boolean; roleDialog?: boolean; ariaModal?: boolean; error?: string } = {};
  try {
    drawerA11y = await jsTimeout(win.webContents, `
      (async function() {
        try {
          var gear = document.querySelector('[data-testid="header-settings"]');
          if (gear) gear.click();
          await new Promise(function(r){ setTimeout(r, 200); });
          var panel = document.querySelector('[data-testid="settings-drawer"] [role="dialog"]');
          return {
            opened: document.querySelector('[data-testid="settings-drawer"]') !== null,
            roleDialog: panel !== null,
            ariaModal: panel ? panel.getAttribute('aria-modal') === 'true' : false,
          };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
  } catch (e) { drawerA11y = { error: String(e) }; }
  results.push({
    name: "settings drawer exposes role=dialog + aria-modal (a11y focus semantics)",
    ok: drawerA11y?.roleDialog === true && drawerA11y?.ariaModal === true,
    detail: drawerA11y,
  });

  // T17 (v0.8 a11y): notebook 标签具备 role=tablist + role=tab(键盘语义)
  const tabRoles = await jsTimeout(win.webContents, `
    document.querySelector('[data-testid="notebook-tabs"] [role="tablist"]') !== null &&
    document.querySelector('[data-testid="tab-content"][role="tab"]') !== null
  `);
  results.push({
    name: "notebook tabs expose role=tablist + role=tab",
    ok: tabRoles === true,
  });

  // T18 (v0.8 i18n): 切到 en 后 map-tab-map 文本变 "Course Map"(响应式 store + en 字典 + 组件订阅)
  let enI18n: { switched?: boolean; mapTabText?: string; error?: string } = {};
  try {
    enI18n = await jsTimeout(win.webContents, `
      (async function() {
        try {
          // 设置抽屉应已由 T16 打开;点 en 语言按钮
          var enBtn = document.querySelector('[data-testid="lang-en"]');
          if (enBtn) enBtn.click();
          await new Promise(function(r){ setTimeout(r, 250); });
          var mt = document.querySelector('[data-testid="map-tab-map"]');
          return { switched: true, mapTabText: mt ? mt.textContent.trim() : null };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
  } catch (e) { enI18n = { error: String(e) }; }
  results.push({
    name: "switching to en reactively updates chrome (map-tab → 'Course Map')",
    ok: enI18n?.mapTabText === "Course Map",
    detail: enI18n,
  });
  // 切回 zh-CN 恢复默认语言(不污染后续会话)
  try {
    await jsTimeout(win.webContents, `
      (async function(){
        var z = document.querySelector('[data-testid="lang-zh-CN"]');
        if (z) z.click();
      })()
    `);
  } catch { /* 非关键 */ }

  // T18b (v0.38): 模型管理弹窗 —— 抽屉模型卡开窗 → 双栏渲染 → 看图 tab → Esc 关窗
  // 2026-09-19 加 stacking 守卫:弹窗必须盖住抽屉(手机端实测曾被抽屉整层盖住——
  // 同为 z-50 时 DOM 序在后的抽屉反超,DOM 存在性断言看不见绘制顺序)
  let modelManager: { opened?: boolean; listCount?: number; detail?: boolean; visionTab?: boolean; stackZ?: string; closed?: boolean; error?: string } = {};
  try {
    modelManager = await jsTimeout(win.webContents, `
      (async function() {
        try {
          // 设置抽屉应仍开着(T16 打开);点抽屉里的模型卡
          var card = document.querySelector('[data-testid="model-card-manage"]');
          if (!card) return { error: "model-card-manage not found (drawer closed?)" };
          card.click();
          // 弹窗是 lazy chunk,轮询等挂载
          var modal = null;
          for (var i = 0; i < 20; i++) {
            modal = document.querySelector('[data-testid="model-manager-modal"]');
            if (modal) break;
            await new Promise(function(r){ setTimeout(r, 150); });
          }
          if (!modal) return { error: "model-manager-modal did not mount" };
          var drawer = document.querySelector('[data-testid="settings-drawer"]');
          var zModal = parseInt(getComputedStyle(modal).zIndex, 10);
          var zDrawer = drawer ? parseInt(getComputedStyle(drawer).zIndex, 10) : -1;
          await new Promise(function(r){ setTimeout(r, 400); }); // 数据自取(presets/key 状态)
          var listRows = document.querySelectorAll('[data-testid="model-manager-list"] button');
          var detail = document.querySelector('[data-testid="model-manager-detail"]');
          // 切看图 tab
          var vtab = document.querySelector('[data-testid="model-manager-tab-vision"]');
          if (vtab) vtab.click();
          await new Promise(function(r){ setTimeout(r, 300); });
          var visionToggle = document.querySelector('[data-testid="multimodal-toggle"]');
          // Esc 关窗
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          await new Promise(function(r){ setTimeout(r, 300); });
          return {
            opened: true,
            listCount: listRows.length,
            detail: detail !== null,
            visionTab: visionToggle !== null,
            stackZ: zModal + ">" + zDrawer,
            closed: document.querySelector('[data-testid="model-manager-modal"]') === null,
          };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
  } catch (e) { modelManager = { error: String(e) }; }
  results.push({
    name: "model manager modal: drawer card opens → two-pane renders → vision tab → Esc closes",
    ok: modelManager?.opened === true && (modelManager?.listCount ?? 0) >= 5 &&
        modelManager?.detail === true && modelManager?.visionTab === true &&
        modelManager?.stackZ !== undefined && parseInt(String(modelManager.stackZ).split(">")[0], 10) > parseInt(String(modelManager.stackZ).split(">")[1] || "-1", 10) &&
        modelManager?.closed === true,
    detail: modelManager,
  });

  // T19 (v0.8 a11y): zone toggle 具备 aria-expanded(屏幕阅读器可读折叠状态)
  let zoneAria: { found?: number; withAriaExpanded?: number; error?: string } = {};
  try {
    zoneAria = await jsTimeout(win.webContents, `
      (function() {
        var ids = ["zone-understand-toggle", "zone-note-toggle", "zone-practice-toggle"];
        var toggles = ids.map(function(id){ return document.querySelector('[data-testid="' + id + '"]'); }).filter(Boolean);
        var withAttr = toggles.filter(function(t){ return t.hasAttribute('aria-expanded'); }).length;
        return { found: toggles.length, withAriaExpanded: withAttr };
      })()
    `);
  } catch (e) { zoneAria = { error: String(e) }; }
  results.push({
    name: "zone toggles expose aria-expanded (collapsible state for screen readers)",
    ok: zoneAria?.found === 3 && zoneAria?.withAriaExpanded === 3,
    detail: zoneAria,
  });

  // T20 (P1.1/P1.3 冷启动门控闭环): 删除 provider + active_provider → 重载 → 手动选课 → 选节点
  // → 应见 keyless-card,不见 start-learning-btn。证明"无 key 点🚀 → 死胡同"已修复。
  // 放后段:需 reload,会破坏后续 DOM 断言所需的页面状态。
  let keyless: { reloaded?: boolean; reselected?: boolean; nodeClicked?: boolean; ready?: boolean; keylessCard?: boolean; startBtn?: boolean; error?: string } = {};
  try {
    const db = getDb();
    db.delete(customProviders).run();
    const apRow = db.select().from(settingsTable).where(eq(settingsTable.key, "active_provider")).get();
    if (apRow) db.delete(settingsTable).where(eq(settingsTable.key, "active_provider")).run();
    win.webContents.reload();
    const reloaded = await waitRender();
    // reload 后回到空选初始态(选择不持久化) → 重新手动选课,再点节点
    const reselected = await selectFirstCourse();
    const clicked = await jsTimeout(win.webContents, `
      (function() {
        var btns = document.querySelectorAll('[data-testid^="map-node-"]');
        for (var i = 0; i < btns.length; i++) { if (!btns[i].disabled) { btns[i].click(); return true; } }
        return false;
      })()
    `);
    await new Promise((r) => setTimeout(r, 700));
    const dom = await jsTimeout(win.webContents, `
      (async function() {
        var ready = await window.api.isAgentReady();
        return {
          ready: !!ready.ready,
          keylessCard: document.querySelector('[data-testid="keyless-card"]') !== null,
          startBtn: document.querySelector('[data-testid="start-learning-btn"]') !== null,
        };
      })()
    `);
    keyless = { reloaded, reselected, nodeClicked: clicked === true, ready: dom?.ready, keylessCard: dom?.keylessCard, startBtn: dom?.startBtn };
  } catch (e) {
    keyless = { error: String(e) };
  }
  results.push({
    name: "keyless cold-start: no provider → keyless-card shown & start-learning-btn hidden (P1.1/P1.3)",
    ok: keyless?.ready === false && keyless?.keylessCard === true && keyless?.startBtn === false,
    detail: keyless,
  });

  // T22 (课程搜索): 搜索药丸 → 全栏面板(树状导航,锁定行 disabled)→ 标题过滤
  // → 点行跳转(面板收起 + 地图球选中环)。种子课 guide-les-1-1「欢迎使用
  // LookatStudy」含"欢迎"且必定可点(首课初始 available)。
  let courseSearch: { btn?: boolean; panel?: boolean; allRows?: number; lockedRow?: boolean; filteredRows?: number; jumped?: boolean; ring?: boolean; closed?: boolean; error?: string } = {};
  try {
    courseSearch = await jsTimeout(win.webContents, `
      (async function() {
        try {
          var btn = document.querySelector('[data-testid="map-search-btn"]');
          if (!btn) return { btn: false };
          btn.click();
          var panel = null;
          for (var i = 0; i < 20; i++) {
            await new Promise(function(r){ setTimeout(r, 100); });
            panel = document.querySelector('[data-testid="course-search-panel"]');
            if (panel) break;
          }
          if (!panel) return { btn: true, panel: false };
          var input = document.querySelector('[data-testid="course-search-input"]');
          if (!input) return { btn: true, panel: true, error: "input-missing" };
          var allRows = document.querySelectorAll('[data-testid^="search-row-"]').length;
          var lockedRow = Array.prototype.some.call(
            document.querySelectorAll('[data-testid^="search-row-"]'),
            function(el) { return el.disabled; }
          );
          // 过滤:"欢迎" 应只剩 guide-les-1-1 一行
          var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
          setter.call(input, "欢迎");
          input.dispatchEvent(new Event("input", { bubbles: true }));
          var filtered = null;
          for (var j = 0; j < 30; j++) {
            await new Promise(function(r){ setTimeout(r, 100); });
            filtered = document.querySelectorAll('[data-testid^="search-row-"]').length;
            if (filtered < allRows) break;
          }
          if (!filtered) return { btn: true, panel: true, allRows: allRows, lockedRow: lockedRow, error: "filter-timeout" };
          var row = document.querySelector('[data-testid^="search-row-"]');
          if (!row || row.disabled) return { btn: true, panel: true, allRows: allRows, filteredRows: filtered, error: "row-unavailable" };
          row.click();
          var jumped = false;
          for (var k = 0; k < 20; k++) {
            await new Promise(function(r){ setTimeout(r, 100); });
            if (!document.querySelector('[data-testid="course-search-panel"]')) { jumped = true; break; }
          }
          // 选中环:guide-les-1-1 的地图球应带 ring-accent(选中态)
          var bubble = document.querySelector('[data-testid^="map-node-"][class*="ring-accent"]');
          return {
            btn: true,
            panel: true,
            allRows: allRows,
            lockedRow: lockedRow,
            filteredRows: filtered,
            jumped: jumped,
            ring: !!bubble,
          };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
  } catch (e) {
    courseSearch = { error: String(e) };
  }
  results.push({
    name: "course search: pill → panel tree (locked rows disabled) → title filter → row click jumps & selects",
    ok: courseSearch?.btn === true && courseSearch?.panel === true
      && typeof courseSearch?.allRows === "number" && courseSearch.allRows > 1
      && courseSearch?.lockedRow === true
      && courseSearch?.filteredRows === 1
      && courseSearch?.jumped === true
      && courseSearch?.ring === true,
    detail: courseSearch,
  });

  // T8b2 (物理地图指针路径): 真实 PointerEvent 序列(非合成 click)覆盖
  // setPointerCapture 重定向 click 的场景 —— pointerup 自路由必须仍能进课;
  // 锁定球是 static 刚体,指针拖拽后 transform 必须分毫不动。
  const pointerProbe = await jsTimeout(win.webContents, `
    (async function() {
      try {
        function fire(el, type, x, y) {
          el.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true,
            clientX: x, clientY: y, pointerId: 7, pointerType: "mouse",
            button: 0, buttons: 1, isPrimary: true,
          }));
        }
        const wrappers = Array.from(document.querySelectorAll('[data-node-id]'));
        if (wrappers.length === 0) return { ok: false, reason: "no balls" };
        // 当前已选中的球(带 ring-4 选中环)——探针必须选"另一个"解锁球,
        // 盯选中环移动,否则会被前一条测试的残留状态污染(实测踩过)。
        const ringEl = document.querySelector('[data-node-id] button[class*="ring-4"]');
        const ringedId = ringEl ? ringEl.closest('[data-node-id]').getAttribute('data-node-id') : null;
        let unlockedW = null, lockedW = null;
        for (const w of wrappers) {
          const id = w.getAttribute('data-node-id');
          const btn = w.querySelector('button');
          if (btn && !btn.disabled && !unlockedW && id !== ringedId) unlockedW = w;
          if (btn && btn.disabled && !lockedW) lockedW = w;
        }
        if (!unlockedW) return { ok: false, reason: "no second unlocked ball" };
        const targetId = unlockedW.getAttribute('data-node-id');
        // 1) 解锁球:真实指针按+抬(位移 1px)→ 进课 = 选中环移到它
        const r1 = unlockedW.getBoundingClientRect();
        const cx = r1.left + r1.width / 2, cy = r1.top + r1.height / 2;
        fire(unlockedW, "pointerdown", cx, cy);
        fire(unlockedW, "pointerup", cx + 1, cy + 1);
        await new Promise(function(r2){ setTimeout(r2, 700); });
        const ringAfter = document.querySelector('[data-node-id] button[class*="ring-4"]');
        const ringAfterId = ringAfter ? ringAfter.closest('[data-node-id]').getAttribute('data-node-id') : null;
        const clickWorks = ringAfterId === targetId;
        // 2) 锁定球:指针按住拖 80px → static 刚体,transform 不变
        let lockedImmovable = null;
        if (lockedW) {
          const r3 = lockedW.getBoundingClientRect();
          const lx = r3.left + r3.width / 2, ly = r3.top + r3.height / 2;
          const t0 = lockedW.style.transform || "";
          fire(lockedW, "pointerdown", lx, ly);
          for (var i = 1; i <= 8; i++) fire(lockedW, "pointermove", lx + i * 10, ly + i * 5);
          await new Promise(function(r2){ setTimeout(r2, 150); });
          fire(lockedW, "pointerup", lx + 80, ly + 40);
          await new Promise(function(r2){ setTimeout(r2, 250); });
          const t1 = lockedW.style.transform || "";
          lockedImmovable = t1 === t0;
        }
        // 还原选中态(点回原球),不污染下游测试的节点上下文
        if (ringedId) {
          const prev = document.querySelector('[data-node-id="' + ringedId + '"] button');
          if (prev && !prev.disabled) prev.click();
          await new Promise(function(r2){ setTimeout(r2, 400); });
        }
        return { ok: clickWorks === true && lockedImmovable !== false, clickWorks: clickWorks, lockedImmovable: lockedImmovable };
      } catch (e) { return { ok: false, error: String(e) }; }
    })()
  `);
  results.push({
    name: "physics map: real-pointer click opens lesson + locked ball immovable",
    ok: pointerProbe?.ok === true,
    detail: pointerProbe,
  });

  // T20c (三档响应式布局): resize 跨档 → 自动收/互斥/单栏按钮组/拉宽弹回
  const tierSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const paneState = () =>
    jsTimeout(win.webContents, `
      (function() {
        var rail = document.querySelector('[data-testid="map-rail"]');
        var chat = document.querySelector('[data-testid="chat-panel"]');
        var nb = document.querySelector('[data-testid="notebook-panel"]');
        return {
          rail: !!rail,
          railW: rail ? Math.round(rail.getBoundingClientRect().width) : 0,
          chat: !!chat,
          nb: !!nb,
          switcher: !!document.querySelector('[data-testid="t3-pane-switcher"]'),
        };
      })()
    `).catch(() => null);
  try {
    // 轮询等档位渲染到位(跨档 = resize 事件 + React 重渲染 + 物理岛重建,
    // 固定睡眠会跟提交竞速 —— 实测偶发超时,改成谓词轮询)
    const waitForPane = async (pred: (st: NonNullable<Awaited<ReturnType<typeof paneState>>>) => boolean, timeoutMs = 8000) => {
      const t0 = Date.now();
      for (;;) {
        const st = await paneState();
        if (st && pred(st)) return st;
        if (Date.now() - t0 > timeoutMs) return st;
        await tierSleep(120);
      }
    };
    // → T2 (1000px):左栏自动隐,中+右双栏,无按钮组
    await resizeViewport(win, 1000, 800);
    const t2Default = await waitForPane((st) => !st.rail && st.chat && st.nb && !st.switcher);
    // T2 互斥:点"显示左栏" → 左栏出、右栏隐
    await jsTimeout(win.webContents, `document.querySelector('[data-testid="layout-toggle-left"]').click()`);
    const t2Left = await waitForPane((st) => st.rail && st.chat && !st.nb);
    // → T3 (800px):单栏(对话)+ 按钮组;点地图按钮 → 地图全宽单栏
    await resizeViewport(win, 800, 800);
    const t3Chat = await waitForPane((st) => !st.rail && st.chat && !st.nb && st.switcher);
    // 切换组必须常驻 header(居中槽,非 fixed 浮层)——否则 T3 切到左栏时 header 连带消失,回不来
    const t3SwitcherDocked = await jsTimeout(win.webContents, `
      (function() {
        var el = document.querySelector('[data-testid="t3-pane-switcher"]');
        if (!el) return false;
        var hdr = el.closest("header");
        if (!hdr || getComputedStyle(el).position === "fixed" || el.getBoundingClientRect().bottom > hdr.getBoundingClientRect().bottom + 1) return false;
        // 居中槽:三列网格里切换组必须真居中(h1 隐藏后自动放置会把它丢进第一列)
        var r = el.getBoundingClientRect();
        return Math.abs((r.left + r.right) / 2 - window.innerWidth / 2) <= 2;
      })()
    `).catch(() => false);
    await jsTimeout(win.webContents, `document.querySelector('[data-testid="t3-btn-rail"]').click()`);
    const t3Rail = await waitForPane((st) => st.rail && !st.chat && st.railW >= 700);
    // T3 极窄(600px):三 pane 逐一切换,各自都不许横向溢出窗口。
    // (回归:chat pane 曾被 composer 工具栏固有宽度顶出 ~633px 下限;左栏曾被
    //  物理球 wrapper 顶出横向滚动条 —— min-w-0 / overflow-x-hidden 修)
    await resizeViewport(win, 600, 800);
    const overflowState = (sel: string) =>
      jsTimeout(win.webContents, `
        (function() {
          var el = document.querySelector('${sel}');
          if (!el) return null;
          var r = el.getBoundingClientRect();
          return {
            w: Math.round(r.width),
            overRight: Math.round(r.right - window.innerWidth),
            selfOver: Math.round(el.scrollWidth - el.clientWidth),
            overflowX: getComputedStyle(el).overflowX,
            docOver: Math.round(document.documentElement.scrollWidth - window.innerWidth),
          };
        })()
      `).catch(() => null);
    const waitFits = async (sel: string) => {
      const t0 = Date.now();
      for (;;) {
        const st = await overflowState(sel);
        if (st && st.overRight <= 1 && st.docOver <= 1 && (st.overflowX === "hidden" || st.selfOver <= 1)) return true;
        if (Date.now() - t0 > 8000) return false;
        await tierSleep(120);
      }
    };
    // rail 查 .map-path 自身:横向滚动条是它内部的(外层 nav overflow-hidden 裁不到文档级)
    const narrowRail = await waitFits('[data-testid="map-rail"] .map-path');
    await jsTimeout(win.webContents, `document.querySelector('[data-testid="t3-btn-notebook"]').click()`);
    await waitForPane((st) => !st.rail && !st.chat && st.nb);
    const narrowNb = await waitFits('[data-testid="notebook-panel"]');
    await jsTimeout(win.webContents, `document.querySelector('[data-testid="t3-btn-chat"]').click()`);
    await waitForPane((st) => !st.rail && st.chat && !st.nb);
    const narrowChat = await waitFits('[data-testid="chat-panel"]');
    // T20d (companion v3): T3 单栏切换 = 单生物连续体不消失(组件仍在场,
    // 随栏可见性自适应显隐);v13 加断言:左栏卸载后家=标题栏栖息地
    // (zone=titlebar 且栖身 header 带内,滑翔在途时轮询等待)
    const t3Creature = await jsTimeout(win.webContents, `
      (async function() {
        for (var i = 0; i < 30; i++) {
          var el = document.querySelector('[data-testid="companion-creature"]');
          if (!el) return { present: false };
          var zone = el.dataset.zone;
          var r = el.getBoundingClientRect();
          var hdr = document.querySelector("header.app-header");
          var hr = hdr ? hdr.getBoundingClientRect() : null;
          if (zone === "titlebar" && hr && r.top >= hr.top - 6 && r.bottom <= hr.bottom + 6) {
            return { present: true, zone: zone, inHeader: true, top: Math.round(r.top), hdrBottom: Math.round(hr.bottom) };
          }
          await new Promise(function(f){ setTimeout(f, 100); });
        }
        var el2 = document.querySelector('[data-testid="companion-creature"]');
        var r2 = el2 ? el2.getBoundingClientRect() : null;
        var hdr2 = document.querySelector("header.app-header");
        return { present: !!el2, zone: el2 ? el2.dataset.zone : null, top: r2 ? Math.round(r2.top) : null, hdrBottom: hdr2 ? Math.round(hdr2.getBoundingClientRect().bottom) : null };
      })()
    `).catch(() => null);
    results.push({
      name: "companion v3: single creature persists across T3 pane switching (titlebar habitat when rail off)",
      ok: t3Creature?.present === true && t3Creature.zone === "titlebar" && t3Creature.inHeader === true,
      detail: t3Creature,
    });
    // T20e (companion v3): 形象切换 — 写 companion_form=frost + 广播 → 机体 data-form
    // 即时变 frost;断言后切回 ember(状态卫生:不污染下游与真实用户首选项)
    const formSwitch = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        await window.api.setSetting("companion_form", "frost");
        window.dispatchEvent(new Event("companion-config-changed"));
        var frost = false;
        for (var i = 0; i < 30; i++) {
          await new Promise(function(r) { setTimeout(r, 100); });
          var el = document.querySelector('[data-testid="companion-mascot"]');
          if (el && el.getAttribute("data-form") === "frost") { frost = true; break; }
        }
        await window.api.setSetting("companion_form", "ember");
        window.dispatchEvent(new Event("companion-config-changed"));
        return { frost: frost };
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "companion v3: form switch live-swaps creature mascot (frost) via settings event",
      ok: formSwitch?.frost === true,
      detail: formSwitch,
    });
    {
      const dbg = await jsTimeout(win.webContents, `
        (function() {
          var el = document.querySelector('[data-testid="notebook-panel"]');
          if (!el) return "nb不存在";
          var r = el.getBoundingClientRect();
          var offenders = [];
          var walk = function(node, depth) {
            if (depth > 12 || offenders.length >= 5) return;
            for (var i = 0; i < node.children.length; i++) {
              var c = node.children[i];
              var cr = c.getBoundingClientRect();
              if (cr.width > 30 && cr.right > r.right + 2) {
                offenders.push({ tag: c.tagName, cls: String(c.className).slice(0, 50), w: Math.round(cr.width), overR: Math.round(cr.right - r.right) });
              } else { walk(c, depth + 1); }
            }
          };
          walk(el, 0);
          return { nbW: Math.round(r.width), nbRight: Math.round(r.right), innerW: window.innerWidth, docOver: Math.round(document.documentElement.scrollWidth - window.innerWidth), offenders: offenders };
        })()
      `).catch(() => null);
      console.error("NB_DEBUG=" + JSON.stringify(dbg));
    }
    // 拉宽弹回 → T1 (1300px):三栏全恢复、按钮组消失、左栏回 300
    await resizeViewport(win, 1300, 800);
    const t1Back = await waitForPane((st) => st.rail && st.chat && st.nb && !st.switcher);
    // T1 回来后左栏回到 284px 内容盒。球被拖到墙边时 wrapper(110px,> 球 56px)会伸出
    // 内容盒 → 溢出依赖拖球行为,headless 无法确定性复现,直接守修复本身:
    // map-path 必须裁掉横向溢出(computed overflowX=hidden;未修时为 auto → 出滚动条)
    const railClip = await jsTimeout(win.webContents, 
      `getComputedStyle(document.querySelector('[data-testid="map-rail"] .map-path')).overflowX`,
    ).catch(() => "");
    const t1RailFits = await waitFits('[data-testid="map-rail"] .map-path');
    results.push({
      name: "responsive tiers: T2 auto-collapse + exclusive side, T3 single-pane switcher, widen restores T1",
      ok: t2Default?.rail === false && t2Default?.chat === true && t2Default?.nb === true && t2Default?.switcher === false
        && t2Left?.rail === true && t2Left?.nb === false && t2Left?.chat === true
        && t3Chat?.rail === false && t3Chat?.chat === true && t3Chat?.nb === false && t3Chat?.switcher === true
        && t3SwitcherDocked === true
        && t3Rail?.rail === true && t3Rail?.chat === false && t3Rail?.railW >= 700
        && narrowRail && narrowNb && narrowChat
        && t1Back?.rail === true && t1Back?.railW <= 320 && t1RailFits && railClip === "hidden" && t1Back?.chat === true && t1Back?.nb === true && t1Back?.switcher === false && t1Back?.railW <= 320,
      detail: { t2Default, t2Left, t3Chat, t3SwitcherDocked, t3Rail, narrowRail, narrowNb, narrowChat, t1Back, t1RailFits, railClip },
    });
  } catch (e) {
    results.push({ name: "responsive tiers", ok: false, detail: String(e) });
  }

  // pane-resize (issue #14 三栏拖拽调宽): 合成 PointerEvent 序列真 GUI 拖拽 →
  // 区间/视口钳制 → 双击重置回默认 → settings 持久化(IPC 落库)→ loadFile
  // 重载后启动读回 → T3 无手柄。拖拽事件必须异步分段派发:pointerdown 后要
  // 等 React commit,window 级 move/up 监听才挂上(同步连发=监听未挂全丢)。
  {
    const resizeOk: Record<string, unknown> = {};
    try {
      await resizeViewport(win, 1920, 800);
      await new Promise((r) => setTimeout(r, 600));
      const paneWidth = (sel: string): Promise<number> =>
        jsTimeout(win.webContents, `
          (function() {
            var el = document.querySelector('${sel}');
            return el ? Math.round(el.getBoundingClientRect().width) : -1;
          })()
        `).catch(() => -1);
      const docOverflow = (): Promise<number> =>
        jsTimeout(win.webContents, 
          `Math.round(document.documentElement.scrollWidth - window.innerWidth)`,
        ).catch(() => 999);
      const dragHandle = (side: "rail" | "mid", dx: number): Promise<{ ok: boolean; reason?: string }> =>
        jsTimeout(win.webContents, `
          (async function() {
            var dx = ${dx};
            var h = document.querySelector('[data-testid="pane-handle-${side}"]');
            if (!h) return { ok: false, reason: "handle not found" };
            var r = h.getBoundingClientRect();
            var x0 = r.left + r.width / 2;
            var fire = function(type, x) {
              h.dispatchEvent(new PointerEvent(type, {
                bubbles: true, cancelable: true, composed: true,
                clientX: x, clientY: r.top + r.height / 2,
                pointerId: 7, pointerType: "mouse", button: 0, buttons: 1, isPrimary: true,
              }));
            };
            fire("pointerdown", x0);
            await new Promise(function(r2){ setTimeout(r2, 130); }); // React commit → window 监听挂上
            fire("pointermove", x0 + dx / 2);
            await new Promise(function(r2){ setTimeout(r2, 130); }); // 跨 100ms 应用节流窗
            fire("pointermove", x0 + dx);
            await new Promise(function(r2){ setTimeout(r2, 60); });
            fire("pointerup", x0 + dx);
            await new Promise(function(r2){ setTimeout(r2, 300); }); // 提交 + 持久化 IPC
            return { ok: true };
          })()
        `).catch((e: unknown) => ({ ok: false, error: String(e) }));
      const dblClickHandle = (side: "rail" | "mid"): Promise<boolean> =>
        jsTimeout(win.webContents, `
          (async function() {
            var h = document.querySelector('[data-testid="pane-handle-${side}"]');
            if (!h) return false;
            h.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
            await new Promise(function(r2){ setTimeout(r2, 350); }); // 重置提交 + transition 恢复
            return true;
          })()
        `).catch(() => false);

      // 0) T1 双柄在场
      resizeOk.handles = await jsTimeout(win.webContents, `
        !!document.querySelector('[data-testid="pane-handle-rail"]') &&
        !!document.querySelector('[data-testid="pane-handle-mid"]')
      `).catch(() => false);

      // 1) 左柄 +300:300→600 → 区间上限 480(预算 1920-440-691=789 放行)
      await dragHandle("rail", 300);
      resizeOk.railClampedHigh = await paneWidth('[data-testid="map-rail"]');
      // 2) 左柄 -1000:480→-520 → 区间下限 240
      await dragHandle("rail", -1000);
      resizeOk.railClampedLow = await paneWidth('[data-testid="map-rail"]');
      // 3) 双击左柄 → 回默认 300
      await dblClickHandle("rail");
      resizeOk.railReset = await paneWidth('[data-testid="map-rail"]');
      // 4) 中柄 +700:默认 691(36vw@1920)→1391 → 区间上限 1100(预算 1180 放行)
      await dragHandle("mid", 700);
      resizeOk.midClampedHigh = await paneWidth('[data-testid="chat-panel"]');
      // 5) 中柄 -1000 → 区间下限 480
      await dragHandle("mid", -1000);
      resizeOk.midClampedLow = await paneWidth('[data-testid="chat-panel"]');
      // 6) 双击中柄 → 回响应式默认 clamp(36vw)。期望值取 computed style 解析值:
      //    经典滚动条下 vw 按 clientWidth 解析(≈innerWidth-滚动条),不能按 innerWidth 硬算
      await dblClickHandle("mid");
      resizeOk.midReset = await paneWidth('[data-testid="chat-panel"]');
      resizeOk.midResetCss = await jsTimeout(win.webContents, `
        (function() {
          var el = document.querySelector('[data-testid="chat-panel"]');
          var w = el ? getComputedStyle(el).width : "";
          return w && w.endsWith("px") ? Math.round(parseFloat(w)) : -1;
        })()
      `).catch(() => -1);
      resizeOk.overAfterClamps = await docOverflow();

      // 7) 持久化:左柄拖到 420 → settings 落库 "420" → loadFile 重载 → 启动读回 420
      await dragHandle("rail", 120);
      resizeOk.persistWidth = await paneWidth('[data-testid="map-rail"]');
      resizeOk.settingValue = await jsTimeout(win.webContents, 
        `window.api.getSetting("pane_width_left")`,
      ).catch(() => null);
      await Promise.race([
        win.webContents.loadFile(join(PROJECT_ROOT, "dist/renderer/index.html")).catch(() => {}),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
      resizeOk.renderAfterReload = await waitRender();
      resizeOk.railAfterReload = await paneWidth('[data-testid="map-rail"]');
      // 重载后空选启动:选回课程,不污染后续考试/删除测试的课程上下文
      resizeOk.courseResel = await selectFirstCourse();
      // 清场:双击回默认 + settings 清空(下一轮 ui-test 零残留)
      await dblClickHandle("rail");
      resizeOk.railClean = await paneWidth('[data-testid="map-rail"]');
      resizeOk.settingClean = await jsTimeout(win.webContents, 
        `window.api.getSetting("pane_width_left")`,
      ).catch(() => null);

      // 8) T3(800px)无手柄(档位翻转在 44 上滞后,轮询 8s);然后恢复 T1@1300
      await resizeViewport(win, 800, 800);
      for (let i = 0; i < 40; i++) {
        const gone = await jsTimeout(win.webContents, `
          !document.querySelector('[data-testid="pane-handle-rail"]') &&
          !document.querySelector('[data-testid="pane-handle-mid"]')
        `).catch(() => false);
        if (gone) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      resizeOk.t3NoHandles = await jsTimeout(win.webContents, `
        !document.querySelector('[data-testid="pane-handle-rail"]') &&
        !document.querySelector('[data-testid="pane-handle-mid"]')
      `).catch(() => false);
      await resizeViewport(win, 1300, 800);
      await new Promise((r) => setTimeout(r, 500));
    } catch (e) {
      resizeOk.error = String(e);
    }
    const near = (v: unknown, target: number, tol = 4) =>
      typeof v === "number" && Math.abs(v - target) <= tol;
    results.push({
      name: "pane-resize: drag clamps [240,480]/[480,1100], dblclick resets, widths persist across reload, T3 hides handles",
      ok:
        resizeOk.handles === true
        && near(resizeOk.railClampedHigh, 480) && near(resizeOk.railClampedLow, 240)
        && near(resizeOk.railReset, 300)
        && near(resizeOk.midClampedHigh, 1100) && near(resizeOk.midClampedLow, 480)
        && near(resizeOk.midReset, resizeOk.midResetCss as number, 2)
        && typeof resizeOk.midReset === "number" && (resizeOk.midReset as number) >= 480 && (resizeOk.midReset as number) <= 800
        && typeof resizeOk.overAfterClamps === "number" && (resizeOk.overAfterClamps as number) <= 1
        && near(resizeOk.persistWidth, 420) && resizeOk.settingValue === "420"
        && resizeOk.renderAfterReload === true && near(resizeOk.railAfterReload, 420)
        && resizeOk.courseResel === true
        && near(resizeOk.railClean, 300) && resizeOk.settingClean === ""
        && resizeOk.t3NoHandles === true,
      detail: resizeOk,
    });
  }

  // T-exam (考试答题正确性): 答题 UI 的选项显示序必须与判分端的 perm 映射配对
  // (v0.12 真实事故:渲染按自然序、判分按显示位穿置换 → 点对的选项被判成另一个)。
  // 造数:解锁第一个考试球(章节课时全部 mastery≥0.5)+ 注入 3 道已知答案的题
  // (E2E-长题干 兼测超长题干溢出)。点"正确选项的文本"答题 → 断言 3/3 + 零溢出。
  const UITEST_EXAM_QS = [
    {
      id: "uitest-exam-q1",
      prompt: "E2E-选择题一:LookatStudy 的学习数据存储在哪里?",
      options: ["本地 SQLite 数据库", "云端服务器", "浏览器 localStorage", "别人的电脑"],
    },
    {
      id: "uitest-exam-q2",
      prompt:
        "E2E-长题干:" +
        "这是一段很长的题干内容,用来测试超长题目在窄屏上是否会溢出屏幕边界,需要注意各种极端情况下的布局表现。".repeat(8) +
        "\n```js\nconst veryLongIdentifierName = someFunction(with, many, arguments, that, never, ends);\n```\n" +
        "另一个不可断行的超长字符串:" +
        "x".repeat(160),
      options: [
        "长题干的正确答案是本地优先架构,数据归属明确且离线可用",
        "错误选项二" + "重复填充文本".repeat(12),
        "错误选项三" + "重复填充文本".repeat(12),
        "错误选项四",
      ],
    },
    {
      id: "uitest-exam-q3",
      prompt: "E2E-选择题三:以下哪一个是间隔重复算法?",
      options: ["SM-2", "HTTP", "CSS", "JSON"],
    },
  ];
  const examSetup: { examId?: string; injectedLessonProgress: string[] } = { injectedLessonProgress: [] };
  let examIntegrity: { ok?: boolean; scoreOk?: boolean; reason?: string; error?: string; overflow?: unknown; botPerch?: { near?: boolean; botTop?: number; timerBottom?: number; botLeft?: number; timerRight?: number }; resultAlign?: Record<string, unknown> } = {};
  let perchNarrow: { onBar?: boolean; coverPrompt?: boolean; error?: string; [k: string]: unknown } = {};
  try {
    const examNode = getDb().select().from(contentNodes).all().find((n) => n.type === "exam");
    if (!examNode) {
      examIntegrity = { reason: "no exam node in seed course" };
    } else {
      examSetup.examId = examNode.id;
      // 解锁:同章课时全部 mastery≥0.5(无行的插入并记为注入,有行的抬高不还原——T21 会删整门课)
      const sectionLessons = getDb()
        .select()
        .from(contentNodes)
        .all()
        .filter((n) => n.parentId === examNode.parentId && n.type === "lesson");
      for (const l of sectionLessons) {
        const has = getDb().select().from(progressTable).where(eq(progressTable.nodeId, l.id)).get();
        if (!has) {
          getDb().insert(progressTable).values({ nodeId: l.id, status: "mastered", mastery: 0.95 }).run();
          examSetup.injectedLessonProgress.push(l.id);
        } else if ((has.mastery ?? 0) < 0.5) {
          getDb().update(progressTable).set({ mastery: 0.95 }).where(eq(progressTable.nodeId, l.id)).run();
        }
      }
      for (const x of UITEST_EXAM_QS) {
        getDb()
          .insert(exercisesTable)
          .values({
            id: x.id,
            nodeId: examNode.id,
            type: "mcq",
            prompt: x.prompt,
            answer: "0",
            optionsJson: JSON.stringify(x.options),
            aiGenerated: true,
            kcTitle: "UI测试知识点",
          })
          .run();
      }
      markDirty();
      // DB 直写不发 state:changed → 已渲染的地图还认为考试球锁定;reload 让进度重拉
      // 44:半隐窗的 loadURL promise 偶发不 settle(run10/11 同点冻死)——竞速 5s
      // 后继续,页面重载本身通常已完成,只是事件没回来。
      await Promise.race([
        win.webContents.loadURL(win.webContents.getURL()),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
      examIntegrity = await jsTimeout(win.webContents, `
        (async function() {
          try {
            var q = function(s) { return document.querySelector(s); };
            var sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
            var waitFor = async function(sel, timeout) {
              for (var t = 0; t < timeout; t += 250) {
                var el = q(sel);
                if (el) return el;
                await sleep(250);
              }
              return null;
            };
            var row = await waitFor('[data-testid="course-row"]', 20000);
            if (!row) return { ok: false, reason: "no course row after reload" };
            // 选课处理器在行内第一个 button 上(行 div 本身无 onClick)
            var rowBtn = row.querySelector("button");
            if (!rowBtn) return { ok: false, reason: "course row has no select button" };
            rowBtn.click();
            var ball = null;
            for (var t = 0; t < 20000; t += 300) {
              ball = q('button[data-testid^="exam-node-"]:enabled');
              if (ball) break;
              await sleep(300);
            }
            if (!ball) {
              var dump = { examBtns: [], rail: !!q('[data-testid="map-rail"]'), path: !!q(".map-path"), wrappers: document.querySelectorAll("[data-node-id]").length, noCourse: !!q('[data-testid="chat-no-course"]'), progress: {} };
              document.querySelectorAll('button[data-testid^="exam-node-"]').forEach(function(b) {
                dump.examBtns.push({ id: b.getAttribute("data-testid"), disabled: b.disabled });
              });
              try {
                var courseRows = document.querySelectorAll('[data-testid="course-row"]');
                if (courseRows.length > 0) {
                  var cid = courseRows[0].getAttribute("data-course-id");
                  if (cid) {
                    var nodes = await window.api.getCourseTree(cid);
                    var examN = nodes.filter(function(n) { return n.type === "exam"; })[0];
                    var secLessons = nodes.filter(function(n) { return n.parentId === examN.parentId && n.type === "lesson"; });
                    dump.progress.examId = examN.id;
                    dump.progress.exam = await window.api.getProgress(examN.id);
                    for (var li = 0; li < secLessons.length; li++) {
                      dump.progress[secLessons[li].id] = await window.api.getProgress(secLessons[li].id);
                    }
                  }
                }
              } catch (e2) { dump.progress.error = String(e2); }
              return { ok: false, reason: "exam ball not unlocked/found", dump: dump };
            }
            ball.click();
            var entered = null;
            for (var t2 = 0; t2 < 15000; t2 += 300) {
              if (q('[data-testid="exam-start-btn"]')) { entered = "ready"; break; }
              if (q('[data-testid="exam-result"]')) { entered = "result"; break; }
              await sleep(300);
            }
            if (!entered) return { ok: false, reason: "exam view did not mount" };
            if (entered === "result") {
              var retry = q('[data-testid="exam-retry-btn"]');
              if (!retry) return { ok: false, reason: "result page without retry btn" };
              retry.click();
            } else {
              q('[data-testid="exam-start-btn"]').click();
            }
            if (!(await waitFor('[data-testid="exam-answering"]', 10000))) return { ok: false, reason: "answering not shown" };
            // 答题会话 active 时提前退出会拦住后续步骤的导航/删除 —— 失败路径先走离开确认终止
            var bail = async function(payload) {
              try {
                if (!q('[data-testid="exam-answering"]')) return payload;
                var anyBall = q('button[data-testid^="map-node-"]:enabled');
                if (!anyBall) return payload;
                anyBall.click();
                await sleep(500);
                var leaveConfirm = q('[data-testid="exam-leave-confirm"]');
                if (leaveConfirm) { leaveConfirm.click(); await sleep(700); }
              } catch (e3) { /* 尽力而为 */ }
              return payload;
            };
            var FPS = [
              ["E2E-选择题一", "本地 SQLite 数据库"],
              ["E2E-长题干", "长题干的正确答案是本地优先架构,数据归属明确且离线可用"],
              ["E2E-选择题三", "SM-2"],
            ];
            var overflow = null, answered = 0;
            var botPerch = null; // v0.19 考试静栖:首题时量一次伴学是否钉在计时条带
            for (var k = 0; k < 6; k++) {
              if (q('[data-testid="exam-result"]')) break; // 最后一题提交后 answering 卸载,先查结算页
              var root = q('[data-testid="exam-answering"]');
              if (!root) return await bail({ ok: false, reason: "answering vanished at q" + k, overflow: overflow });
              if (k === 0 && !botPerch) {
                // v0.19 考试静栖:轮询落位(无头窗口 rAF 被节流,跨栏滑翔可能要
                // 数秒);到位即收,最多 8 秒。
                for (var p0 = 0; p0 < 20 && !botPerch; p0++) {
                  await sleep(500);
                  var tmE = q('[data-testid="exam-timer"]');
                  var boE = q(".cp-creature");
                  if (tmE && boE) {
                    var tmR = tmE.getBoundingClientRect();
                    var bR = boE.getBoundingClientRect();
                    var nearNow = Math.abs(bR.top - tmR.bottom) < 160 && Math.abs(bR.left - tmR.right) < 300;
                    if (nearNow || p0 === 19) {
                      botPerch = {
                        near: nearNow,
                        botTop: Math.round(bR.top), timerBottom: Math.round(tmR.bottom),
                        botLeft: Math.round(bR.left), timerRight: Math.round(tmR.right),
                      };
                    }
                  }
                }
                var tmEl = q('[data-testid="exam-timer"]');
                var botEl = q(".cp-creature");
                if (!botPerch && tmEl && botEl) {
                  var tmr = tmEl.getBoundingClientRect();
                  var br = botEl.getBoundingClientRect();
                  botPerch = {
                    near: Math.abs(br.top - tmr.bottom) < 160 && Math.abs(br.left - tmr.right) < 220,
                    botTop: Math.round(br.top), timerBottom: Math.round(tmr.bottom),
                    botLeft: Math.round(br.left), timerRight: Math.round(tmr.right),
                  };
                }
              }
              var body = root.innerText || "";
              var fp = null;
              for (var i = 0; i < FPS.length; i++) if (body.indexOf(FPS[i][0]) >= 0) { fp = FPS[i]; break; }
              if (!fp) return await bail({ ok: false, reason: "unknown prompt: " + body.slice(0, 40) });
              if (fp[0] === "E2E-长题干" && !overflow) {
                var rb = root.getBoundingClientRect();
                var pr = root.querySelector(".whitespace-pre-wrap");
                var sc = null;
                var divs = root.querySelectorAll("div");
                for (var j = 0; j < divs.length; j++) {
                  var st = getComputedStyle(divs[j]);
                  if (st.overflowY === "auto" || st.overflowY === "scroll") { sc = divs[j]; break; }
                }
                overflow = {
                  rootFits: rb.bottom <= window.innerHeight + 1,
                  promptNoX: pr ? pr.scrollWidth <= pr.clientWidth + 1 : null,
                  scroller: !!sc,
                  scrollable: sc ? sc.scrollHeight >= sc.clientHeight : false,
                };
              }
              var btns = root.querySelectorAll('button[data-testid^="exam-option-"]');
              var hit = null;
              for (var b = 0; b < btns.length; b++) if ((btns[b].innerText || "").trim() === fp[1]) { hit = btns[b]; break; }
              if (!hit) return await bail({ ok: false, reason: "correct option not found for " + fp[0], overflow: overflow });
              hit.click();
              // React 状态更新异步落地:点击后等渲染再读按钮态
              await sleep(300);
              var next = q('[data-testid="exam-next-btn"]');
              if (!next || next.disabled) return await bail({ ok: false, reason: "next btn disabled after select", overflow: overflow });
              next.click();
              answered++;
              await sleep(400);
            }
            var res = await waitFor('[data-testid="exam-result"]', 20000);
            if (!res) return await bail({ ok: false, reason: "result page never shown", overflow: overflow });
            var txt = res.innerText || "";
            // ui-polish 批次 3b:结算页对齐轴(标题区 / 小节标题 / 列表行同一条左缘;底部按钮贴右缘)
            var align = null;
            try {
              var resRect = res.getBoundingClientRect();
              var resCs = getComputedStyle(res);
              var head = res.firstElementChild;
              var h0 = res.querySelector(".text-title");
              var row0 = res.querySelector('[data-testid="exam-kc-row"], [data-testid="exam-review-row"]');
              var acts = res.querySelector('[data-testid="exam-retry-btn"]').parentElement;
              var last = acts.lastElementChild;
              var L = function(el) { return el ? Math.round(el.getBoundingClientRect().left * 10) / 10 : null; };
              align = {
                colL: Math.round((resRect.left + parseFloat(resCs.paddingLeft)) * 10) / 10,
                // 右缘按 clientWidth 算:结算页自己是个滚动容器,有竖滚动条时 getBoundingClientRect().right 含滚动条宽
              colR: Math.round((resRect.left + res.clientWidth - parseFloat(resCs.paddingRight)) * 10) / 10,
                starsL: L(head.firstElementChild), heroL: L(head.querySelector(".text-hero")), headingL: L(h0), rowL: L(row0),
                lastActionR: last ? Math.round(last.getBoundingClientRect().right * 10) / 10 : null,
              };
            } catch (e5) { align = { error: String(e5) }; }
            var scoreOk = txt.indexOf("3 / 3") >= 0;
            // 离开守卫链路(v0.12 用户报告):结算页再开一场 → 中途切节点弹警告 → 确认终止
            // → 连续再切节点【不应】再弹警告(会话已被消费;卸载时无清理则 ref 残留 active)
            var leave = { shown: false, cleared: null, error: null };
            try {
              var retry2 = q('[data-testid="exam-retry-btn"]');
              if (!retry2) {
                leave.error = "no retry btn on result page";
              } else {
                retry2.click();
                if (!(await waitFor('[data-testid="exam-answering"]', 10000))) {
                  leave.error = "retry did not enter answering";
                } else {
                  var balls = document.querySelectorAll('button[data-testid^="map-node-"]:enabled');
                  if (balls.length < 2) {
                    leave.error = "need 2 enabled lesson balls, got " + balls.length;
                  } else {
                    balls[0].click();
                    for (var lt = 0; lt < 5000 && !q('[data-testid="exam-leave-modal"]'); lt += 250) await sleep(250);
                    leave.shown = !!q('[data-testid="exam-leave-modal"]');
                    var leaveConfirm = q('[data-testid="exam-leave-confirm"]');
                    if (leave.shown && leaveConfirm) {
                      leaveConfirm.click();
                      await sleep(1200); // terminate(await)+导航
                      // 切另一个节点:守卫不得再拦(会话应已清)
                      balls[1].click();
                      await sleep(900);
                      leave.cleared = !q('[data-testid="exam-leave-modal"]');
                    } else if (!leave.shown) {
                      leave.error = "leave modal did not appear on node switch during exam";
                    }
                  }
                }
              }
            } catch (e4) { leave.error = String(e4); }
            var leaveOk = leave.error === null && leave.shown === true && leave.cleared === true;
            return {
              ok: scoreOk && !!overflow && overflow.rootFits && overflow.promptNoX && overflow.scroller && overflow.scrollable && leaveOk,
              scoreOk: scoreOk,
              answered: answered,
              overflow: overflow,
              leave: leave,
              botPerch: botPerch,
              resultAlign: align,
            };
          } catch (e) { return { ok: false, error: String(e) }; }
        })()
      `, 150_000); // 脚本内部就有 20s+10s 轮询+逐题作答循环,默认 30s 不够
    }

    // 2026-09-19 手机端骑条守卫:窄窗(420)下伴学改骑总进度条陪考,永不压题干
    // (宽窗原"计时条右侧"行为不变,上面 botPerch 已守)。主流程已交卷并切去课时;
    // 窄窗 → T3 切课程栏 → 重进考试球 → 结算页再来一场 → 量伴学 vs 进度条 vs 题干。
    try {
      const prevW = Number(await jsTimeout(win.webContents, "window.innerWidth")) || 1300;
      if (await resizeViewport(win, 420, 800)) {
        perchNarrow = await jsTimeout(win.webContents, `
          (async function() {
            try {
              var q = function(s) { return document.querySelector(s); };
              var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
              // T3 默认对话栏,先切课程栏才能点考试球
              var sw = q('[data-testid="t3-btn-rail"]');
              if (sw) sw.click();
              var ball = null;
              for (var t = 0; t < 10000 && !ball; t += 300) {
                ball = q('button[data-testid^="exam-node-"]:enabled');
                if (!ball) await sleep(300);
              }
              if (!ball) return { error: "exam ball not found at 420px" };
              ball.click();
              await sleep(700);
              var retry = q('[data-testid="exam-retry-btn"]');
              if (!retry) return { error: "no retry btn (result page not shown?)" };
              retry.click();
              for (var t2 = 0; t2 < 10000 && !q('[data-testid="exam-answering"]'); t2 += 300) await sleep(300);
              if (!q('[data-testid="exam-answering"]')) return { error: "answering not shown at 420px" };
              // 等伴学滑到骑条位(从宽窗位置滑翔过来,轮询 10s;到位即收)
              var snap = null;
              for (var p = 0; p < 20 && !snap; p++) {
                await sleep(500);
                var bar = q('[data-testid="exam-progress-bar"]');
                var bot = q(".cp-creature");
                var prompt = q('[data-testid="exam-answering"] .whitespace-pre-wrap');
                if (!bar || !bot) continue;
                var br = bar.getBoundingClientRect();
                var cr = bot.getBoundingClientRect();
                var pr = prompt ? prompt.getBoundingClientRect() : null;
                var onBar = cr.top < br.bottom + 40 && cr.bottom > br.top - 70; // 垂直带与进度条行重叠(骑条)
                var coverPrompt = pr
                  ? !(cr.right < pr.left || cr.left > pr.right || cr.bottom < pr.top || cr.top > pr.bottom)
                  : false;
                if (onBar || p === 19) {
                  snap = {
                    onBar: onBar,
                    coverPrompt: coverPrompt,
                    botTop: Math.round(cr.top), botLeft: Math.round(cr.left), botW: Math.round(cr.width),
                    barTop: Math.round(br.top), barH: Math.round(br.height),
                    promptTop: pr ? Math.round(pr.top) : null,
                    vw: window.innerWidth,
                  };
                }
              }
              // 离开考试(确认终止),不把答题态留给后续步骤。T3 对话栏下地图未挂载,
              // 必须先切回课程栏才有课时球可点;否则 attempt 悬挂 + 停在考试节点,
              // 后续清库 reload 会触发空题库自动后台生成,包重跑将卡 generating 态
              // (实测 "exam view did not mount")。终止是异步的:轮询确认真离开,
              // 确认键没吃下就重点(实测偶发一击不中 → 间歇红)。
              var swRail = q('[data-testid="t3-btn-rail"]');
              if (swRail) { swRail.click(); await sleep(600); }
              var leftExam = null;
              for (var lv = 0; lv < 16 && !leftExam; lv++) {
                if (!q('[data-testid="exam-answering"]') && !q('[data-testid="exam-leave-modal"]')) {
                  leftExam = true;
                  break;
                }
                var c2 = q('[data-testid="exam-leave-confirm"]');
                if (c2) c2.click();
                var b2 = q('button[data-testid^="map-node-"]:enabled');
                if (!c2 && b2 && q('[data-testid="exam-answering"]')) b2.click();
                await sleep(500);
              }
              if (snap) snap.leftExam = !!leftExam;
              return snap || { error: "probe never captured" };
            } catch (e) { return { error: String(e) }; }
          })()
        `, 60_000);
      }
      await resizeViewport(win, prevW, 800); // 还原窗宽(后续测试按默认布局跑)
    } catch (e) {
      perchNarrow = { error: String(e) };
      try { await resizeViewport(win, 1300, 800); } catch { /* 尽力还原 */ }
    }
  } catch (e) {
    examIntegrity = { error: String(e) };
  } finally {
    // 清理注入( attempt/考试进度/题目/注入的课时进度),不污染后续步骤与下次运行
    try {
      if (examSetup.examId) {
        getDb().delete(examAttempts).where(eq(examAttempts.examNodeId, examSetup.examId)).run();
        getDb().delete(progressTable).where(eq(progressTable.nodeId, examSetup.examId)).run();
      }
      for (const x of UITEST_EXAM_QS) {
        getDb().delete(exercisesTable).where(eq(exercisesTable.id, x.id)).run();
      }
      for (const lid of examSetup.injectedLessonProgress) {
        getDb().delete(progressTable).where(eq(progressTable.nodeId, lid)).run();
      }
      markDirty();
    } catch (e) {
      console.error("[lookatstudy] ui-test exam cleanup failed:", e);
    }
  }

  results.push({
    name: "exam answering: option display order matches grading (click correct text → 3/3) + long prompt stays in viewport",
    ok: examIntegrity?.ok === true,
    detail: examIntegrity,
  });
  results.push({
    name: "companion v0.19: exam quiet perch — bot parked beside timer during answering",
    ok: examIntegrity?.botPerch?.near === true,
    detail: examIntegrity?.botPerch ?? { note: "capture missed" },
  });
  {
    // ui-polish 批次 3b:结算页只有一条对齐轴——星数 / 总分 / 小节标题 / 列表行左缘一致(各差 ≤1px),
    // 底部最后一个按钮的右缘贴内容区右缘(与答题页「下一题」同轴)。改前标题区居中、按钮行居中。
    const al: Record<string, any> = examIntegrity?.resultAlign ?? {};
    const near = (a: unknown, b: unknown) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= 1;
    results.push({
      name: "ui-polish: exam result page keeps one alignment axis (score block, section headings and rows share a left edge; actions hug the right edge)",
      ok: al.error === undefined && near(al.starsL, al.headingL) && near(al.heroL, al.headingL) && near(al.rowL, al.headingL) && near(al.lastActionR, al.colR),
      detail: al,
    });
  }
  results.push({
    name: "companion exam perch @420px: bot rides progress bar, never covers prompt",
    ok: perchNarrow?.onBar === true && perchNarrow?.coverPrompt === false,
    detail: perchNarrow,
  });

  // T21 (课程删除闭环): 地图头"删除当前课程"按钮 → ConfirmCard 确认 → 课程删除,
  // 中栏回到未选课空态 + 课程列表少一门。ui-test 用临时 DB,删种子课不影响下次运行。
  let courseDelete: { trash?: boolean; card?: boolean; noCourse?: boolean; before?: number; after?: number; importPanel?: boolean; error?: string } = {};
  try {
    courseDelete = await jsTimeout(win.webContents, `
      (async function() {
        try {
          var trash = document.querySelector('[data-testid="course-delete-btn"]');
          if (!trash) return { trash: false };
          var before = document.querySelectorAll('[data-testid="course-list"] > *').length;
          trash.click();
          await new Promise(function(r){ setTimeout(r, 300); });
          var card = document.querySelector('[data-testid="course-delete-confirm"]');
          if (!card) return { trash: true, card: false, before: before };
          var confirmBtn = card.querySelector('[data-testid="course-delete-confirm-confirm"]');
          if (confirmBtn) confirmBtn.click();
          // 等删除 IPC + refreshAll + 重渲染(空态出现为完成信号)
          for (var i = 0; i < 40; i++) {
            await new Promise(function(r){ setTimeout(r, 250); });
            if (document.querySelector('[data-testid="chat-no-course"]')) break;
          }
          var after = document.querySelectorAll('[data-testid="course-list"] > *').length;
          return {
            trash: true,
            card: true,
            noCourse: document.querySelector('[data-testid="chat-no-course"]') !== null,
            before: before,
            after: after,
          };
        } catch (e) { return { error: String(e) }; }
      })()
    `);
  } catch (e) {
    courseDelete = { error: String(e) };
  }
  results.push({
    name: "course delete: header trash → confirm card → deleted & back to empty-selection state",
    ok: courseDelete?.trash === true && courseDelete?.card === true && courseDelete?.noCourse === true
      && typeof courseDelete?.after === "number" && typeof courseDelete?.before === "number"
      && courseDelete.after < courseDelete.before,
    detail: courseDelete,
  });

  // ── ui-polish 批次 4:弹层与 Esc(真实按键)─────────────────────────────────────────
  // App 的全局 Esc 写的是「有进行中的会话才响应」——没有选中会话时(此刻:刚删完课、空选择态)命令面板
  // 与设置抽屉都关不掉;设置抽屉里的内联弹窗没有焦点陷阱,Esc 要么没反应(无会话)、要么连同抽屉和
  // 正在流式输出的会话一起关掉(有会话)。期望:Esc 只关最上一层——弹窗 → 抽屉 → (再按才没事可关)。
  // 每一步之后都兜底把界面收拾干净(改前的形态下 Esc 不工作,不收拾会连累后面的断言)。
  {
    const tapKey = async (keyCode: string, modifiers: Electron.InputEvent["modifiers"] = []) => {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      await new Promise((r) => setTimeout(r, 40));
      win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      await new Promise((r) => setTimeout(r, 200));
    };
    const stateJs = `
      (function() {
        var q = function(s) { return document.querySelector(s); };
        var name = function(el) { return el ? (el.getAttribute('data-testid') || el.tagName) : null; };
        var modalEl = q('[data-testid="custom-pack-list"]') || q('[data-testid="companion-create-self"]');
        var dlg = modalEl ? modalEl.closest('[role="dialog"]') : null;
        // 诊断读数(不断言):上一次 Escape 走到 window 时有没有被前面的监听处理过;读到即摘掉探针监听
        var escProbe = window.__uiPolishEscProbe || null;
        if (escProbe && window.__uiPolishEscListener) {
          window.removeEventListener('keydown', window.__uiPolishEscListener, true);
          window.__uiPolishEscListener = null;
          window.__uiPolishEscProbe = null;
        }
        return {
          noCourse: !!q('[data-testid="chat-no-course"]'),
          escProbe: escProbe,
          palette: !!q('[data-testid="command-palette"]'),
          drawer: !!q('[data-testid="settings-drawer"]'),
          picker: !!q('[data-testid="custom-pack-list"]'),
          chooser: !!q('[data-testid="companion-create-self"]'),
          dialogRole: dlg ? dlg.getAttribute('role') : null,
          ariaModal: dlg ? dlg.getAttribute('aria-modal') : null,
          label: dlg ? dlg.getAttribute('aria-label') : null,
          focusInside: !!dlg && dlg.contains(document.activeElement),
          focus: name(document.activeElement),
          focusables: dlg ? dlg.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])').length : null,
        };
      })()
    `;
    // 打开设置抽屉并点「自制」卡 → 自制包选择弹窗;失败时返回 step 说明停在哪
    const openPickerJs = (cardTestId: string) => `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var waitFor = async function(s, tries) {
          for (var i = 0; i < tries; i++) { var el = q(s); if (el) return el; await new Promise(function(r){ setTimeout(r, 150); }); }
          return null;
        };
        try {
          var gear = q('[data-testid="header-settings"]');
          if (!gear) return { step: "gear" };
          gear.click();
          if (!(await waitFor('[data-testid="settings-drawer"]', 40))) return { step: "drawer" };
          var card = await waitFor('[data-testid="${cardTestId}"]', 80);
          if (!card) return { step: "card" };
          card.focus();
          card.click();
          return { step: "clicked" };
        } catch (e) { return { step: "error", error: String(e) }; }
      })()
    `;
    // 收拾:弹窗点遮罩关、抽屉点关闭钮、面板点遮罩关(不依赖 Esc)
    const tidyJs = `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        for (var round = 0; round < 3; round++) {
          var picker = q('[data-testid="custom-pack-list"]');
          var chooser = q('[data-testid="companion-create-self"]');
          var inner = picker || chooser;
          // 遮罩 = 离弹窗内容最近的那个铺满视口的层(改前是挂 role=dialog 的外层,改后是 Overlay 的遮罩)
          var backdrop = inner ? inner.closest('.fixed.inset-0') : null;
          if (backdrop) backdrop.click();
          await sleep(150);
          if (!q('[data-testid="custom-pack-list"]') && !q('[data-testid="companion-create-self"]')) break;
        }
        var close = q('[data-testid="settings-close"]');
        if (close) close.click();
        await sleep(200);
        var pal = q('[data-testid="command-palette"]');
        if (pal) { var backdrop = pal.querySelector('.absolute.inset-0'); if (backdrop) backdrop.click(); await sleep(200); }
        return { drawer: !!q('[data-testid="settings-drawer"]'), palette: !!q('[data-testid="command-palette"]'), picker: !!q('[data-testid="custom-pack-list"]'), chooser: !!q('[data-testid="companion-create-self"]') };
      })()
    `;
    type Bag = Record<string, any>;
    let pre: Bag = {};
    let paletteOpened: Bag = {};
    let paletteProbe: Bag = {};
    let paletteAfterEsc: Bag = {};
    let pickerOpen: Bag = {};
    let pickerShiftTab: Bag = {};
    let pickerTab: Bag = {};
    let pickerAfterEsc: Bag = {};
    let chooserOpen: Bag = {};
    let chooserShiftTab: Bag = {};
    let chooserTab: Bag = {};
    let chooserAfterEsc: Bag = {};
    let afterDrawerEsc: Bag = {};
    let tidy: Bag = {};
    let paletteError: string | undefined;
    let modalError: string | undefined;
    try {
      win.focus();
      win.webContents.focus();
      pre = (await jsTimeout(win.webContents, stateJs)) ?? {};
      // A. 命令面板:空选择态(无会话)下 Ctrl+K 打开,真实 Esc 应当关掉它
      paletteOpened = (await jsTimeout(win.webContents, `
        (async function() {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
          for (var i = 0; i < 30; i++) {
            await new Promise(function(r){ setTimeout(r, 150); });
            if (document.querySelector('[data-testid="command-palette"]')) break;
          }
          var pal = document.querySelector('[data-testid="command-palette"]');
          var dlg = pal ? pal.querySelector('[role="dialog"]') : null;
          return { palette: !!pal, focusInside: !!dlg && dlg.contains(document.activeElement) };
        })()
      `)) ?? {};
      // 诊断读数(不断言):按 Esc 之前页面上有哪些弹层、面板 3×3 采样点是否都落在本层面板上;
      // 再挂一个最晚注册的捕获监听——它排在所有 Esc 钩子之后,能看出这一次按键走到 window 时有没有被处理过
      paletteProbe = (await jsTimeout(win.webContents, `
        (function() {
          var root = document.querySelector('[data-testid="command-palette"] [role="dialog"]');
          var r = root ? root.getBoundingClientRect() : null;
          var outside = 0, total = 0, hits = [];
          if (r) {
            [0.12, 0.5, 0.88].forEach(function(fy) { [0.12, 0.5, 0.88].forEach(function(fx) {
              total++;
              var el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
              if (!el || el === root || root.contains(el)) return;
              outside++;
              if (hits.length < 3) hits.push(el.tagName + (el.getAttribute('data-testid') ? '#' + el.getAttribute('data-testid') : '') + '.' + (el.getAttribute('class') || '').slice(0, 40));
            }); });
          }
          if (window.__uiPolishEscListener) window.removeEventListener('keydown', window.__uiPolishEscListener, true);
          window.__uiPolishEscProbe = null;
          window.__uiPolishEscListener = function(e) { if (e.key === 'Escape' && e.type === 'keydown') window.__uiPolishEscProbe = { cancelBubble: e.cancelBubble, defaultPrevented: e.defaultPrevented }; };
          window.addEventListener('keydown', window.__uiPolishEscListener, true);
          return {
            dialogs: Array.prototype.map.call(document.querySelectorAll('[role="dialog"]'), function(d) { return d.getAttribute('aria-label'); }),
            pointsOutside: outside, total: total, outsideHits: hits,
            vw: window.innerWidth, vh: window.innerHeight,
            rect: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null,
          };
        })()
      `)) ?? {};
      await tapKey("Escape");
      paletteAfterEsc = (await jsTimeout(win.webContents, stateJs)) ?? {};
      if (paletteAfterEsc.palette) {
        // 改前的形态:Esc 不工作。收拾后再验一次,确认「面板开着」不是时序问题
        await jsTimeout(win.webContents, `(function(){ var p = document.querySelector('[data-testid="command-palette"]'); var b = p ? p.querySelector('.absolute.inset-0') : null; if (b) b.click(); return true; })()`);
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (e) {
      paletteError = String(e);
    }
    // B–D 另起一个 try:命令面板那一条的红绿只由它自己的步骤决定。变异闭环里踩过——后面的步骤抛了错,
    // 同段三条断言会被一起判红,面板明明关掉了却被标红,归因不清。
    try {
      // B. 设置抽屉 → 自制包选择弹窗:焦点进弹窗、Shift+Tab / Tab 在弹窗内回绕、Esc 只关弹窗
      const opened1 = (await jsTimeout(win.webContents, openPickerJs("companion-card-custom"))) ?? {};
      if (opened1.step !== "clicked") throw new Error("自制卡没点成: " + JSON.stringify(opened1));
      for (let i = 0; i < 30; i++) {
        pickerOpen = (await jsTimeout(win.webContents, stateJs)) ?? {};
        if (pickerOpen.picker) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      await new Promise((r) => setTimeout(r, 250));
      pickerOpen = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Tab", ["shift"]);
      pickerShiftTab = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Tab");
      pickerTab = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Escape");
      await new Promise((r) => setTimeout(r, 250));
      pickerAfterEsc = (await jsTimeout(win.webContents, stateJs)) ?? {};
      // C. 「+」卡 → 新建伴学选择弹窗(两个选项 = 两个可聚焦元素):焦点在首项,Shift+Tab 回绕到末项,Tab 回首项
      const opened2 = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
          var add = document.querySelector('[data-testid="companion-form-add"]');
          if (!add) return { step: "add" };
          add.focus();
          add.click();
          for (var i = 0; i < 30; i++) { await sleep(150); if (document.querySelector('[data-testid="companion-create-self"]')) break; }
          return { step: "clicked" };
        })()
      `)) ?? {};
      if (opened2.step !== "clicked") throw new Error("+ 卡没点成: " + JSON.stringify(opened2));
      await new Promise((r) => setTimeout(r, 250));
      chooserOpen = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Tab", ["shift"]);
      chooserShiftTab = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Tab");
      chooserTab = (await jsTimeout(win.webContents, stateJs)) ?? {};
      await tapKey("Escape");
      await new Promise((r) => setTimeout(r, 250));
      chooserAfterEsc = (await jsTimeout(win.webContents, stateJs)) ?? {};
      // D. 弹窗都关了之后再按一次 Esc:关抽屉(无会话时此前关不掉)
      await tapKey("Escape");
      await new Promise((r) => setTimeout(r, 250));
      afterDrawerEsc = (await jsTimeout(win.webContents, stateJs)) ?? {};
    } catch (e) {
      modalError = String(e);
    }
    tidy = (await jsTimeout(win.webContents, tidyJs).catch((e) => ({ error: String(e) }))) ?? {};
    results.push({
      name: "ui-polish: command palette closes on Escape even when no thread is active",
      ok: paletteError === undefined && pre.palette === false && paletteOpened.palette === true && paletteAfterEsc.noCourse === true
        && paletteAfterEsc.palette === false,
      detail: { error: paletteError, pre, opened: paletteOpened, probe: paletteProbe, afterEsc: paletteAfterEsc },
    });
    const trapped = (open: Bag, shiftTab: Bag, tab: Bag) =>
      open.dialogRole === "dialog" && open.ariaModal === "true" && typeof open.label === "string" && open.label.length > 0
      && open.focusInside === true && shiftTab.focusInside === true && tab.focusInside === true;
    results.push({
      name: "ui-polish: settings' inline modals trap focus and close on Escape",
      ok: modalError === undefined
        && pickerOpen.picker === true && trapped(pickerOpen, pickerShiftTab, pickerTab)
        && pickerAfterEsc.picker === false && pickerAfterEsc.drawer === true && pickerAfterEsc.focus === "companion-card-custom"
        && chooserOpen.chooser === true && chooserOpen.focusables === 2 && trapped(chooserOpen, chooserShiftTab, chooserTab)
        && chooserShiftTab.focus === "companion-create-shimeji" && chooserTab.focus === "companion-create-self"
        && chooserAfterEsc.chooser === false && chooserAfterEsc.drawer === true && chooserAfterEsc.focus === "companion-form-add",
      detail: { error: modalError, picker: { open: pickerOpen, shiftTab: pickerShiftTab, tab: pickerTab, afterEsc: pickerAfterEsc }, chooser: { open: chooserOpen, shiftTab: chooserShiftTab, tab: chooserTab, afterEsc: chooserAfterEsc } },
    });
    results.push({
      name: "ui-polish: settings drawer closes on Escape even when no thread is active",
      ok: modalError === undefined && afterDrawerEsc.noCourse === true && afterDrawerEsc.drawer === false && afterDrawerEsc.picker === false && afterDrawerEsc.chooser === false,
      detail: { error: modalError, afterEsc: afterDrawerEsc },
    });
    results.push({
      name: "ui-polish: batch-4 modal checks leave no overlay behind",
      ok: tidy.drawer === false && tidy.palette === false && tidy.picker === false && tidy.chooser === false,
      detail: tidy,
    });
  }

  // ── ui-polish 批次 4 追加:叠在设置抽屉上的另外三个弹层 + 钩子的让位契约(真实按键)──────────
  // 抽屉接了 useEscapeKey(捕获阶段 + stopPropagation)之后,凡是叠在抽屉上、没走这个钩子的弹层都收不到
  // Esc:模型管理(自带一个冒泡阶段的监听)变成「抽屉关了、弹窗留着」,Shimeji 导入弹窗 / 自制伴学向导
  // (本来就没有 Esc 处理)连抽屉一起没。另有模型管理的焦点陷阱从来没生效(挂载时是没有可聚焦元素的
  // 加载壳),打开后焦点还停在背后的卡片上。期望:一次 Esc 只关最上面那一层;被没进栈的弹层整个盖住时
  // 抽屉让位。每一步之间都把界面收拾干净(改前的形态下该关的没关,不收拾会连累后面的断言)。
  {
    const tapKey = async (keyCode: string, modifiers: Electron.InputEvent["modifiers"] = []) => {
      win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      await new Promise((r) => setTimeout(r, 40));
      win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      await new Promise((r) => setTimeout(r, 220));
    };
    const snapJs = `
      (function() {
        var q = function(s) { return document.querySelector(s); };
        var name = function(el) { return el ? (el.getAttribute('data-testid') || el.id || el.tagName) : null; };
        var dlgOf = function(s) { var el = q(s); return el ? (el.closest('[role="dialog"]') || el) : null; };
        var inside = function(dlg) { return !!dlg && dlg.contains(document.activeElement); };
        var mm = dlgOf('[data-testid="model-manager-modal"] [role="dialog"]');
        return {
          drawer: !!q('[data-testid="settings-drawer"]'),
          mm: !!mm,
          shimeji: !!q('[data-testid="shimeji-dialog"]'),
          wizard: !!q('[data-testid="companion-wizard"]'),
          probe: !!q('#ui-polish-probe-panel'),
          focus: name(document.activeElement),
          focusInMm: inside(mm),
          focusInShimeji: inside(dlgOf('[data-testid="shimeji-dialog"]')),
          focusInWizard: inside(dlgOf('[data-testid="companion-wizard"]')),
          probeEsc: window.__uiPolishProbeEsc || 0,
        };
      })()
    `;
    // 打开设置抽屉(已开着就不重复点)并等抽屉里的某个元素出现(设置页内容是懒加载的)
    const openDrawerToJs = (sel: string) => `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        try {
          if (!q('[data-testid="settings-drawer"]')) {
            var gear = q('[data-testid="header-settings"]');
            if (!gear) return { step: 'gear' };
            gear.click();
          }
          for (var i = 0; i < 80; i++) { if (q('${sel}')) return { step: 'ready' }; await sleep(150); }
          return { step: 'timeout' };
        } catch (e) { return { step: 'error', error: String(e) }; }
      })()
    `;
    // 聚焦并点一个元素,然后等目标元素出现
    const clickAndWaitJs = (fromSel: string, toSel: string) => `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        try {
          var el = q('${fromSel}');
          if (!el) return { step: 'from' };
          el.scrollIntoView({ block: 'center' });
          el.focus();
          el.click();
          for (var i = 0; i < 80; i++) { if (q('${toSel}')) { await sleep(250); return { step: 'ready' }; } await sleep(150); }
          return { step: 'timeout' };
        } catch (e) { return { step: 'error', error: String(e) }; }
      })()
    `;
    // 从点开卡片起用 MutationObserver 记录加载期间出现过什么:骨架出现过几次、面板是不是空壳过
    const mmOpenJs = `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        var saw = { skeleton: 0, bareShell: 0 };
        var obs = new MutationObserver(function() {
          if (q('[data-testid="model-manager-skeleton"]')) saw.skeleton++;
          var panel = q('[data-testid="model-manager-modal"] [role="dialog"]');
          if (panel && panel.children.length === 0) saw.bareShell++;
        });
        try {
          var card = q('[data-testid="model-card-manage"]');
          if (!card) return { step: 'card', saw: saw };
          card.scrollIntoView({ block: 'center' });
          card.focus();
          obs.observe(document.body, { childList: true, subtree: true });
          card.click();
          for (var i = 0; i < 80; i++) { await sleep(150); if (q('[data-testid="model-manager-search"]')) break; }
          await sleep(250);
          return { step: q('[data-testid="model-manager-search"]') ? 'ready' : 'timeout', saw: saw };
        } catch (e) { return { step: 'error', error: String(e), saw: saw }; }
        finally { obs.disconnect(); }
      })()
    `;
    // 一个「自带 Esc 监听、没走 useEscapeKey」的弹层,整个盖在抽屉上:监听挂在 window 的冒泡阶段
    // (与模型管理原来的写法同一个挂法),按一次 Esc 看它收没收到、抽屉动没动
    const probeJs = `
      (async function() {
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        var ov = document.createElement('div');
        ov.id = 'ui-polish-probe';
        ov.style.cssText = 'position:fixed;inset:0;z-index:70;background:rgba(0,0,0,0.5);';
        var panel = document.createElement('div');
        panel.id = 'ui-polish-probe-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.tabIndex = -1;
        panel.style.cssText = 'position:absolute;left:40px;top:80px;width:240px;height:120px;background:#334155;';
        ov.appendChild(panel);
        document.body.appendChild(ov);
        window.__uiPolishProbeEsc = 0;
        window.__uiPolishProbeListener = function(e) { if (e.key === 'Escape') window.__uiPolishProbeEsc++; };
        window.addEventListener('keydown', window.__uiPolishProbeListener);
        panel.focus();
        await sleep(120);
        return { focusIsProbe: document.activeElement === panel };
      })()
    `;
    const probeRemoveJs = `
      (function() {
        var p = document.getElementById('ui-polish-probe');
        if (p) p.remove();
        if (window.__uiPolishProbeListener) {
          window.removeEventListener('keydown', window.__uiPolishProbeListener);
          window.__uiPolishProbeListener = null;
        }
        return true;
      })()
    `;
    // 收拾:模型管理点遮罩、向导 / 选择弹窗点遮罩、导入弹窗点关闭钮、抽屉点关闭钮(不依赖 Esc)
    const tidyJs = `
      (async function() {
        var q = function(s) { return document.querySelector(s); };
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        for (var round = 0; round < 3; round++) {
          var mmWrap = q('[data-testid="model-manager-modal"]');
          if (mmWrap) mmWrap.click();
          var wizard = q('[data-testid="companion-wizard"]');
          var wb = wizard ? wizard.closest('.fixed.inset-0') : null;
          if (wb) wb.click();
          var chooser = q('[data-testid="companion-create-self"]');
          var cb = chooser ? chooser.closest('.fixed.inset-0') : null;
          if (cb) cb.click();
          var x = q('[data-testid="shimeji-dialog-close"]');
          if (x) x.click();
          await sleep(200);
          var close = q('[data-testid="settings-close"]');
          if (close) close.click();
          await sleep(250);
        }
        return {
          drawer: !!q('[data-testid="settings-drawer"]'),
          mm: !!q('[data-testid="model-manager-modal"]'),
          shimeji: !!q('[data-testid="shimeji-dialog"]'),
          wizard: !!q('[data-testid="companion-wizard"]'),
          chooser: !!q('[data-testid="companion-create-self"]'),
          probe: !!q('#ui-polish-probe'),
        };
      })()
    `;
    const tidy = async (): Promise<Record<string, any>> =>
      (await jsTimeout(win.webContents, tidyJs).catch((e) => ({ error: String(e) }))) ?? {};
    type Bag = Record<string, any>;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    win.focus();
    win.webContents.focus();

    // E. 模型管理(抽屉的模型卡打开):加载期间出现过骨架、不是空壳;打开后焦点在弹窗里、Tab / Shift+Tab
    //    不跑出去;Esc 只关模型管理,抽屉不动,焦点回到打开它的那张卡片
    let mmError: string | undefined;
    let mmDrawer: Bag = {};
    let mmOpen: Bag = {};
    let mmReady: Bag = {};
    let mmTab: Bag = {};
    let mmShiftTab: Bag = {};
    let mmAfterEsc: Bag = {};
    try {
      mmDrawer = (await jsTimeout(win.webContents, openDrawerToJs('[data-testid="model-card-manage"]'))) ?? {};
      if (mmDrawer.step !== "ready") throw new Error("抽屉里没等到模型卡: " + JSON.stringify(mmDrawer));
      mmOpen = (await jsTimeout(win.webContents, mmOpenJs)) ?? {};
      if (mmOpen.step !== "ready") throw new Error("模型管理没加载完: " + JSON.stringify(mmOpen));
      mmReady = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await tapKey("Tab");
      mmTab = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await tapKey("Tab", ["shift"]);
      mmShiftTab = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await tapKey("Escape");
      await pause(250);
      mmAfterEsc = (await jsTimeout(win.webContents, snapJs)) ?? {};
    } catch (e) {
      mmError = String(e);
    }
    const mmTidy = await tidy();
    results.push({
      name: "ui-polish: model manager shows a skeleton while loading and keeps focus inside",
      ok: mmError === undefined && mmOpen.saw?.skeleton >= 1 && mmOpen.saw?.bareShell === 0
        && mmReady.mm === true && mmReady.focusInMm === true && mmTab.focusInMm === true && mmShiftTab.focusInMm === true,
      detail: { error: mmError, drawer: mmDrawer, open: mmOpen, ready: mmReady, afterTab: mmTab, afterShiftTab: mmShiftTab, tidy: mmTidy },
    });
    results.push({
      name: "ui-polish: Escape in the model manager closes only the model manager",
      ok: mmError === undefined && mmReady.mm === true && mmAfterEsc.mm === false && mmAfterEsc.drawer === true
        && mmAfterEsc.focus === "model-card-manage",
      detail: { error: mmError, afterEsc: mmAfterEsc },
    });

    // F. Shimeji 导入弹窗(「+」卡 → Shimeji 选项):Esc 只关这个弹窗,抽屉不动
    let shError: string | undefined;
    let shOpened: Bag = {};
    let shAfterEsc: Bag = {};
    try {
      const a = (await jsTimeout(win.webContents, openDrawerToJs('[data-testid="companion-form-add"]'))) ?? {};
      if (a.step !== "ready") throw new Error("抽屉里没等到「+」卡: " + JSON.stringify(a));
      const b = (await jsTimeout(win.webContents, clickAndWaitJs('[data-testid="companion-form-add"]', '[data-testid="companion-create-shimeji"]'))) ?? {};
      if (b.step !== "ready") throw new Error("新建伴学选择弹窗没出现: " + JSON.stringify(b));
      const c = (await jsTimeout(win.webContents, clickAndWaitJs('[data-testid="companion-create-shimeji"]', '[data-testid="shimeji-dialog"]'))) ?? {};
      if (c.step !== "ready") throw new Error("Shimeji 导入弹窗没出现: " + JSON.stringify(c));
      shOpened = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await tapKey("Escape");
      await pause(250);
      shAfterEsc = (await jsTimeout(win.webContents, snapJs)) ?? {};
    } catch (e) {
      shError = String(e);
    }
    const shTidy = await tidy();
    results.push({
      name: "ui-polish: Escape closes the Shimeji import dialog on its own",
      ok: shError === undefined && shOpened.shimeji === true && shOpened.focusInShimeji === true
        && shAfterEsc.shimeji === false && shAfterEsc.drawer === true,
      detail: { error: shError, opened: shOpened, afterEsc: shAfterEsc, tidy: shTidy },
    });

    // G. 自制伴学向导(「+」卡 → 自制选项):Esc 只关向导,抽屉不动
    let wzError: string | undefined;
    let wzOpened: Bag = {};
    let wzAfterEsc: Bag = {};
    try {
      const a = (await jsTimeout(win.webContents, openDrawerToJs('[data-testid="companion-form-add"]'))) ?? {};
      if (a.step !== "ready") throw new Error("抽屉里没等到「+」卡: " + JSON.stringify(a));
      const b = (await jsTimeout(win.webContents, clickAndWaitJs('[data-testid="companion-form-add"]', '[data-testid="companion-create-self"]'))) ?? {};
      if (b.step !== "ready") throw new Error("新建伴学选择弹窗没出现: " + JSON.stringify(b));
      const c = (await jsTimeout(win.webContents, clickAndWaitJs('[data-testid="companion-create-self"]', '[data-testid="companion-wizard"]'))) ?? {};
      if (c.step !== "ready") throw new Error("向导没出现: " + JSON.stringify(c));
      wzOpened = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await tapKey("Escape");
      await pause(250);
      wzAfterEsc = (await jsTimeout(win.webContents, snapJs)) ?? {};
    } catch (e) {
      wzError = String(e);
    }
    const wzTidy = await tidy();
    results.push({
      name: "ui-polish: Escape closes the companion wizard on its own",
      ok: wzError === undefined && wzOpened.wizard === true && wzOpened.focusInWizard === true
        && wzAfterEsc.wizard === false && wzAfterEsc.drawer === true,
      detail: { error: wzError, opened: wzOpened, afterEsc: wzAfterEsc, tidy: wzTidy },
    });

    // H. 让位契约:一个自带 Esc 监听(没走 useEscapeKey)的弹层整个盖在抽屉上——Esc 归它,抽屉不动;
    //    它撤掉之后再按 Esc,抽屉照常关
    let prError: string | undefined;
    let probeReady: Bag = {};
    let probeAfterEsc: Bag = {};
    let drawerAfterProbe: Bag = {};
    try {
      const a = (await jsTimeout(win.webContents, openDrawerToJs('[data-testid="companion-form-add"]'))) ?? {};
      if (a.step !== "ready") throw new Error("抽屉没打开: " + JSON.stringify(a));
      probeReady = (await jsTimeout(win.webContents, probeJs)) ?? {};
      await tapKey("Escape");
      await pause(250);
      probeAfterEsc = (await jsTimeout(win.webContents, snapJs)) ?? {};
      await jsTimeout(win.webContents, probeRemoveJs);
      await pause(150);
      await tapKey("Escape");
      await pause(250);
      drawerAfterProbe = (await jsTimeout(win.webContents, snapJs)) ?? {};
    } catch (e) {
      prError = String(e);
    }
    const prTidy = await tidy();
    results.push({
      name: "ui-polish: an overlay with its own Escape handler on top of the drawer gets the key first",
      ok: prError === undefined && probeReady.focusIsProbe === true && probeAfterEsc.probeEsc === 1 && probeAfterEsc.drawer === true
        && drawerAfterProbe.drawer === false && prTidy.probe === false && prTidy.drawer === false,
      detail: { error: prError, ready: probeReady, afterEsc: probeAfterEsc, afterProbeRemoved: drawerAfterProbe, tidy: prTidy },
    });
  }

  // dsh-import (设置页插件数据迁移): 真 IPC 通道端到端 —— importFromText(全平台通用路)
  // 导入小 fixture → 断言结果摘要 + 课程真落库(listCourses 可见)+ 重导幂等(refresh)。
  // 设置页 UI 三路入口由 verify-dsh-import 源级守卫覆盖,这里测主进程行为链。
  {
    const dshFixture = {
      version: 2,
      courses: [
        {
          id: "uitest-dsh",
          title: "UI 测试 dsh 迁移课",
          sections: [
            {
              title: "第一章",
              lessons: [
                { id: "uitest-dsh:0:0", title: "课一", kind: "study", status: "in_progress", mastery: 0.4, body: "# 一", concepts: [{ title: "概念A" }], conceptMastery: { "0": 0.4 }, memory: "课一的记忆", summary: "课一摘要", friction: [{ category: "confused", summary: "卡了", at: "2026-09-08T10:00:00Z" }], notes: [{ id: "n1", zone: "record", title: "", text: "笔记正文", quote: "画线的原文", source: "content", at: "2026-09-08T10:01:00Z", pinned: false }] },
                { id: "uitest-dsh:0:1", title: "课二", kind: "study", status: "mastered", mastery: 0.95, body: "# 二", sm2: { easeFactor: 2.5, intervalDays: 3, repetitions: 1 }, dueAt: "2026-01-01T00:00:00Z" },
              ],
            },
          ],
        },
      ],
      xp: { total: 33, todayKey: new Date().toISOString().slice(0, 10), todayXp: 33 },
      streak: { currentStreak: 2, longestStreak: 4, lastActiveDate: new Date().toISOString().slice(0, 10), freezeCount: 2 },
      memoryGlobal: "全局记忆",
      memoryPatterns: { "uitest-dsh": "课级模式" },
      artifacts: { "uitest-dsh:0:0": [{ id: "a1", artifactType: "concept_map", title: "概念图", createdAt: "2026-09-08T09:00:00Z", hash: "h", data: { nodes: [] } }] },
    };
    const dsh = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          var fixture = ${JSON.stringify(JSON.stringify(dshFixture))};
          var r1 = await window.api.dshImportFromText(fixture);
          var list1 = await window.api.listCourses();
          var r2 = await window.api.dshImportFromText(fixture);
          var list2 = await window.api.listCourses();
          var bad = await window.api.dshImportFromText("{broken");
          var detected = await window.api.dshImportDetect();
          return {
            r1: r1, r2: r2, bad: bad,
            detectedFound: typeof detected.found === "boolean",
            inList1: list1.some(function(c){ return c.title === "UI 测试 dsh 迁移课"; }),
            listCount2: list2.length,
          };
        } catch (e) { return { error: String(e) }; }
      })()
    `,
      )
      .catch((e: unknown) => ({ error: String(e) }));
    results.push({
      name: "dsh-import: importFromText imports course end-to-end (IPC), re-import refreshes, bad JSON rejected",
      ok:
        dsh?.r1?.ok === true && dsh?.r1?.coursesCreated === 1 && dsh?.r1?.progressRows === 2 && dsh?.r1?.srsRows === 1
        && dsh?.r1?.xpDelta === 33
        && dsh?.r1?.noteRows === 1 && dsh?.r1?.artifactRows === 1 && dsh?.r1?.memoryRows === 3 && dsh?.r1?.frictionRows === 1
        && dsh?.inList1 === true
        && dsh?.r2?.ok === true && dsh?.r2?.coursesCreated === 0 && dsh?.r2?.coursesRefreshed === 1 && dsh?.r2?.xpDelta === 0
        && dsh?.listCount2 === 1
        && dsh?.bad?.ok === false
        && dsh?.detectedFound === true,
      detail: dsh,
    });
  }

  /* ---------- M2(CompanionPack,SPEC §16):导入流 + 纸偶形态 + 行为复跑 + 持久/删除 ----------
     判据 4:注入合成 fixture 直调 IPC(绕原生 dialog)→ cut→apply→getActive → 形态切
     custom → 判据 1 的行为断言同款复跑(composer fly / talking→notebook / T3 标题栏,
     断言体与既有 v3 块逐字同源)→ 重载持久 → 删除回落 ember。 */
  {
    // ① 程序化合成 A-pose 立绘(绿幕,几何链可切;与 verify-companion-cut fixture 同风格)
    let m2Fixture = "";
    try {
      const napi = await import("@napi-rs/canvas");
    // ── 地图切课(2026-09-12 用户拍板):点地图顶部课程名 → 课程列表 → 切换 ──
    // 此刻流程已把唯一 seed 课删除,先造第二门课(dsh 通道,两门课 state,确定性无 LLM),
    // 再走导入面板选课 → 地图头部课程名 → 菜单 → 切到另一门。
    const mapSwitch = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          var q = function(s) { return document.querySelector(s); };
          var sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
          var dclose = q('[data-testid="settings-close"]');
          if (dclose) { dclose.click(); await sleep(400); }
          // ① 造第二/三门课(最小 dsh state,两门)
          var courses0 = (await window.api.listCourses()).length;
          if (courses0 < 2) {
            var mk = function(id, title) {
              return { id: id, title: title, sections: [{ title: "第一章", lessons: [
                { id: id + ":0:0", title: "课一", kind: "study", status: "in_progress", mastery: 0.4, body: "# 一" },
                { id: id + ":0:1", title: "课二", kind: "study", status: "mastered", mastery: 0.9, body: "# 二" }
              ] }] };
            };
            var state = { version: 2, courses: [mk("uitest-sw-a", "切课测试甲"), mk("uitest-sw-b", "切课测试乙")], xp: { total: 0, todayKey: new Date().toISOString().slice(0, 10), todayXp: 0 }, streak: { currentStreak: 0, longestStreak: 0, lastActiveDate: new Date().toISOString().slice(0, 10), freezeCount: 0 } };
            await window.api.dshImportFromText(JSON.stringify(state));
            for (var w = 0; w < 30; w++) {
              await sleep(300);
              if ((await window.api.listCourses()).length >= 2) break;
            }
          }
          var count = (await window.api.listCourses()).length;
          if (count < 2) return { ok: false, reason: "still single course", count: count };
          // ② 导入面板点第一行选课(未选课时地图头部无切换按钮;ImportPanel 选课自动切回地图)
          var tabImport = q('[data-testid="map-tab-import"]');
          if (tabImport) tabImport.click();
          await sleep(400);
          var row = q('[data-testid="course-list"] button');
          if (!row) {
            var rows = document.querySelectorAll('[data-testid="course-list"] button, [data-testid="import-panel"] button');
            row = rows[0] || null;
          }
          if (!row) return { ok: false, reason: "no course row", count: count };
          row.click();
          var btn = null;
          for (var i = 0; i < 20; i++) {
            await sleep(250);
            btn = q('[data-testid="map-course-switch"]');
            if (btn) break;
          }
          if (!btn) return { ok: false, reason: "no map-course-switch", count: count };
          var before = btn.textContent.trim();
          btn.click();
          var menu = null;
          for (var j = 0; j < 20; j++) {
            await sleep(200);
            menu = q('[data-testid="map-course-menu"]');
            if (menu) break;
          }
          if (!menu) return { ok: false, reason: "no menu", before: before };
          var opts = menu.querySelectorAll('button[data-testid^="map-course-option-"]');
          var target = null;
          for (var j2 = 0; j2 < opts.length; j2++) {
            if (opts[j2].textContent.trim() !== before) { target = opts[j2]; break; }
          }
          if (!target) return { ok: false, reason: "no other course option", before: before, count: opts.length };
          var targetName = target.textContent.trim();
          target.click();
          var after = "";
          for (var k = 0; k < 20; k++) {
            await sleep(250);
            var b2 = q('[data-testid="map-course-switch"]');
            after = b2 ? b2.textContent.trim() : "";
            if (after === targetName) break;
          }
          return { ok: after === targetName && after !== before, before: before, after: after, count: opts.length };
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "map: 点击地图课程名弹出列表并切换课程",
      ok: mapSwitch?.ok === true,
      detail: mapSwitch,
    });

    const cv = napi.createCanvas(400, 600);
      const c = cv.getContext("2d");
      c.fillStyle = "#00b140";
      c.fillRect(0, 0, 400, 600);
      c.fillStyle = "#e8b04a";
      c.beginPath();
      c.arc(200, 130, 95, 0, Math.PI * 2);
      c.fill(); // 头(底 y=225 直坐躯干,行宽有颈缩)
      c.fillRect(140, 225, 120, 170); // 躯干
      // 臂=肩块(与躯干重叠 2px,保证单连通块)+臂板(留 10px 腋缝→3-run 行)
      c.fillRect(120, 228, 30, 22);
      c.fillRect(82, 248, 46, 118);
      c.fillRect(250, 228, 30, 22);
      c.fillRect(272, 248, 46, 118);
      c.fillRect(152, 395, 38, 118);
      c.fillRect(210, 395, 38, 118);
      m2Fixture = (await cv.encode("png")).toString("base64");
    } catch (e) {
      results.push({ name: "companion-pack M2: fixture 绘制", ok: false, detail: String(e) });
    }

    // ② 导入流:cut → apply → getActive(直调 IPC,ui-test 假 provider 下识图快速失败落几何链)
    if (m2Fixture) {
      const m2Import = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          try {
            var png = ${JSON.stringify(m2Fixture)};
            var cut = await window.api.companionPackCutFromImage({ pngBase64: png });
            if (!cut || !cut.parts || cut.parts.length < 3) return { ok: false, stage: "cut", route: cut && cut.route, n: cut && cut.parts ? cut.parts.length : 0, failure: cut && cut.failure };
            var app = await window.api.companionPackApplyPack({ name: "UI Test Puppet", manifest: cut.manifest, parts: cut.parts.map(function(p) { return { name: p.name, pngBase64: p.pngBase64 }; }) });
            if (!app || !app.id) return { ok: false, stage: "apply" };
            var act = await window.api.companionPackGetActive();
            return { ok: !!act && act.id === app.id, stage: "done", route: cut.route, parts: cut.parts.length, id: app.id, srcs: act ? Object.keys(act.srcs).length : 0 };
          } catch (e) { return { ok: false, error: String(e) }; }
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: cut→apply→getActive roundtrip (fixture inject, no dialog)",
        ok: m2Import?.ok === true && (m2Import.parts ?? 0) >= 3,
        detail: m2Import,
      });

      // ③ 形态切 custom:外层 data/class 契约不变 + 盘在场 + 部件 image 分层
      const m2Render = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          await window.api.setSetting("companion_form", "custom");
          window.dispatchEvent(new Event("companion-config-changed"));
          var cls = "", disc = 0, imgs = 0, vehArms = 0, pngArms = 0;
          for (var i = 0; i < 40; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var m = document.querySelector('[data-testid="companion-mascot"]');
            cls = m ? String(m.getAttribute("class")) : "";
            disc = document.querySelectorAll(".cp-disc").length;
            imgs = document.querySelectorAll('[data-testid="companion-mascot"] image').length;
            vehArms = document.querySelectorAll('[data-testid="companion-mascot"] .cp-veh-arm').length;
            pngArms = document.querySelectorAll('[data-testid="companion-mascot"] .cp-armL, [data-testid="companion-mascot"] .cp-armR').length;
            if (cls.indexOf("cp-form-custom") >= 0 && imgs >= 3) break;
          }
          // L1 兜底制(2026-09-12):M2 fixture 多件切分带臂件 → PNG 臂在场吃姿势、机械臂不渲染
          return { ok: cls.indexOf("cp-form-custom") >= 0 && disc >= 1 && imgs >= 3 && pngArms >= 2 && vehArms === 0, cls: cls.slice(0, 90), disc: disc, imgs: imgs, pngArms: pngArms, vehArms: vehArms };
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: form=custom renders puppet (class contract + disc + part images)",
        ok: m2Render?.ok === true,
        detail: m2Render,
      });

      // ④ 行为断言同款复跑(form=custom;断言体与既有 companion v3 块同源)
      // ④a 选课进节点(dsh 迁移课在场),composer 聚焦飞中栏 + typing——与 T8c2 同款。
      // 先在主进程重建 provider(keyless 冷启动块把 provider 行删了,keyless 卡会替换
      // composer)+ 重载:保证干净主视图与可聚焦的 chat-input
      try {
        const db = getDb();
        const provs = db.select().from(customProviders).all();
        if (!provs.some((p) => p.id === "custom-ui-test-provider")) {
          db.insert(customProviders).values({
            id: "custom-ui-test-provider",
            label: "UI Test Provider",
            baseUrl: "https://example.com/v1",
            apiKey: "test-key",
            defaultModel: "test-model",
          }).run();
        }
        const apRow = db.select().from(settingsTable).where(eq(settingsTable.key, "active_provider")).get();
        if (apRow) {
          db.update(settingsTable).set({ value: "custom-ui-test-provider" }).where(eq(settingsTable.key, "active_provider")).run();
        } else {
          db.insert(settingsTable).values({ key: "active_provider", value: "custom-ui-test-provider" }).run();
        }
        markDirty();
      } catch {
        /* 非关键:provider 恢复失败只影响本组断言 */
      }
      try {
        await win.webContents.reload();
      } catch {
        /* 同⑤:headless 时序 reject 不影响实际重载 */
      }
      await new Promise((r) => setTimeout(r, 2500));
      win.focus();
      win.webContents.focus();
      await win.webContents
        .executeJavaScript(
          `
        (async function() {
          var row = document.querySelector('[data-testid="course-list"] button');
          if (row) { row.click(); await new Promise(function(r) { setTimeout(r, 800); }); }
          var btns = document.querySelectorAll('[data-testid^="map-node-"]');
          for (var i = 0; i < btns.length; i++) { if (!btns[i].disabled) { btns[i].click(); break; } }
          await new Promise(function(r) { setTimeout(r, 600); });
          return true;
        })()
      `,
        )
        .catch(() => null);
      const m2Fly = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          var input = document.querySelector('[data-testid="chat-input"]');
          if (!input) return { ok: false, err: "no-input" };
          input.focus();
          var samples = [];
          for (var i = 0; i < 12; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var c = document.querySelector('[data-testid="companion-creature"]');
            samples.push(c ? c.dataset.zone : "none");
            if (c && c.dataset.zone === "chat") break;
          }
          var c = document.querySelector('[data-testid="companion-creature"]');
          var zone = c ? c.dataset.zone : null;
          var cls = "";
          for (var k = 0; k < 10; k++) {
            await new Promise(function(r) { setTimeout(r, 300); });
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
            await new Promise(function(r) { setTimeout(r, 200); });
            var m = document.querySelector('[data-testid="companion-mascot"]');
            cls = m ? String(m.getAttribute('class')) : '';
            if (cls.indexOf('cp-pose-typing') >= 0) break;
          }
          input.blur();
          window.dispatchEvent(new CustomEvent("companion-zone-focus", { detail: false }));
          return { ok: zone === "chat" && cls.indexOf('cp-pose-typing') >= 0, zone: zone, cls: cls.slice(0, 90) };
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: [custom] composer focus flies to chat + typing (same assertion, rerun)",
        ok: m2Fly?.ok === true,
        detail: m2Fly,
      });

      // ④b 朗读(talking)→ 右栏助教世界——与 v3 块的 manual 事件探针同款
      const m2Talk = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          window.dispatchEvent(new CustomEvent("companion-talking", { detail: true }));
          var zone = null;
          for (var i = 0; i < 30; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var c = document.querySelector('[data-testid="companion-creature"]');
            zone = c ? c.dataset.zone : null;
            if (zone === "notebook") break;
          }
          window.dispatchEvent(new CustomEvent("companion-talking", { detail: false }));
          await new Promise(function(r) { setTimeout(r, 4500); }); // ZONE_RETURN 防抖(3.5s)+飞行窗落定
          return { ok: zone === "notebook", zone: zone };
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: [custom] talking sends creature to notebook zone (same probe, rerun)",
        ok: m2Talk?.ok === true,
        detail: m2Talk,
      });

      // ④c T3 换栏持久:左栏卸载 → 标题栏栖息——与 T20d 块逐字同款探针
      await resizeViewport(win, 600, 800);
      const m2T3 = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          for (var i = 0; i < 30; i++) {
            var el = document.querySelector('[data-testid="companion-creature"]');
            if (!el) return { present: false };
            var zone = el.dataset.zone;
            var r = el.getBoundingClientRect();
            var hdr = document.querySelector("header.app-header");
            var hr = hdr ? hdr.getBoundingClientRect() : null;
            if (zone === "titlebar" && hr && r.top >= hr.top - 6 && r.bottom <= hr.bottom + 6) {
              return { present: true, zone: zone, inHeader: true, top: Math.round(r.top), hdrBottom: Math.round(hr.bottom) };
            }
            await new Promise(function(f) { setTimeout(f, 100); });
          }
          var el2 = document.querySelector('[data-testid="companion-creature"]');
          var r2 = el2 ? el2.getBoundingClientRect() : null;
          var hdr2 = document.querySelector("header.app-header");
          return { present: !!el2, zone: el2 ? el2.dataset.zone : null, top: r2 ? Math.round(r2.top) : null, hdrBottom: hdr2 ? Math.round(hdr2.getBoundingClientRect().bottom) : null };
        })()
      `,
        )
        .catch(() => null);
      await resizeViewport(win, 1280, 800);
      results.push({
        name: "companion-pack M2: [custom] T3 pane switch → titlebar habitat (same assertion, rerun)",
        ok: m2T3?.present === true && m2T3.zone === "titlebar" && m2T3.inHeader === true,
        detail: m2T3,
      });

      // ④d 考试陪考位复跑(v0.19 同探针):dsh 课程上重建考试流(DB 直插考试节点+题目
      // +解锁,独立 id 不与种子考试冲突)→ 进答题 → 纸偶+盘须同样钉在计时条带旁。
      let m2Perch: { near?: boolean; botTop?: number; timerBottom?: number; botLeft?: number; timerRight?: number; reason?: string; error?: string } = {};
      try {
        const db = getDb();
        const m2Course = db.select().from(courses).all().find((c) => c.id.startsWith("dsh-"));
        if (!m2Course) throw new Error("no dsh course");
        const m2Section = db.select().from(contentNodes).all().find((n) => n.courseId === m2Course.id && n.type === "section");
        if (!m2Section) throw new Error("no section in dsh course");
        const examId = "uitest-m2-exam";
        if (!db.select().from(contentNodes).where(eq(contentNodes.id, examId)).get()) {
          db.insert(contentNodes).values({
            id: examId,
            courseId: m2Course.id,
            parentId: m2Section.id,
            type: "exam",
            title: "M2 陪考位复跑考试",
            sourcePath: null,
            orderIdx: 99,
            world: m2Section.world,
            summary: null,
            content: "",
          }).run();
        }
        const M2_QS: Array<[string, string, string[]]> = [
          ["uitest-m2-q1", "M2-选择题一", ["本地 SQLite 数据库", "云端数据库", "内存变量", "随手记文件"]],
          ["uitest-m2-q2", "M2-选择题二", ["SM-2", "番茄钟", "手抄日历", "随机复习"]],
          ["uitest-m2-q3", "M2-选择题三", ["BKT 掌握度", "冥想", "咖啡因", "熬夜"]],
        ];
        for (const [qid, prompt, options] of M2_QS) {
          if (!db.select().from(exercisesTable).where(eq(exercisesTable.id, qid)).get()) {
            db.insert(exercisesTable).values({
              id: qid,
              nodeId: examId,
              type: "mcq",
              prompt,
              answer: "0",
              optionsJson: JSON.stringify(options),
              aiGenerated: true,
              kcTitle: "M2 陪考",
            }).run();
          }
        }
        for (const l of db.select().from(contentNodes).all().filter((n) => n.parentId === m2Section.id && n.type === "lesson")) {
          const has = db.select().from(progressTable).where(eq(progressTable.nodeId, l.id)).get();
          if (!has) db.insert(progressTable).values({ nodeId: l.id, status: "mastered", mastery: 0.95 }).run();
          else if ((has.mastery ?? 0) < 0.5) db.update(progressTable).set({ mastery: 0.95 }).where(eq(progressTable.nodeId, l.id)).run();
        }
        markDirty();
        // DB 直写不发 state:changed → reload 让地图重拉(与既有考试块同款)
        try {
          await win.webContents.reload();
        } catch {
          /* headless 时序 */
        }
        await new Promise((r) => setTimeout(r, 2500));
        m2Perch = await win.webContents
          .executeJavaScript(
            `
        (async function() {
          try {
            var q = function(s) { return document.querySelector(s); };
            var sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
            var waitFor = async function(sel, timeout) {
              for (var t = 0; t < timeout; t += 250) {
                var el = q(sel);
                if (el) return el;
                await sleep(250);
              }
              return null;
            };
            var row = await waitFor('[data-testid="course-row"]', 20000);
            if (!row) return { reason: "no course row after reload" };
            var rowBtn = row.querySelector("button");
            if (!rowBtn) return { reason: "course row has no select button" };
            rowBtn.click();
            var ball = null;
            for (var t = 0; t < 20000; t += 300) {
              ball = q('button[data-testid^="exam-node-"]:enabled');
              if (ball) break;
              await sleep(300);
            }
            if (!ball) return { reason: "exam ball not unlocked/found" };
            ball.click();
            var entered = null;
            for (var t2 = 0; t2 < 15000; t2 += 300) {
              if (q('[data-testid="exam-start-btn"]')) { entered = "ready"; break; }
              if (q('[data-testid="exam-result"]')) { entered = "result"; break; }
              await sleep(300);
            }
            if (!entered) return { reason: "exam view did not mount @" + window.innerWidth + "px" };
            if (entered === "result") {
              var retry = q('[data-testid="exam-retry-btn"]');
              if (!retry) return { reason: "result page without retry btn" };
              retry.click();
            } else {
              q('[data-testid="exam-start-btn"]').click();
            }
            if (!(await waitFor('[data-testid="exam-answering"]', 10000))) return { reason: "answering not shown" };
            // v0.19 考试静栖探针(逐字同款):首题时轮询伴学是否钉在计时条带旁
            var botPerch = null;
            for (var p0 = 0; p0 < 20 && !botPerch; p0++) {
              await sleep(500);
              var tmE = q('[data-testid="exam-timer"]');
              var boE = q(".cp-creature");
              if (tmE && boE) {
                var tmR = tmE.getBoundingClientRect();
                var bR = boE.getBoundingClientRect();
                var nearNow = Math.abs(bR.top - tmR.bottom) < 160 && Math.abs(bR.left - tmR.right) < 300;
                if (nearNow || p0 === 19) {
                  botPerch = {
                    near: nearNow,
                    botTop: Math.round(bR.top), timerBottom: Math.round(tmR.bottom),
                    botLeft: Math.round(bR.left), timerRight: Math.round(tmR.right),
                  };
                }
              }
            }
            // 现场清理:答题会话 active 时提前退出(走离开确认终止)
            try {
              var anyBall = q('button[data-testid^="map-node-"]:enabled');
              if (anyBall && q('[data-testid="exam-answering"]')) {
                anyBall.click();
                await sleep(500);
                var leaveConfirm = q('[data-testid="exam-leave-confirm"]');
                if (leaveConfirm) { leaveConfirm.click(); await sleep(700); }
              }
            } catch (e3) { /* 尽力而为 */ }
            return botPerch ?? { reason: "perch probe never sampled" };
          } catch (e) { return { error: String(e) }; }
        })()
      `,
          )
          .catch(() => null);
      } catch (e) {
        m2Perch = { error: String(e) };
      }
      results.push({
        name: "companion-pack M2: [custom] exam quiet perch — puppet+disc parked beside timer (same probe, rerun)",
        ok: m2Perch?.near === true,
        detail: m2Perch,
      });

      // ④e 拖拽复跑(v4 同契约):合成 pointer 抓取 → cp-grabbed 在场;松手后解除。
      // 纸偶 <image> 命中=矩形(§16.5 备案),探针取 mascot 中心点恰好覆盖该语义。
      const m2Drag = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          var m = document.querySelector('[data-testid="companion-mascot"]');
          if (!m) return { ok: false, err: "no-mascot" };
          var r = m.getBoundingClientRect();
          var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          m.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1, clientX: cx, clientY: cy, isPrimary: true }));
          var grabbed = false;
          for (var i = 0; i < 15; i++) {
            await new Promise(function(r2) { setTimeout(r2, 100); });
            var c = document.querySelector('[data-testid="companion-creature"]');
            grabbed = c ? String(c.getAttribute("class")).indexOf("cp-grabbed") >= 0 : false;
            if (grabbed) break;
          }
          for (var s = 1; s <= 5; s++) {
            window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, buttons: 1, clientX: cx + s * 30, clientY: cy - s * 10 }));
            await new Promise(function(r2) { setTimeout(r2, 60); });
          }
          window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, button: 0, clientX: cx + 150, clientY: cy - 50 }));
          var released = false;
          for (var j = 0; j < 15; j++) {
            await new Promise(function(r2) { setTimeout(r2, 100); });
            var c2 = document.querySelector('[data-testid="companion-creature"]');
            released = c2 ? String(c2.getAttribute("class")).indexOf("cp-grabbed") < 0 : false;
            if (released) break;
          }
          return { ok: grabbed === true && released === true, grabbed: grabbed, released: released };
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: [custom] drag grab/release via synthetic pointer (same contract)",
        ok: m2Drag?.ok === true,
        detail: m2Drag,
      });

      // ⑤ 持久化:重载后包与形态都还在(settings 行 + 盘上文件)
      try {
        await win.webContents.reload();
      } catch {
        /* reload 在部分 headless 时序下 reject,重载本身仍会发生 */
      }
      await new Promise((r) => setTimeout(r, 2500));
      const m2Persist = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          var act = await window.api.companionPackGetActive();
          var cls = "";
          for (var i = 0; i < 30; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var m = document.querySelector('[data-testid="companion-mascot"]');
            cls = m ? String(m.getAttribute("class")) : "";
            if (cls.indexOf("cp-form-custom") >= 0) break;
          }
          return { ok: !!act && cls.indexOf("cp-form-custom") >= 0, id: act ? act.id : null, cls: cls.slice(0, 90) };
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: pack + form persist across reload",
        ok: m2Persist?.ok === true,
        detail: m2Persist,
      });

      // ⑥ 删除回落:按 id 删(deleteActive 已被多 bot 协议取代)→ formReset(custom→ember)→ 纸偶退场
      const m2Delete = await win.webContents
        .executeJavaScript(
          `
        (async function() {
          try {
            var r = await window.api.companionPackDelete({ id: ${JSON.stringify(m2Import?.id)} });
            if (r.formReset) window.dispatchEvent(new Event("companion-config-changed"));
            var cls = "";
            for (var i = 0; i < 30; i++) {
              await new Promise(function(r2) { setTimeout(r2, 100); });
              var m = document.querySelector('[data-testid="companion-mascot"]');
              cls = m ? String(m.getAttribute("class")) : "";
              if (cls.indexOf("cp-form-custom") < 0) break;
            }
            var act = await window.api.companionPackGetActive();
            var lst = await window.api.companionPackList();
            var gone = (lst.packs || []).every(function(p) { return p.id !== ${JSON.stringify(m2Import?.id)}; });
            return { ok: r.ok === true && r.formReset === true && !act && gone && cls.indexOf("cp-form-custom") < 0, formReset: r.formReset, cls: cls.slice(0, 90), activeLeft: !!act, packsLeft: (lst.packs || []).length };
          } catch (e) { return { ok: false, error: String(e) }; }
        })()
      `,
        )
        .catch(() => null);
      results.push({
        name: "companion-pack M2: delete → form resets to builtin, pack gone",
        ok: m2Delete?.ok === true,
        detail: m2Delete,
      });
    }
  }

  // ── Shimeji 桌宠(第七形态,SPEC-shimeji.md 判据③):协议全流程 + 第七形态选择项 + 帧渲染器挂载 ──
  // 合成迷你包(自包含布局,ee 格式):icon.png 不计帧,shime1/2 两帧(与 verify-shimeji T4 同构)
  const shimejiUiPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );
  const shimejiUiActionsXml = `<?xml version="1.0" encoding="UTF-8" ?>
<Mascot xmlns="http://www.group-finity.com/Mascot">
  <ActionList>
    <Action Name="Look" Type="Embedded" Class="com.group_finity.mascot.action.Look" />
    <Action Name="Stand" Type="Stay" BorderType="Floor">
      <Animation>
        <Pose Image="/shime1.png" ImageAnchor="1,1" Velocity="0,0" Duration="150" />
        <Pose Image="/shime2.png" ImageAnchor="1,1" Velocity="0,0" Duration="4" />
      </Animation>
    </Action>
    <Action Name="Walk" Type="Move" BorderType="Floor">
      <Animation>
        <Pose Image="/shime1.png" ImageAnchor="1,1" Velocity="2,0" Duration="6" />
      </Animation>
    </Action>
    <Action Name="Sit" Type="Stay" BorderType="Floor">
      <Animation>
        <Pose Image="/shime2.png" ImageAnchor="1,1" Velocity="0,0" Duration="8" />
      </Animation>
    </Action>
    <Action Name="Dragged" Type="Embedded" Class="com.group_finity.mascot.action.Dragged">
      <Animation>
        <Pose Image="/shime1.png" ImageAnchor="1,1" Velocity="0,0" Duration="2" />
        <Pose Image="/shime2.png" ImageAnchor="1,1" Velocity="0,0" Duration="2" />
      </Animation>
    </Action>
    <Action Name="Fall" Type="Embedded" Class="com.group_finity.mascot.action.Fall">
      <Animation>
        <Pose Image="/shime2.png" ImageAnchor="1,1" Velocity="0,0" Duration="3" />
      </Animation>
    </Action>
  </ActionList>
</Mascot>`;
  const shimejiUiBehaviorsXml = `<?xml version="1.0" encoding="UTF-8" ?>
<マスコット>
  <行動リスト>
    <行動 名前="歩く" 頻度="40">
      <次の行動リスト 追加="false">
        <行動参照 名前="立つ" 頻度="100" />
      </次の行動リスト>
    </行動>
  </行動リスト>
</マスコット>`;
  const shimejiZipB64 = Buffer.from(
    zipSync({
      "UiTestJi/conf/actions.xml": strToU8(shimejiUiActionsXml),
      "UiTestJi/conf/behaviors.xml": strToU8(shimejiUiBehaviorsXml),
      "UiTestJi/img/icon.png": new Uint8Array(shimejiUiPng),
      "UiTestJi/img/shime1.png": new Uint8Array(shimejiUiPng),
      "UiTestJi/img/shime2.png": new Uint8Array(shimejiUiPng),
    }),
  ).toString("base64");

  // ① 协议全流程:importZip→角色清单→confirmImport→list→activate→getFrame
  const shimejiFlow = await win.webContents
    .executeJavaScript(
      `
    (async function() {
      try {
        var prev = await window.api.shimejiImportZip({ zipBase64: ${JSON.stringify(shimejiZipB64)} });
        if (!prev || !prev.importId || !prev.characters || prev.characters.length !== 1)
          return { ok: false, stage: "import", n: prev && prev.characters ? prev.characters.length : -1 };
        var ch = prev.characters[0];
        if (ch.frameCount !== 2 || ch.format !== "ee") return { ok: false, stage: "discover", frameCount: ch.frameCount, fmt: ch.format };
        var conf = await window.api.shimejiConfirmImport({ importId: prev.importId, characterRefs: [ch.ref] });
        var pk = conf && conf.packs && conf.packs[0];
        if (!pk || !pk.id) return { ok: false, stage: "confirm" };
        var lst = await window.api.shimejiList();
        var found = (lst.packs || []).filter(function(p) { return p.id === pk.id; })[0];
        if (!found || found.frameCount !== 2 || found.actionCount < 2) return { ok: false, stage: "list", found: found };
        var act = await window.api.shimejiActivate({ id: pk.id });
        var ga = await window.api.shimejiGetActive();
        var fr = await window.api.shimejiGetFrame({ packId: pk.id, frame: "shime1.png" });
        return {
          ok: act.ok === true && !!ga && ga.id === pk.id && typeof fr === "string" && fr.length > 60,
          id: pk.id, name: pk.name, format: pk.format, actions: pk.actionCount, frames: ga && ga.frames ? ga.frames.join(",") : null
        };
      } catch (e) { return { ok: false, error: String(e) }; }
    })()
  `,
    )
    .catch(() => null);
  results.push({
    name: "shimeji: importZip→角色清单→confirmImport→list→activate→getFrame 协议全流程",
    ok: shimejiFlow?.ok === true,
    detail: shimejiFlow,
  });

  if (shimejiFlow?.ok === true) {
    // ② 设置页 DOM:第七形态选择项 + Shimeji 区块 + 导入卡(开抽屉直查,零对话框)
    const shimejiDom = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          var q = function(s) { return document.querySelector(s); };
          var gear = q('[data-testid="header-settings"]');
          if (!gear) return { ok: false, reason: "no header-settings" };
          gear.click();
          var drawer = null;
          for (var i = 0; i < 20; i++) {
            await new Promise(function(r) { setTimeout(r, 250); });
            drawer = q('[data-testid="settings-drawer"]');
            if (drawer) break;
          }
          if (!drawer) return { ok: false, reason: "no settings drawer" };
          // SettingsView 是 React.lazy(v0.22 入口包瘦身),抽屉壳先出现、内容 chunk 后到——轮询等伴学区渲染。
          // 2026-09-12 固定卡排版:5 原形 + Shimeji 卡 + 自制卡 + 加号卡;入口 + → 选择 → 导入;
          // 点 Shimeji 卡 → 包列表弹窗(含协议导入的包)→ 点包项 = 激活+切形态持久化
          var out = { formBtn: false, addCard: false, selfOpt: false, shimejiOpt: false, importCard: false, links: false, shimejiList: false, listHasPack: false, picked: false, ok: false };
          for (var j = 0; j < 30; j++) {
            await new Promise(function(r) { setTimeout(r, 200); });
            out.formBtn = !!q('[data-testid="companion-card-shimeji"]') && !!q('[data-testid="companion-card-custom"]');
            out.addCard = !!q('[data-testid="companion-form-add"]');
            if (out.formBtn && out.addCard) break;
          }
          var add = q('[data-testid="companion-form-add"]');
          if (add) add.click();
          for (var k = 0; k < 20; k++) {
            await new Promise(function(r) { setTimeout(r, 200); });
            out.selfOpt = !!q('[data-testid="companion-create-self"]');
            out.shimejiOpt = !!q('[data-testid="companion-create-shimeji"]');
            if (out.shimejiOpt) break;
          }
          var opt = q('[data-testid="companion-create-shimeji"]');
          if (opt) {
            opt.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
            opt.click();
          }
          for (var m = 0; m < 20; m++) {
            await new Promise(function(r) { setTimeout(r, 200); });
            out.importCard = !!q('[data-testid="shimeji-import"]');
            if (out.importCard) break;
          }
          // 下载站点外链排:4 站点(shimeji.org/shimejis.xyz/Cachomon/DeviantArt 搜索),href 必须真站外链
          var linkRows = document.querySelectorAll('[data-testid="shimeji-download-links"] a');
          out.links = linkRows.length === 4
            && !!q('[data-testid="shimeji-link-cachomon"]')
            && linkRows[0].getAttribute("href") === "https://shimeji.org/"
            && linkRows[3].getAttribute("href") === "https://www.deviantart.com/search?q=shimeji";
          var dclose = q('[data-testid="shimeji-dialog-close"]');
          if (dclose) dclose.click();
          await new Promise(function(r) { setTimeout(r, 300); });
          // 固定卡排版:点 Shimeji 来源卡 → 包列表弹窗(协议已导入的包在列)→ 点包项持久化
          var scard = q('[data-testid="companion-card-shimeji"]');
          if (scard) scard.click();
          for (var n = 0; n < 20; n++) {
            await new Promise(function(r) { setTimeout(r, 200); });
            out.shimejiList = !!q('[data-testid="shimeji-pack-list"]');
            if (out.shimejiList) break;
          }
          var opt2 = q('[data-testid="shimeji-pack-list"] button[data-testid^="shimeji-pack-option-"]');
          if (opt2) {
            out.listHasPack = true;
            opt2.click();
            for (var p2 = 0; p2 < 20; p2++) {
              await new Promise(function(r) { setTimeout(r, 200); });
              var st = await window.api.getSetting("companion_form");
              if (st === "shimeji") { out.picked = true; break; }
            }
          }
          // 换载具(机械臂同链):重开列表 → 色点 → 色板选 astro → manifest.vehicle 持久化
          var scard2 = q('[data-testid="companion-card-shimeji"]');
          if (scard2) scard2.click();
          for (var n2 = 0; n2 < 20; n2++) {
            await new Promise(function(r) { setTimeout(r, 200); });
            if (q('[data-testid="shimeji-pack-list"]')) break;
          }
          var dot = q('[data-testid="shimeji-pack-list"] [data-testid^="shimeji-pack-veh-"]');
          if (dot) {
            dot.click();
            var astro = null;
            for (var n3 = 0; n3 < 10; n3++) {
              astro = q('[data-testid="shimeji-veh-pick-astro"]');
              if (astro) break;
              await new Promise(function(r) { setTimeout(r, 200); });
            }
            if (astro) {
              astro.click();
              for (var n4 = 0; n4 < 20; n4++) {
                await new Promise(function(r) { setTimeout(r, 200); });
                var ga2 = await window.api.shimejiGetActive();
                if (ga2 && ga2.vehicle === "astro") { out.rethemed = true; break; }
              }
            }
          }
          var close = q('[data-testid="settings-close"]');
          if (close) close.click();
          await new Promise(function(r) { setTimeout(r, 400); });
          out.ok = out.formBtn && out.addCard && out.selfOpt && out.shimejiOpt && out.importCard && out.links && out.shimejiList && out.listHasPack && out.picked && out.rethemed;
          return out;
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "shimeji: 固定卡排版(Shimeji/自制卡)+ 新建流程 + 包列表选择持久化",
      ok: shimejiDom?.ok === true,
      detail: shimejiDom,
    });

    // ③ 帧渲染器挂载:形态切 shimeji → cp-form-shimeji 外壳 + shimeji-art(挂载拉包→帧 image 在位)
    const shimejiRender = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          await window.api.setSetting("companion_form", "shimeji");
          window.dispatchEvent(new Event("companion-config-changed"));
          var cls = "", art = false, imgs = 0;
          var veh = function() { return document.querySelector('[data-testid="shimeji-veh"]'); };
          for (var i = 0; i < 60; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var m = document.querySelector('[data-testid="companion-mascot"]');
            cls = m ? String(m.getAttribute("class")) : "";
            art = !!document.querySelector('[data-testid="shimeji-art"]');
            imgs = document.querySelectorAll('[data-testid="shimeji-art"] image').length;
            if (cls.indexOf("cp-form-shimeji") >= 0 && art && imgs >= 1) break;
          }
          var mountVisible = veh() ? parseFloat(getComputedStyle(veh()).opacity) > 0.8 : false;
          var arms = document.querySelectorAll('[data-testid="shimeji-art"] .cp-veh-arm').length;
          // 值勤姿势(打字)→ 载具浮现:走真实打字链(chat-input 聚焦→keydown)
          var input = document.querySelector('[data-testid="chat-input"]');
          if (input) input.focus();
          var mountShown = false;
          for (var j = 0; j < 40; j++) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
            await new Promise(function(r) { setTimeout(r, 250); });
            var mm = document.querySelector('[data-testid="companion-mascot"]');
            if (String(mm ? mm.getAttribute("class") : "").indexOf("cp-pose-typing") >= 0 && veh() && parseFloat(getComputedStyle(veh()).opacity) > 0.8) { mountShown = true; break; }
          }
          if (input) input.blur();
          window.dispatchEvent(new CustomEvent("companion-zone-focus", { detail: false }));
          return { ok: cls.indexOf("cp-form-shimeji") >= 0 && art && imgs >= 1 && mountVisible && arms >= 2 && mountShown, cls: cls.slice(0, 90), art: art, images: imgs, mountVisible: mountVisible, arms: arms, mountShown: mountShown };
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "shimeji: 形态切 shimeji → cp-form-shimeji + 帧渲染器挂载(image≥1)",
      ok: shimejiRender?.ok === true,
      detail: shimejiRender,
    });

    // ③b 抓/放/扔语义(companion-grab 总线 → 调度器):抓=dragged 挣扎、轻放=settle 回地面、
    // 快扔(≥2.5 与壳 throwDizzy 同阈)=air 坠落后回地面;包里合成 Dragged/Fall/Sit 动作
    const shimejiGrab = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          var sleep = function(ms) { return new Promise(function(r) { setTimeout(r, ms); }); };
          var art = function() { return document.querySelector('[data-testid="shimeji-art"]'); };
          var mode = function() { return art() ? art().dataset.mode : null; };
          var fire = function(on, speed) {
            window.dispatchEvent(new CustomEvent("companion-grab", { detail: { on: on, speed: speed } }));
          };
          var out = { ground0: mode() };
          // 抓 → dragged(挣扎)
          fire(true);
          await sleep(300);
          out.dragged = mode();
          // 轻放 → settle/ground
          fire(false, 0.5);
          await sleep(200);
          out.lightRelease = mode();
          for (var i = 0; i < 60 && mode() !== "ground"; i++) await sleep(100);
          out.lightBack = mode();
          // 快扔 → air →(重力)→ settle → ground
          fire(true);
          await sleep(200);
          fire(false, 5);
          await sleep(150);
          out.thrown = mode();
          for (var j = 0; j < 80 && mode() !== "ground"; j++) await sleep(100);
          out.thrownBack = mode();
          out.ok = out.dragged === "dragged" && out.lightBack === "ground" && out.thrown === "air" && out.thrownBack === "ground";
          return out;
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "shimeji: 抓=dragged 挣扎 / 轻放回地面 / 快扔=air 坠落回地面",
      ok: shimejiGrab?.ok === true,
      detail: shimejiGrab,
    });

    // ④ 清理回落:删包 + 形态回 ember(不留测试包污染 userData)
    const shimejiCleanup = await win.webContents
      .executeJavaScript(
        `
      (async function() {
        try {
          // 清场:删除全部 shimeji 包(ui-test DB 跨轮共享,历史轮次有残留)
          var lst0 = await window.api.shimejiList();
          for (var q = 0; q < (lst0.packs || []).length; q++) {
            await window.api.shimejiDelete({ id: lst0.packs[q].id });
          }
          var del = { ok: true };
          await window.api.setSetting("companion_form", "ember");
          window.dispatchEvent(new Event("companion-config-changed"));
          var cls = "";
          for (var i = 0; i < 30; i++) {
            await new Promise(function(r) { setTimeout(r, 100); });
            var m = document.querySelector('[data-testid="companion-mascot"]');
            cls = m ? String(m.getAttribute("class")) : "";
            if (cls.indexOf("cp-form-shimeji") < 0) break;
          }
          var lst = await window.api.shimejiList();
          var gone = (lst.packs || []).length === 0;
          var ga = await window.api.shimejiGetActive();
          return { ok: del.ok === true && gone && !ga && cls.indexOf("cp-form-shimeji") < 0, packsLeft: (lst.packs || []).length };
        } catch (e) { return { ok: false, error: String(e) }; }
      })()
    `,
      )
      .catch(() => null);
    results.push({
      name: "shimeji: delete → 包消失 + 激活清空 + 形态回落 ember",
      ok: shimejiCleanup?.ok === true,
      detail: shimejiCleanup,
    });
  }
  // ── v0.36 开屏导师(boot guide)──────────────────────────────────────
  // T-b1 引导屏出现:先重置 boot 状态(套件前段已选过课→boot_done=1/last_session 有值),
  // 清 boot_done/learner_profile/last_session 后 reload,回到"第一次打开"的向导态。
  const bootReset = await jsTimeout(win.webContents, `
    (async function() {
      try {
        await window.api.setSetting("boot_done", "");
        await window.api.setSetting("learner_profile", "");
        await window.api.setSetting("last_session", "");
        location.reload();
        return "reloading";
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  await new Promise((r) => setTimeout(r, 4000));
  const bootAppear = await jsTimeout(win.webContents, `
    (async function() {
      for (var i = 0; i < 40; i++) {
        var el = document.querySelector('[data-testid="boot-guide"]');
        if (el && el.getAttribute("data-scene")) return { scene: el.getAttribute("data-scene"), bootDone: el.getAttribute("data-boot-done") };
        await new Promise(function(r){ setTimeout(r, 250); });
      }
      return { scene: null };
    })()
  `);
  results.push({
    name: "boot: guide panel appears (welcome_intro on fresh DB)",
    ok: bootAppear?.scene === "welcome_intro" && bootAppear?.bootDone === "0",
    detail: { bootReset, bootAppear },
  });

  // T-b2 三问卡流走完:欢迎→跳过 key→填称呼+选 MBTI→选目标→试玩题→完成;
  // 经 window.api 断言画像入库 + boot_done 置位(DB 真值,非仅 UI)。
  const wizardRun = await jsTimeout(win.webContents, `
    (async function() {
      var q = function(sel){ return document.querySelector(sel); };
      var waitFor = async function(sel, tries){
        for (var i = 0; i < (tries || 60); i++) {
          var el = q(sel);
          if (el) return el;
          await new Promise(function(r){ setTimeout(r, 150); });
        }
        return null;
      };
      var click = async function(sel){ var b = await waitFor(sel); if (b) { b.click(); return true; } return false; };
      var type = async function(sel, text){
        var inp = await waitFor(sel);
        if (!inp) return false;
        var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(inp, text);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      };
      try {
        await click('[data-testid="boot-action-wizard_next"]');            // 欢迎下一步 → key
        await click('[data-testid="boot-action-wizard_next"]');            // key 先跳过 → 三问
        await type('[data-testid="boot-wizard-name"]', "ui测试员");
        await click('[data-testid="boot-mbti-ENTP"]');
        await new Promise(function(r){ setTimeout(r, 300); });       // MBTI 翻转反馈
        await click('[data-testid="boot-wizard-next1"]');                  // → 动机卡
        await click('[data-testid="boot-wizard-motive-intrinsic"]');
        await new Promise(function(r){ setTimeout(r, 300); });       // 动机翻卡反馈
        await click('[data-testid="boot-wizard-next2"]');                  // → 试玩题
        await click('[data-testid="boot-wizard-quiz-a"]');
        await new Promise(function(r){ setTimeout(r, 300); });       // 揭晓
        await click('[data-testid="boot-wizard-finish"]');                 // 完成 → course_pick
        await new Promise(function(r){ setTimeout(r, 400); });
        var el = q('[data-testid="boot-guide"]');
        var profile = await window.api.profileGet();
        var bootDone = await window.api.getSetting("boot_done");
        return { scene: el ? el.getAttribute("data-scene") : null, name: profile && profile.name, mbti: profile && profile.mbti, motiveStage: profile && profile.motiveStage, pacing: profile && profile.style && profile.style.pacing, bootDone: bootDone };
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  results.push({
    name: "boot: wizard walkthrough persists profile + boot_done (ENTP expanded)",
    ok: wizardRun?.scene === "course_pick" && wizardRun?.name === "ui测试员" &&
        wizardRun?.mbti === "ENTP" && wizardRun?.motiveStage === "intrinsic" &&
        wizardRun?.pacing === "exploratory" && wizardRun?.bootDone === "1",
    detail: wizardRun,
  });

  // T-b3 不重播:reload 后 boot_done=1 → 不再回到向导(ready_room:有课无进度默认态)。
  const noReplay = await jsTimeout(win.webContents, `
    (async function() {
      location.reload();
      return "reloading";
    })()
  `);
  await new Promise((r) => setTimeout(r, 4000));
  const afterReload = await jsTimeout(win.webContents, `
    (async function() {
      for (var i = 0; i < 60; i++) {
        var el = document.querySelector('[data-testid="boot-guide"]');
        if (el && el.getAttribute("data-scene")) {
          return { scene: el.getAttribute("data-scene"), bootDone: el.getAttribute("data-boot-done") };
        }
        await new Promise(function(r){ setTimeout(r, 250); });
      }
      return { scene: null };
    })()
  `);
  results.push({
    name: "boot: boot_done never replays wizard (no welcome_intro after reload)",
    ok: afterReload?.scene !== "welcome_intro" && afterReload?.bootDone === "1",
    detail: { noReplay, afterReload },
  });

  // T-b4 resume_last:写 last_session 指向真实课程+节点 → reload → 一键恢复进课程。
  const resumeRun = await jsTimeout(win.webContents, `
    (async function() {
      try {
        var courses = await window.api.listCourses();
        if (!courses.length) return { error: "no course" };
        var courseId = courses[0].id;
        var tree = await window.api.getCourseTree(courseId);
        var lesson = tree.find(function(n){ return n.type === "lesson"; });
        await window.api.setSetting("last_session", JSON.stringify({ courseId: courseId, nodeId: lesson ? lesson.id : null }));
        location.reload();
        return "reloading";
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  await new Promise((r) => setTimeout(r, 4000));
  const resumeScene = await jsTimeout(win.webContents, `
    (async function() {
      for (var i = 0; i < 60; i++) {
        var el = document.querySelector('[data-testid="boot-guide"]');
        if (el && el.getAttribute("data-scene") === "resume_last") return { scene: "resume_last" };
        await new Promise(function(r){ setTimeout(r, 250); });
      }
      return { scene: document.querySelector('[data-testid="boot-guide"]') ? document.querySelector('[data-testid="boot-guide"]').getAttribute("data-scene") : null };
    })()
  `);
  const resumeClicked = await jsTimeout(win.webContents, `
    (async function() {
      var btn = document.querySelector('[data-testid="boot-action-resume"]');
      if (!btn) return { clicked: false };
      btn.click();
      for (var i = 0; i < 80; i++) {
        await new Promise(function(r){ setTimeout(r, 250); });
        if (document.querySelector('[data-testid="chat-panel"]') && !document.querySelector('[data-testid="chat-no-course"]')) {
          return { clicked: true, restored: true };
        }
      }
      return { clicked: true, restored: false };
    })()
  `);
  results.push({
    name: "boot: resume_last one-click restores course session",
    ok: resumeScene?.scene === "resume_last" && resumeClicked?.restored === true,
    detail: { resumeRun, resumeScene, resumeClicked },
  });

  // T-b5 右栏学习回顾两态:清 total_xp/进度后 reload = tips 兜底;写 total_xp = recap 卡。
  // (resume 后处于选课态,右栏是 NotebookPanel —— 回退未选课态再测)
  const recapRun = await jsTimeout(win.webContents, `
    (async function() {
      try {
        await window.api.deleteCourse((await window.api.listCourses())[0].id);
        await window.api.setSetting("total_xp", "860");
        location.reload();
        return "reloading";
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  await new Promise((r) => setTimeout(r, 4000));
  const recapState = await jsTimeout(win.webContents, `
    (async function() {
      for (var i = 0; i < 60; i++) {
        var el = document.querySelector('[data-testid="boot-recap"]');
        if (el && el.getAttribute("data-mode")) {
          var xpEl = document.querySelector('[data-testid="boot-recap-xp"]');
          var tipEl = document.querySelector('[data-testid="boot-tip-text"]');
          return { mode: el.getAttribute("data-mode"), xpText: xpEl ? xpEl.textContent : null, tipText: tipEl ? tipEl.textContent.slice(0, 40) : null };
        }
        await new Promise(function(r){ setTimeout(r, 250); });
      }
      return { mode: null };
    })()
  `);
  // ── v0.36 个人资料窗口(profile window)──────────────────────────
  // 主进程直插 DB 造一条 pending 画像提议(mbti INTP),页面侧走完整 apply 链。
  const seedProfileProposal = getDb().insert(proposals).values({
    id: "uitest-profile-prop",
    nodeId: null,
    operationsJson: JSON.stringify([
      { type: "update_learner_profile", nodeId: null, profilePatch: { mbti: "INTP" } },
    ]),
    status: "pending",
    rationale: "ui-test 造数:观察到两次与画像不符的行为",
    createdAt: new Date().toISOString(),
  }).onConflictDoNothing().run();
  void seedProfileProposal;

  // ui-polish 批次 4:个人资料窗口打开时,「我声明的 / AI 建议的」两区加载中是骨架屏,不再是一个裸「…」。
  // 画像与提议各要一次 IPC 往返才到——此前首帧两区各渲染一个「…」,读屏会把省略号念出来,看着像坏了。
  // 从点开头像起用 MutationObserver 记录两区里出现过的占位形态:裸省略号 / 骨架(aria-hidden + 呼吸动画);
  // 最后「我声明的」区必须出现表单控件。量完关窗,下面的既有画像断言照常再开一次。
  {
    const skel = await jsTimeout(win.webContents, `
      (async function() {
        var waitFor = async function(sel, tries) {
          for (var i = 0; i < tries; i++) { var el = document.querySelector(sel); if (el) return el; await new Promise(function(r){ setTimeout(r, 150); }); }
          return null;
        };
        var saw = { ellipsis: 0, skeleton: 0 };
        var isBareEllipsis = function(el) { return el.children.length === 0 && (el.textContent || '').trim() === String.fromCharCode(8230); };
        // 骨架 = 自己带呼吸动画,且本身或外层容器是 aria-hidden(多行骨架把 aria-hidden 挂在外层)
        var isSkeleton = function(el) { return /animate-pulse/.test(el.getAttribute('class') || '') && !!el.closest('[aria-hidden="true"]'); };
        var inSection = function(el) { return !!(el.closest && el.closest('[data-testid="profile-section-declared"], [data-testid="profile-section-suggestions"]')); };
        var obs = new MutationObserver(function(ms) {
          for (var i = 0; i < ms.length; i++) {
            for (var j = 0; j < ms[i].addedNodes.length; j++) {
              var n = ms[i].addedNodes[j];
              if (!n || n.nodeType !== 1) continue;
              var els = [n].concat(Array.prototype.slice.call(n.querySelectorAll('*')));
              for (var k = 0; k < els.length; k++) {
                var e = els[k];
                if (!inSection(e)) continue;
                if (isBareEllipsis(e)) saw.ellipsis++;
                else if (isSkeleton(e)) saw.skeleton++;
              }
            }
          }
        });
        obs.observe(document.body, { childList: true, subtree: true });
        try {
          var btn = document.querySelector('[data-testid="header-profile"]');
          if (!btn) return { step: "header-btn", saw: saw };
          btn.click();
          var modal = await waitFor('[data-testid="profile-modal"]', 40);
          if (!modal) return { step: "modal", saw: saw };
          var declared = null, formEl = null;
          for (var i = 0; i < 60; i++) {
            declared = modal.querySelector('[data-testid="profile-section-declared"]');
            formEl = declared ? declared.querySelector('input, select, textarea, button') : null;
            if (formEl) break;
            await new Promise(function(r){ setTimeout(r, 100); });
          }
          await new Promise(function(r){ setTimeout(r, 300); });
          var sections = modal.querySelectorAll('[data-testid="profile-section-declared"] *, [data-testid="profile-section-suggestions"] *');
          var bareNow = Array.prototype.some.call(sections, isBareEllipsis);
          var close = modal.querySelector('[data-testid="profile-close"]');
          if (close) close.click();
          for (var w = 0; w < 30 && document.querySelector('[data-testid="profile-modal"]'); w++) {
            await new Promise(function(r){ setTimeout(r, 100); });
          }
          return { step: "done", saw: saw, formInDeclared: !!formEl, bareEllipsisNow: bareNow, closed: !document.querySelector('[data-testid="profile-modal"]') };
        } catch (e) { return { step: "error", error: String(e), saw: saw }; }
        finally { obs.disconnect(); }
      })()
    `).catch((e: unknown) => ({ step: "timeout", error: String(e) }));
    results.push({
      name: "ui-polish: profile modal's declared section shows a form, never a bare ellipsis",
      ok: skel?.step === "done" && skel.formInDeclared === true && skel.bareEllipsisNow === false
        && skel.saw?.ellipsis === 0 && skel.saw?.skeleton > 0,
      detail: skel,
    });
  }

  const profileUi = await jsTimeout(win.webContents, `
    (async function() {
      var waitFor = async function(sel, tries) {
        for (var i = 0; i < (tries || 40); i++) {
          var el = document.querySelector(sel);
          if (el) return el;
          await new Promise(function(r){ setTimeout(r, 150); });
        }
        return null;
      };
      try {
        var btn = await waitFor('[data-testid="header-profile"]');
        if (!btn) return { step: "header-btn", ok: false };
        btn.click();
        var modal = await waitFor('[data-testid="profile-modal"]');
        if (!modal) return { step: "modal", ok: false };
        var s1 = await waitFor('[data-testid="profile-section-declared"]');
        var s2 = await waitFor('[data-testid="profile-section-suggestions"]');
        var s3 = await waitFor('[data-testid="profile-section-memory"]');
        var card = await waitFor('[data-testid="profile-suggest-card"]');
        var cardText = card ? card.textContent : "";
        var memOff = !!(await waitFor('[data-testid="profile-memory-off"]', 8));
        var before = await window.api.profileGet();
        if (card) {
          var apply = card.querySelector('[data-testid="profile-suggest-apply"]');
          if (apply) apply.click();
        }
        var after = null;
        for (var i = 0; i < 40; i++) {
          await new Promise(function(r){ setTimeout(r, 250); });
          after = await window.api.profileGet();
          if (after && after.mbti === "INTP") break;
        }
        return {
          step: "done",
          ok: !!s1 && !!s2 && !!s3 && !!card && memOff && after && after.mbti === "INTP",
          sections: [!!s1, !!s2, !!s3],
          cardHasINTP: cardText.indexOf("INTP") >= 0,
          cardHasReason: cardText.indexOf("ui-test") >= 0 || cardText.indexOf("观察到") >= 0,
          memOff: memOff,
          mbtiBefore: before ? before.mbti : null,
          mbtiAfter: after ? after.mbti : null,
        };
      } catch (e) { return { error: String(e) }; }
    })()
  `);
  results.push({
    name: "profile window: header avatar → modal 3 sections → suggestion card apply (INTP)",
    ok: profileUi?.ok === true && profileUi?.cardHasINTP === true,
    detail: profileUi,
  });

  results.push({
    // 两态分层验证:recap 态在污染库(套件尾部 streak/掌握数非零)活断言;
    // tips 兜底态是"全新用户"边界,由 verify-learner-profile T26 源级锁分支,
    // ui-test 临时库无法在尾部还原全零状态(streak 无重置 API)。
    name: "boot: right-pane recap card (recap mode live; tips branch locked in verify-learner-profile)",
    ok: recapState?.mode === "recap" && /860/.test(recapState?.xpText ?? ""),
    detail: { recapRun, recapState },
  });


  // ── ui-polish 批次 5:Chromium 保住 8px 自定义滚动条(真实渲染量测)────────────────────────
  // 标准滚动条属性(scrollbar-width / scrollbar-color)只要不是 auto,Chromium 121+ 就整段忽略该元素的
  // ::-webkit-scrollbar 自定义样式;scrollbar-color 还会继承到每个滚动容器。批次 5 第一版把两条写在 html {} 上:
  // 源级令牌断言全绿、门禁全绿,真渲染出来一量,内层滚动条从 8px 圆角变成 15px 系统默认、悬停变色也没了。
  // 这里在真实窗口里放一个合成标定块(吃页面样式的滚动容器),直接量占宽——Chromium 上必须是 8,且两个标准
  // 属性在它身上都是 auto(= 页面里的标准属性确实只在不认旧写法的内核分支里)。
  {
    let sb: Record<string, any> = {};
    try {
      sb = (await jsTimeout(win.webContents, `
        (function() {
          var d = document.createElement('div');
          d.setAttribute('data-calib', '1');
          d.style.cssText = 'position:fixed;left:-9999px;top:0;width:200px;height:120px;overflow-y:scroll;';
          var inner = document.createElement('div');
          inner.style.height = '600px';
          d.appendChild(inner);
          document.body.appendChild(d);
          var cs = getComputedStyle(d);
          var out = { barPx: d.offsetWidth - d.clientWidth, scrollbarWidth: cs.scrollbarWidth, scrollbarColor: cs.scrollbarColor };
          d.remove();
          return out;
        })()
      `)) ?? {};
    } catch (e) {
      sb = { error: String(e) };
    }
    results.push({
      name: "ui-polish: Chromium keeps the 8px custom scrollbars (standard scrollbar props stay out of its way)",
      ok: sb.error === undefined && sb.barPx === 8 && sb.scrollbarWidth === "auto" && sb.scrollbarColor === "auto",
      detail: sb,
    });
  }

  // ── ui-polish 批次 5:下一课边界卡——高过抽屉、低过 overlay(真实命中测试)──────────────────
  // 改前:卡片 z-40 被设置抽屉的全视口根层(50)压住,看得到、点不到。第一版直接升到 floating(55),读数量出
  // 两个新问题:命令面板开着时卡片仍在面板之上、按钮照样可点;宽屏下卡片盖住模型弹层的供应商行。
  // 正确关系:抽屉 < 卡片 < 命令面板 / 输入框弹层(--z-drawer < --z-raised < --z-overlay)。三种共存各量一次。
  {
    let c5: Record<string, any> = {};
    const prevW6 = win.getBounds().width;
    const prevH6 = win.getBounds().height;
    try {
      win.focus();
      win.webContents.focus();
      if (!(await resizeViewport(win, 1600, 960))) throw new Error("resize 1600 failed");
      // 前置:在课程里(地图球在场);不在就写 last_session → reload → 引导屏一键恢复
      const inCourse = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
          var boot = document.querySelector('[data-testid="boot-action-resume"]');
          if (boot) { boot.click(); await sleep(1200); }
          for (var i = 0; i < 12; i++) { if (document.querySelector('button[data-testid^="map-node-"]')) return { step: 'in' }; await sleep(150); }
          var courses = await window.api.listCourses();
          if (!courses.length) return { step: 'no-course' };
          var courseId = courses[0].id;
          for (var c = 0; c < courses.length; c++) { if (courses[c].id === 'seed-lookatstudy-guide') courseId = courses[c].id; }
          var tree = await window.api.getCourseTree(courseId);
          var lesson = null;
          for (var n = 0; n < tree.length; n++) { if (tree[n].type === 'lesson') { lesson = tree[n]; break; } }
          await window.api.setSetting('last_session', JSON.stringify({ courseId: courseId, nodeId: lesson ? lesson.id : null }));
          location.reload();
          return { step: 'reloading' };
        })()
      `, 30_000)) ?? {};
      if (inCourse.step === "reloading") {
        await new Promise((r) => setTimeout(r, 4500));
        await jsTimeout(win.webContents, `
          (async function() {
            var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
            var boot = document.querySelector('[data-testid="boot-action-resume"]');
            if (boot) { boot.click(); await sleep(1200); }
            for (var i = 0; i < 20; i++) { if (document.querySelector('button[data-testid^="map-node-"]')) return true; await sleep(150); }
            return false;
          })()
        `, 15_000);
      }
      // 出卡:给第一门没毕业的课连答对到首次毕业(quiz:recordAnswer 的 !wasMastered 过渡发 lesson:mastered)
      const trig6: Record<string, any> = (await jsTimeout(win.webContents, `
        (async function() {
          var courses = await window.api.listCourses();
          if (!courses.length) return { error: 'no course' };
          var courseId = courses[0].id;
          for (var c = 0; c < courses.length; c++) { if (courses[c].id === 'seed-lookatstudy-guide') courseId = courses[c].id; }
          var tree = await window.api.getCourseTree(courseId);
          var lessons = [];
          for (var n = 0; n < tree.length; n++) { if (tree[n].type === 'lesson') lessons.push(tree[n]); }
          var target = null;
          for (var i = 0; i < lessons.length; i++) { var p = await window.api.getProgress(lessons[i].id); if (!p || p.status !== 'mastered') { target = lessons[i]; break; } }
          if (!target) { target = lessons[0]; await window.api.updateProgress(target.id, { status: 'in_progress' }); }
          for (var k = 0; k < 15; k++) { var r = await window.api.recordQuizAnswer(target.id, true); if (r && r.mastered) return { step: 'mastered', nodeId: target.id, answers: k + 1 }; }
          return { error: 'not mastered after 15 answers' };
        })()
      `, 30_000)) ?? {};
      c5.trig = trig6;
      const measured6: Record<string, any> = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
          var q = function(s) { return document.querySelector(s); };
          var out = {};
          var cardSel = '[data-testid="next-lesson-card"]', goSel = '[data-testid="next-lesson-go"]';
          var tid = function(el) { var t = el && el.closest ? el.closest('[data-testid]') : null; return t ? t.getAttribute('data-testid') : (el ? el.tagName : null); };
          var hitGo = function() {
            var el = q(goSel);
            if (!el) return null;
            var r = el.getBoundingClientRect();
            var top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { clickable: !!top && (top === el || el.contains(top)), coveredBy: tid(top) };
          };
          var zOf = function(sel) { var el = q(sel); return el ? getComputedStyle(el).zIndex : null; };
          try {
            await sleep(2800);  // 等庆祝粒子散去
            out.alone = { card: !!q(cardSel), go: hitGo(), cardZ: zOf(cardSel) };
            // ① 设置抽屉开着:卡片上的按钮要点得到
            q('[data-testid="header-settings"]').click();
            for (var i = 0; i < 25; i++) { await sleep(100); if (q('[data-testid="settings-drawer"]')) break; }
            await sleep(400);
            out.drawer = { open: !!q('[data-testid="settings-drawer"]'), go: hitGo(), drawerZ: zOf('[data-testid="settings-drawer"]') };
            var sc = q('[data-testid="settings-close"]'); if (sc) sc.click();
            for (var j = 0; j < 25; j++) { await sleep(100); if (!q('[data-testid="settings-drawer"]')) break; }
            // ② 命令面板开着:面板要盖住卡片(按钮点不到)
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
            for (var k = 0; k < 40; k++) { await sleep(100); if (q('[data-testid="command-palette"]')) break; }
            await sleep(300);
            out.palette = { open: !!q('[data-testid="command-palette"]'), go: hitGo(), paletteZ: zOf('[data-testid="command-palette"]') };
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            for (var m = 0; m < 40; m++) { await sleep(100); if (!q('[data-testid="command-palette"]')) break; }
            // ③ 模型弹层(向上展开):每一行的中心点,最上面画着的不能是边界卡
            var trig = q('[data-testid="composer-model-trigger"]');
            if (!trig) { out.modelMenu = { error: 'no composer-model-trigger' }; }
            else {
              trig.click();
              for (var w = 0; w < 30; w++) { await sleep(100); if (q('[data-testid="composer-model-menu"]')) break; }
              await sleep(300);
              var menu = q('[data-testid="composer-model-menu"]');
              var rows = menu ? Array.prototype.slice.call(menu.querySelectorAll('button, [role=option], [role=menuitem]')) : [];
              var cr = q(cardSel) ? q(cardSel).getBoundingClientRect() : null;
              var coveredByCard = 0, coveredByOther = 0, overlapsCard = false;
              for (var r2 = 0; r2 < rows.length; r2++) {
                var b = rows[r2].getBoundingClientRect();
                var top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                if (top && top.closest && top.closest(cardSel)) coveredByCard++;
                else if (!(top && (top === rows[r2] || rows[r2].contains(top)))) coveredByOther++;
                if (cr && b.left < cr.right && cr.left < b.right && b.top < cr.bottom && cr.top < b.bottom) overlapsCard = true;
              }
              out.modelMenu = { open: !!menu, rows: rows.length, coveredByCard: coveredByCard, coveredByOther: coveredByOther, overlapsCard: overlapsCard, vw: window.innerWidth };
              document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
              await sleep(300);
              if (q('[data-testid="composer-model-menu"]')) trig.click();
              await sleep(200);
            }
            var cls = q('[data-testid="next-lesson-close"]'); if (cls) cls.click();
            await sleep(300);
            out.cardClosed = !q(cardSel);
            return out;
          } catch (e) { return Object.assign(out, { error: String(e) }); }
        })()
      `, 45_000)) ?? {};
      c5 = { ...measured6, trig: trig6 };
    } catch (e) {
      c5 = { error: String(e), ...c5 };
    }
    const backOk6 = await resizeViewport(win, prevW6, prevH6);
    if (!backOk6) c5 = { error: String(c5.error ?? "") + " | viewport restore failed", ...c5 };
    await new Promise((r) => setTimeout(r, 700));
    results.push({
      name: "ui-polish: next-lesson card sits above drawers but below overlays (palette / composer popovers cover it)",
      ok: c5.error === undefined && c5.alone?.card === true && c5.alone?.go?.clickable === true
        && c5.drawer?.open === true && c5.drawer?.go?.clickable === true
        && c5.palette?.open === true && c5.palette?.go?.clickable === false
        && c5.modelMenu?.open === true && c5.modelMenu?.rows > 0 && c5.modelMenu?.coveredByCard === 0
        && c5.cardClosed === true,
      detail: c5,
    });
  }

  // ── ui-polish 批次 5:toast 让开左栏顶栏(T3 地图视图,真实几何)────────────────────────
  // T3 切到地图视图后,顶部只剩地图顶栏(「课程地图 / 导入课程」分段切换器)。此前 toast 的「顶部各行」
  // 清单没有它:胶囊钉在标题栏之下,正好压住分段切换器(切不到地图 / 导入)。
  // 触发方式(2026-12-20 定谳):「新对话」toast 由 ThreadSwitcher 新建按钮的 handler(App.onCreate)弹,
  // 直接 window.api.threadCreate 不弹任何 toast——旧测法在中段量到的其实是邻接测试的环境 toast。
  // 时序纪律(同日 GUI 变异轮 A 定谳):缩窗 / 切视图后 React 要下一拍才重排,「元素在场」一律轮询等,
  // 不能一次查询定生死;缩窗放在 toast 弹出之前做,它的耗时不占 toast 的 4s 存活窗口。
  {
    let t5: Record<string, any> = {};
    const prevW5 = win.getBounds().width;
    // 在页面里轮询等某个 testid 在场(带尺寸),等到返回 true
    const waitPresent = (testid: string, tries: number) => jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        for (var i = 0; i < ${tries}; i++) {
          var el = document.querySelector('[data-testid="${testid}"]');
          if (el && el.getBoundingClientRect().height > 0) return true;
          await sleep(60);
        }
        return false;
      })()
    `, 15_000);
    // 点「+」弹 toast → 切地图视图 → 量胶囊与顶栏(假定此刻已在 420 宽的单栏档、对话视图)
    const fireAndMeasure = () => jsTimeout(win.webContents, `
      (async function() {
        var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
        var q = function(s) { return document.querySelector(s); };
        var toastSel = '[data-testid^="toast-"]:not([data-testid^="toast-action-"])';
        var out = {};
        try {
          var chat = q('[data-testid="t3-btn-chat"]');
          if (chat) chat.click();
          for (var i = 0; i < 12; i++) { await sleep(60); if (q('[data-testid="thread-new"]')) break; }
          var btn = q('[data-testid="thread-new"]');
          if (!btn) return { error: 'no thread-new', vw: window.innerWidth };
          btn.click();
          for (var j = 0; j < 40; j++) { await sleep(50); if (q(toastSel)) break; }
          if (!q(toastSel)) return { error: 'toast 没弹出来' };
          var b = q('[data-testid="t3-btn-rail"]');
          if (!b) return { error: 'no t3-btn-rail', vw: window.innerWidth };
          b.click();
          var tb = null;
          for (var k = 0; k < 40; k++) { await sleep(60); tb = q('[data-testid="map-rail-topbar"]'); if (tb && tb.getBoundingClientRect().height > 0) break; }
          if (!tb) return { error: 'no rail topbar' };
          await sleep(150);  // 等胶囊按新布局重新落位
          var toast = q(toastSel);
          if (!toast) return { error: 'toast exited before measure' };
          var rr = function(el) { var c = el.getBoundingClientRect(); return { l: c.left, t: c.top, r: c.right, b: c.bottom }; };
          var tr = rr(toast), tbr = rr(tb);
          var inter = function(a, c) { return a.l < c.r && c.l < a.r && a.t < c.b && c.t < a.b; };
          out.toastTop = Math.round(tr.t * 10) / 10;
          out.railTopbarBottom = Math.round(tbr.b * 10) / 10;
          out.overlapsRailTopbar = inter(tr, tbr);
          out.toastZ = getComputedStyle(toast.parentElement).zIndex;
          out.vw = window.innerWidth;
          return out;
        } catch (e) { return Object.assign(out, { error: String(e) }); }
      })()
    `, 20_000);
    try {
      win.focus();
      win.webContents.focus();
      // ① 预备(宽窗):尾部 reload 后常是空会话态(thread-switcher-empty,无「+」),且地图球可能全锁 /
      //    不在场(red10:balls=0)——不依赖球:API 建会话 + 写 last_session + reload,引导屏在场先点一键恢复
      let ready = false;
      let prep: Record<string, any> = {};
      for (let attempt = 0; attempt < 2 && !ready; attempt++) {
        prep = (await jsTimeout(win.webContents, `
          (async function() {
            var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
            var q = function(s) { return document.querySelector(s); };
            var boot = q('[data-testid="boot-action-resume"]');
            if (boot) { boot.click(); await sleep(1200); }
            for (var i = 0; i < 12; i++) { if (q('[data-testid="thread-new"]')) return { step: 'ready' }; await sleep(150); }
            var courses = await window.api.listCourses();
            if (!courses.length) return { step: 'no-course' };
            var courseId = courses[0].id;
            for (var c = 0; c < courses.length; c++) { if (courses[c].id === 'seed-lookatstudy-guide') courseId = courses[c].id; }
            var tree = await window.api.getCourseTree(courseId);
            var lesson = null;
            for (var n = 0; n < tree.length; n++) { if (tree[n].type === 'lesson') { lesson = tree[n]; break; } }
            if (!lesson) return { step: 'no-lesson' };
            await window.api.threadCreate({ courseId: courseId, focusNodeId: lesson.id });
            await window.api.setSetting('last_session', JSON.stringify({ courseId: courseId, nodeId: lesson.id }));
            location.reload();
            return { step: 'reloading' };
          })()
        `, 30_000)) ?? {};
        if (prep.step === "ready") ready = true;
        else if (prep.step === "reloading") await new Promise((r) => setTimeout(r, 4500));
        else break;
      }
      if (!ready) throw new Error("前置不满足: " + JSON.stringify(prep));
      // ② 先缩到 420(T3 单栏档,默认对话视图),等分段切换器在场
      if (!(await resizeViewport(win, 420, 800))) throw new Error("resize 420 failed");
      const t3Rail = await waitPresent("t3-btn-rail", 30);
      if (!t3Rail) throw new Error("resize 420 后单栏档没出现");
      const t3New = await waitPresent("thread-new", 15);
      if (t3New) {
        // ③a 单栏档里有「+」:弹 toast → 切地图 → 量(缩窗耗时不占存活窗口)
        t5 = (await fireAndMeasure()) ?? {};
      } else {
        // ③b 兜底(单栏档没有「+」):退回宽窗弹 toast,再缩窗切地图
        if (!(await resizeViewport(win, prevW5, 800))) throw new Error("resize back failed");
        if (!(await waitPresent("thread-new", 30))) throw new Error("宽窗下也没有「+」");
        const fired = (await jsTimeout(win.webContents, `
          (async function() {
            var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
            var toastSel = '[data-testid^="toast-"]:not([data-testid^="toast-action-"])';
            document.querySelector('[data-testid="thread-new"]').click();
            for (var i = 0; i < 40; i++) { await sleep(50); if (document.querySelector(toastSel)) return true; }
            return false;
          })()
        `, 10_000)) ?? false;
        if (!fired) throw new Error("toast 没弹出来(宽窗)");
        if (!(await resizeViewport(win, 420, 800))) throw new Error("resize 420 failed");
        await waitPresent("t3-btn-rail", 30);
        t5 = (await jsTimeout(win.webContents, `
          (async function() {
            var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
            var toastSel = '[data-testid^="toast-"]:not([data-testid^="toast-action-"])';
            var out = {};
            try {
              var b = document.querySelector('[data-testid="t3-btn-rail"]');
              if (!b) return { error: 'no t3-btn-rail', vw: window.innerWidth };
              b.click();
              var tb = null;
              for (var k = 0; k < 40; k++) { await sleep(60); tb = document.querySelector('[data-testid="map-rail-topbar"]'); if (tb && tb.getBoundingClientRect().height > 0) break; }
              if (!tb) return { error: 'no rail topbar' };
              await sleep(150);
              var toast = document.querySelector(toastSel);
              if (!toast) return { error: 'toast exited before measure' };
              var rr = function(el) { var c = el.getBoundingClientRect(); return { l: c.left, t: c.top, r: c.right, b: c.bottom }; };
              var tr = rr(toast), tbr = rr(tb);
              out.toastTop = Math.round(tr.t * 10) / 10;
              out.railTopbarBottom = Math.round(tbr.b * 10) / 10;
              out.overlapsRailTopbar = tr.l < tbr.r && tbr.l < tr.r && tr.t < tbr.b && tbr.t < tr.b;
              out.toastZ = getComputedStyle(toast.parentElement).zIndex;
              out.vw = window.innerWidth;
              out.fallback = true;
              return out;
            } catch (e) { return Object.assign(out, { error: String(e) }); }
          })()
        `, 15_000)) ?? {};
      }
      // ④ 复位视口(校验过的恢复);失败就地记入 detail
      if (!(await resizeViewport(win, prevW5, 800))) t5 = { error: String(t5.error ?? "") + " | viewport restore failed", ...t5 };
      // ⑤ 等 toast 退场,不带出这一段
      t5.toastGone = (await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
          for (var i = 0; i < 50; i++) { await sleep(200); if (!document.querySelector('[data-testid^="toast-"]:not([data-testid^="toast-action-"])')) return true; }
          return false;
        })()
      `, 15_000)) ?? false;
    } catch (e) {
      t5 = { error: String(e) };
      const backOk = await resizeViewport(win, prevW5, 800);
      if (!backOk) t5.error += " | viewport restore failed";
    }
    await new Promise((r) => setTimeout(r, 700));
    results.push({
      name: "ui-polish: toast clears the map rail top bar in T3 map view",
      ok: t5.error === undefined && typeof t5.toastTop === "number" && typeof t5.railTopbarBottom === "number"
        && t5.toastTop >= t5.railTopbarBottom && t5.overlapsRailTopbar === false && Number(t5.toastZ) > 40 && t5.toastGone === true,
      detail: t5,
    });
  }

  // ── ui-polish 画像空态:未设置画像(learner_profile 缺失)时弹窗必须落到表单,不许永久骨架 ──
  // profile:get 对未设置返回 null,渲染层曾用「profile ? 表单 : 骨架」的 falsy 判断把它卡死在骨架
  // (v0.36 起既有,收尾复评 2026-12-20 挖出);修复 = 渲染层把 null 兜底成 emptyProfile。
  {
    let p6: Record<string, any> = {};
    try {
      win.focus();
      win.webContents.focus();
      const saved6: unknown = await jsTimeout(win.webContents, `window.api.profileGet()`, 10_000);
      await jsTimeout(win.webContents, `window.api.setSetting('learner_profile', '')`, 10_000);
      // 弹窗只在挂载时拉 profileGet:先关掉可能开着的,再重开
      await jsTimeout(win.webContents, `
        (function() {
          var m = document.querySelector('[data-testid="profile-modal"]');
          var c = document.querySelector('[data-testid="profile-close"]');
          if (m && c) c.click();
          return true;
        })()
      `, 10_000).catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
      await jsTimeout(win.webContents, `document.querySelector('[data-testid="header-profile"]').click(); true`, 10_000);
      const m6: Record<string, any> = await jsTimeout(win.webContents, `
        (async function() {
          var sleep = function(ms) { return new Promise(function(r){ setTimeout(r, ms); }); };
          var q = function(s) { return document.querySelector(s); };
          var out = {};
          for (var i = 0; i < 20; i++) { await sleep(150); if (q('[data-testid="profile-modal"]')) break; }
          await sleep(800);  // 等 IPC 往返(修复前这里永远是骨架、0 个输入)
          out.modalOpen = !!q('[data-testid="profile-modal"]');
          out.fields = document.querySelectorAll('[data-testid="profile-modal"] input, [data-testid="profile-modal"] textarea, [data-testid="profile-modal"] select').length;
          out.skeleton = document.querySelectorAll('[data-testid="profile-declared-skeleton"]').length;
          return out;
        })()
      `, 20_000) ?? {};
      p6 = m6;
      // 收尾:关弹窗 + 还原画像(先前有就写回,没有就保持空)
      await jsTimeout(win.webContents, `
        (function() {
          var c = document.querySelector('[data-testid="profile-close"]');
          if (c) c.click();
          return true;
        })()
      `, 10_000).catch(() => {});
      if (saved6 !== null && saved6 !== undefined) {
        await jsTimeout(win.webContents, `window.api.setSetting('learner_profile', ${JSON.stringify(JSON.stringify(saved6))})`, 10_000).catch(() => {});
      }
    } catch (e) {
      p6 = { error: String(e), ...p6 };
    }
    results.push({
      name: "ui-polish: profile modal shows the declaration form when no profile has been set",
      ok: p6.error === undefined && p6.modalOpen === true && p6.skeleton === 0 && (p6.fields ?? 0) >= 2,
      detail: p6,
    });
  }

  // mobile-usability(2026-12-23):窄屏模型管理。改前实测(390×844,Playwright 对 serve):服务商列表是横向
  // 滚动条——总滚动宽 7090px≈19 屏、每个按钮 350px=整行宽,一屏只看得见 1 家;「新建自定义」在第 18 屏外;
  // 详情被挤到下方 356px 里还要内部滚动。修复 = 窄屏(<768,沿用 md 断点)全屏页 + 列表→详情两级导航,
  // 桌面双栏不动。这里压到 420×800(与上面抽屉块同宽)量五件事,测完还原 1280:
  // ① 列表页:面板=视口、纵向滚动零横溢、可见行 ≥8、行高 ≥44、新建按钮滚到底可达
  // ② 详情页:字段撑满所在行(行是纵向)且 ≥44px、返回钮在场、底下的列表层 inert(Tab 摸不到被盖住的行)
  // ③ 逐级退:返回 → 列表滚动位置保持 + 焦点回原行;列表页 Esc → 关窗(抽屉不动)+ 焦点回抽屉模型卡
  // ④ 键盘场景(420×500):API Key 输入框完整在视口内;Esc 两次 = 退一级 + 关窗
  // ⑤ 还原 1280×800:桌面双栏矩形 == 改前基线(MM_DESKTOP_BASELINE 录自未改代码、同机同窗口)
  {
    const mmq = (body: string, ms = 30_000): Promise<any> =>
      jsTimeout(
        win.webContents,
        `(async function() {
          var sleep = function(ms2) { return new Promise(function(r){ setTimeout(r, ms2); }); };
          var q = function(s) { return document.querySelector(s); };
          var rect = function(el) {
            if (!el) return null;
            var b = el.getBoundingClientRect();
            return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) };
          };
          var fillsViewport = function(el) {
            if (!el) return false;
            var b = el.getBoundingClientRect();
            return Math.abs(b.left) <= 1 && Math.abs(b.top) <= 1 && Math.abs(b.right - window.innerWidth) <= 1 && Math.abs(b.bottom - window.innerHeight) <= 1;
          };
          var openManager = async function() {
            q('[data-testid="header-settings"]').click();
            for (var i = 0; i < 30; i++) { await sleep(150); if (q('[data-testid="model-card-manage"]')) break; }
            await sleep(300);
            var card = q('[data-testid="model-card-manage"]');
            card.focus();
            card.click();
            for (var j = 0; j < 40; j++) { await sleep(150); if (q('[data-testid="model-manager-list"]')) break; }
            await sleep(900);  // 懒 chunk + 五路 IPC + key 标志
          };
          var closeAll = async function() {
            var mc = q('[data-testid="model-manager-close"]'); if (mc) mc.click();
            await sleep(300);
            var sc = q('[data-testid="settings-close"]'); if (sc) sc.click();
            await sleep(300);
          };
          var out = {};
          try {
            ${body}
          } catch (e) { out.error = String(e); }
          return out;
        })()`,
        ms,
      ).catch(() => null);
    // 改前基线:录自未改代码(2026-12-23,同一台机器、同一 ui-test 窗口 1280×800 → 视口 1280×774,
    // 点开第一家预设 mm-provider-glm 之后量)——桌面双栏「零变化」的对照。改了桌面几何就会在这里变红;
    // 确属有意的桌面改动才改这张表,并在提交说明里写清前后读数。
    const MM_DESKTOP_BASELINE = {
      panel: { x: 200, y: 54, w: 880, h: 666 },
      closeBtn: { x: 1029, y: 67, w: 34, h: 34 },
      header: { x: 200, y: 54, w: 880, h: 61 },
      search: { x: 209, y: 123, w: 237, h: 36 },
      listClientW: 246,
      addCustom: { x: 209, y: 1045, w: 229, h: 40 },
      detail: { x: 455, y: 115, w: 625, h: 605 },
      keyInput: { x: 472, y: 260, w: 536, h: 37 },
      modelSelect: { x: 472, y: 338, w: 436, h: 36 },
      testBtn: { x: 917, y: 339, w: 82, h: 34 },
    } as Record<string, any>;
    let r1: any = null;
    let r2: any = null;
    let r3: any = null;
    let r4: any = null;
    let r5: any = null;
    try {
      win.focus();
      win.webContents.focus();
      // 前面的块可能留着开着的抽屉/弹窗:先收干净
      await mmq(`var sc0 = q('[data-testid="settings-close"]'); if (sc0) sc0.click(); await sleep(300);`, 10_000);
      await resizeViewport(win, 420, 800);
      await new Promise((r) => setTimeout(r, 500));

      // ① 列表页
      r1 = await mmq(`
        out.step = "list";
        await openManager();
        out.viewport = { w: window.innerWidth, h: window.innerHeight };
        var panel = q('[data-testid="model-manager-modal"] [role="dialog"]');
        out.panelFills = fillsViewport(panel);
        out.scrollerIsNarrow = !!q('[data-testid="mm-narrow-scroll"]');
        var scroller = q('[data-testid="mm-narrow-scroll"]') || (panel && panel.querySelector(".overflow-y-auto")) || panel;
        var sr = scroller.getBoundingClientRect();
        var list = q('[data-testid="model-manager-list"]');
        out.listPresent = !!list;
        if (list) {
          var inView = function(b) { var r = b.getBoundingClientRect(); return r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1 && r.left >= sr.left - 1 && r.right <= sr.right + 1; };
          out.listFlexDir = getComputedStyle(list).flexDirection;
          var rows = Array.prototype.slice.call(list.querySelectorAll('[data-testid^="mm-provider-"]'));
          out.rowCount = rows.length;
          out.rowsFullyVisible = rows.filter(inView).length;
          out.minRowH = rows.length ? Math.min.apply(null, rows.map(function(b) { return b.getBoundingClientRect().height; })) : 0;
          var lcs = getComputedStyle(list);
          var contentW = list.clientWidth - parseFloat(lcs.paddingLeft) - parseFloat(lcs.paddingRight);
          out.listContentW = Math.round(contentW);
          out.rowWidthEqualsContent = rows.length > 0 && Math.abs(rows[0].getBoundingClientRect().width - contentW) <= 1;
          out.scrollerScrollW = scroller.scrollWidth;
          out.scrollerClientW = scroller.clientWidth;
          out.docScrollW = document.documentElement.scrollWidth;
          out.detailInList = !!q('[data-testid="model-manager-detail"]');
          out.activeCard = !!q('[data-testid="mm-active-card"]');
          out.backInList = !!q('[data-testid="mm-narrow-back"]');
          scroller.scrollTop = scroller.scrollHeight;
          await sleep(150);
          out.addCustomReachable = inView(q('[data-testid="mm-add-custom"]'));
          scroller.scrollTop = Math.min(160, scroller.scrollHeight - scroller.clientHeight);
          await sleep(150);
          out.scrollTopBefore = Math.round(scroller.scrollTop);
          out.scrollerScrollable = scroller.scrollHeight > scroller.clientHeight + 1;
        }
      `);

      // ② 详情页:点一个此刻完全可见的行
      r2 = await mmq(`
        out.step = "detail";
        var scroller = q('[data-testid="mm-narrow-scroll"]');
        var sr = scroller.getBoundingClientRect();
        var list = q('[data-testid="model-manager-list"]');
        // 只点预设行(自定义行的字段 testid 不同);被吸顶搜索条盖住的行不算「可见」
        var rows = Array.prototype.slice.call(list.querySelectorAll('[data-testid^="mm-provider-"]')).filter(function(b) {
          return b.getAttribute("data-testid").indexOf("mm-provider-custom-") !== 0;
        });
        var sticky = q('[data-testid="model-manager-search"]');
        var topLimit = sticky ? sticky.getBoundingClientRect().bottom : sr.top;
        var target = null;
        for (var k = 0; k < rows.length; k++) {
          var r = rows[k].getBoundingClientRect();
          if (r.top >= topLimit - 1 && r.bottom <= sr.bottom + 1) { target = rows[k]; break; }
        }
        if (!target) target = rows[0];
        out.clickedTestId = target.getAttribute("data-testid");
        target.focus();
        target.click();
        for (var m = 0; m < 30; m++) { await sleep(150); if (q('[data-testid="mm-narrow-back"]')) break; }
        await sleep(600);  // 进场转场
        var panel = q('[data-testid="model-manager-modal"] [role="dialog"]');
        out.panelFills = fillsViewport(panel);
        out.backPresent = !!q('[data-testid="mm-narrow-back"]');
        var backRect = rect(q('[data-testid="mm-narrow-back"]'));
        out.backH = backRect ? backRect.h : 0;
        var listEl = q('[data-testid="model-manager-list"]');
        out.listUnderneathInert = !!listEl && !!listEl.closest("[inert]");
        var wrap = q('[data-testid="model-manager-detail"]');
        out.detailPresent = !!wrap;
        if (wrap) {
          var wcs = getComputedStyle(wrap);
          out.detailContentW = Math.round(wrap.clientWidth - parseFloat(wcs.paddingLeft) - parseFloat(wcs.paddingRight));
          // 「全宽」口径:字段宽 == 它所在行容器的内宽,且该行是纵向(没有被挤在别的控件旁边)
          var fw = function(sel) {
            var el = q(sel);
            if (!el) return null;
            var b = el.getBoundingClientRect();
            var row = el.parentElement;
            var rcs = getComputedStyle(row);
            var rowW = row.clientWidth - parseFloat(rcs.paddingLeft) - parseFloat(rcs.paddingRight);
            return { w: Math.round(b.width), h: Math.round(b.height), full: Math.abs(b.width - rowW) <= 1, rowDir: rcs.flexDirection, h44: b.height >= 44 };
          };
          out.keyInput = fw('[data-testid="mm-key-input"]');
          out.modelSelect = fw('[data-testid="mm-model-select"]');
          out.testBtn = fw('[data-testid="mm-test-btn"]');
        }
      `);

      // ③ 逐级退:返回 → 列表;Esc → 关窗
      r3 = await mmq(`
        out.step = "back";
        q('[data-testid="mm-narrow-back"]').click();
        await sleep(500);
        out.backGone = !q('[data-testid="mm-narrow-back"]');
        var scroller = q('[data-testid="mm-narrow-scroll"]');
        out.scrollTopAfter = scroller ? Math.round(scroller.scrollTop) : -1;
        out.focusAfterBack = document.activeElement ? (document.activeElement.getAttribute("data-testid") || document.activeElement.tagName) : null;
        out.step = "esc";
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        await sleep(400);
        out.modalClosedByEsc = !q('[data-testid="model-manager-modal"]');
        out.drawerStillOpen = !!q('[data-testid="settings-drawer"]');
        out.focusAfterClose = document.activeElement ? (document.activeElement.getAttribute("data-testid") || document.activeElement.tagName) : null;
      `);
      await mmq(`await closeAll();`, 10_000);

      // ④ 键盘场景:可视高度压到 500(模拟软键盘占掉下半屏),聚焦 API Key 输入框
      await resizeViewport(win, 420, 500);
      await new Promise((r) => setTimeout(r, 500));
      r4 = await mmq(`
        out.step = "keyboard";
        out.viewport = { w: window.innerWidth, h: window.innerHeight };
        await openManager();
        var scroller = q('[data-testid="mm-narrow-scroll"]');
        var first = q('[data-testid="model-manager-list"] [data-testid^="mm-provider-"]:not([data-testid^="mm-provider-custom-"])');
        first.click();
        for (var m = 0; m < 30; m++) { await sleep(150); if (q('[data-testid="mm-narrow-back"]')) break; }
        await sleep(600);
        out.panelFills = fillsViewport(q('[data-testid="model-manager-modal"] [role="dialog"]'));
        var input = q('[data-testid="mm-key-input"]');
        input.focus();
        await sleep(300);
        var r = input.getBoundingClientRect();
        var head = q('[data-testid="mm-narrow-back"]');
        var hb = head ? head.getBoundingClientRect() : { bottom: 0 };
        out.headerBottom = Math.round(hb.bottom);
        out.inputRect = rect(input);
        out.inputInsideViewport = r.height > 0 && r.top >= Math.floor(hb.bottom) - 1 && r.bottom <= window.innerHeight + 1;
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        await sleep(400);
        out.escBackToList = !q('[data-testid="mm-narrow-back"]') && !!q('[data-testid="model-manager-modal"]');
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        await sleep(400);
        out.closed = !q('[data-testid="model-manager-modal"]');
        await closeAll();
      `);

      // ⑤ 桌面对照
      await resizeViewport(win, 1280, 800);
      await new Promise((r) => setTimeout(r, 500));
      r5 = await mmq(`
        out.step = "desktop";
        await openManager();
        out.viewport = { w: window.innerWidth, h: window.innerHeight };
        // 点开第一家预设:详情字段(Key 输入 / 模型选择 / 测试钮)才有读数
        var row = q('[data-testid="model-manager-list"] [data-testid^="mm-provider-"]:not([data-testid^="mm-provider-custom-"])');
        out.clickedTestId = row ? row.getAttribute("data-testid") : null;
        row.click();
        await sleep(400);
        out.panel = rect(q('[data-testid="model-manager-modal"] [role="dialog"]'));
        var closeBtn = q('[data-testid="model-manager-close"]');
        out.closeBtn = rect(closeBtn);
        out.header = rect(closeBtn ? closeBtn.parentElement : null);
        var search = q('[data-testid="model-manager-search"]');
        out.search = rect(search);
        var list = q('[data-testid="model-manager-list"]');
        out.listClientW = list ? list.clientWidth : -1;
        out.listFlexDir = list ? getComputedStyle(list).flexDirection : null;
        out.addCustom = rect(q('[data-testid="mm-add-custom"]'));
        out.detail = rect(q('[data-testid="model-manager-detail"]'));
        out.keyInput = rect(q('[data-testid="mm-key-input"]'));
        out.modelSelect = rect(q('[data-testid="mm-model-select"]'));
        out.testBtn = rect(q('[data-testid="mm-test-btn"]'));
        out.twoPane = !!list && !!q('[data-testid="model-manager-detail"]');
        out.narrowBack = !!q('[data-testid="mm-narrow-back"]');
        await closeAll();
      `);
    } catch (e) {
      r1 = { error: String(e), ...(r1 ?? {}) };
    } finally {
      await resizeViewport(win, 1280, 800).catch(() => {});
      await mmq(`await closeAll();`, 10_000);
    }
    const noErr = (r: any) => !!r && r.error === undefined;
    const fieldOk = (f: any) => !!f && f.full === true && f.rowDir === "column" && f.h44 === true;
    const sameRect = (x: any, y: any) => !!x && !!y && ["x", "y", "w", "h"].every((k) => Math.abs(x[k] - y[k]) <= 1);
    results.push({
      name: "mobile-usability: model manager narrow list is a full-screen vertical list",
      ok: noErr(r1) && r1.panelFills === true && r1.listPresent === true && r1.scrollerIsNarrow === true
        && r1.listFlexDir === "column" && r1.scrollerScrollW <= r1.scrollerClientW + 1 && r1.docScrollW <= r1.viewport.w + 1
        && r1.rowsFullyVisible >= 8 && r1.minRowH >= 44 && r1.rowWidthEqualsContent === true
        && r1.detailInList === false && r1.activeCard === true && r1.backInList === false && r1.addCustomReachable === true,
      detail: r1,
    });
    results.push({
      name: "mobile-usability: model manager narrow detail is full-screen with full-width 44px fields",
      ok: noErr(r2) && r2.panelFills === true && r2.backPresent === true && r2.backH >= 44 && r2.listUnderneathInert === true
        && r2.detailPresent === true && fieldOk(r2.keyInput) && fieldOk(r2.modelSelect) && fieldOk(r2.testBtn),
      detail: r2,
    });
    results.push({
      name: "mobile-usability: model manager back returns to the list with scroll and focus restored; Esc closes one level at a time",
      ok: noErr(r3) && r3.backGone === true && r3.focusAfterBack === r2.clickedTestId && r1.scrollerScrollable === true
        && Math.abs(r3.scrollTopAfter - r1.scrollTopBefore) <= 1
        && r3.modalClosedByEsc === true && r3.drawerStillOpen === true && r3.focusAfterClose === "model-card-manage",
      detail: { ...r3, clickedTestId: r2 ? r2.clickedTestId : null, scrollTopBefore: r1 ? r1.scrollTopBefore : null },
    });
    results.push({
      name: "mobile-usability: model manager API key input stays fully visible with the keyboard up (420x500)",
      ok: noErr(r4) && r4.panelFills === true && r4.inputInsideViewport === true && r4.escBackToList === true && r4.closed === true,
      detail: r4,
    });
    results.push({
      name: "mobile-usability: model manager desktop two-pane geometry is unchanged at 1280",
      ok: noErr(r5) && MM_DESKTOP_BASELINE !== null && r5.twoPane === true && r5.narrowBack === false && r5.listFlexDir === "column"
        && sameRect(r5.panel, MM_DESKTOP_BASELINE.panel) && r5.listClientW === MM_DESKTOP_BASELINE.listClientW
        && sameRect(r5.detail, MM_DESKTOP_BASELINE.detail) && sameRect(r5.keyInput, MM_DESKTOP_BASELINE.keyInput)
        && sameRect(r5.modelSelect, MM_DESKTOP_BASELINE.modelSelect) && sameRect(r5.testBtn, MM_DESKTOP_BASELINE.testBtn)
        && sameRect(r5.addCustom, MM_DESKTOP_BASELINE.addCustom) && sameRect(r5.search, MM_DESKTOP_BASELINE.search)
        && sameRect(r5.closeBtn, MM_DESKTOP_BASELINE.closeBtn) && sameRect(r5.header, MM_DESKTOP_BASELINE.header),
      detail: { actual: r5, baseline: MM_DESKTOP_BASELINE },
    });
  }

  const allOk = results.every((r) => r.ok);
  const report = { overall: allOk, results, timestamp: new Date().toISOString() };
  writeFileSync(join(process.cwd(), ".ui-test-result.json"), JSON.stringify(report, null, 2));
  console.error("UI_TEST_RESULT=" + JSON.stringify(report));

  // 截图作为视觉证据（可选，--screenshot 触发）。落 cwd/ui-screenshot.png。
  // 注意:本环境 disableHardwareAcceleration 下 capturePage 可能返回 0x0,
  // 截图功能在某些机器上不可用;用 DOM 断言作为主验证手段。
  if (screenshot) {
    try {
      const img = await win.webContents.capturePage();
      writeFileSync(join(process.cwd(), "ui-screenshot.png"), img.toPNG());
      console.error("[lookatstudy] screenshot saved to ui-screenshot.png");
    } catch (e) {
      console.error("[lookatstudy] screenshot failed:", e);
    }
  }

  if (!allOk) process.exitCode = 1;
}
