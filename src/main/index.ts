/**
 * Electron 主进程入口。
 *
 * 职责：
 * 1. 创建 BrowserWindow
 * 2. 初始化 SQLite（initDb）
 * 3. 注册 IPC handlers
 * 4. 加载种子课程（ensureSeedCourse）
 * 5. dev 模式从 vite dev server 加载，生产从打包文件加载
 */
import { app, BrowserWindow, session, shell } from "electron";
import { join, resolve } from "node:path";
import { writeFileSync, appendFileSync } from "node:fs";
import { initDb, getDb, markDirty } from "./db/index.js";
import { setupIpc } from "./ipc/electron-wiring.js";
import { setupContextMenu } from "./context-menu.js";
import { isAllowedExternalUrl } from "./lib/external-url.js";
import { ensureSeedCourse } from "./services/seed.js";
import { ensureExamNodesForExistingCourses } from "./services/course-generator.js";
import { loadEnv, getZaiConfig } from "./services/env.js";
import { seedBuiltinSouls } from "./services/souls/soul-service.js";
import { setStateEmitter } from "./lib/state-emitter.js";
import { syncPetWindow } from "./pet-window.js";
import { setExamStatusSender } from "./services/exam-generation-store.js";
import { settings as settingsTable, customProviders } from "./db/schema.js";
import { eq } from "drizzle-orm";
import { runSelfTest } from "./dev-harness/self-test.js";
import { runShots } from "./dev-harness/shots.js";
import { runUiTest } from "./dev-harness/ui-test.js";
import { runHighlightTest } from "./dev-harness/highlight-test.js";

// 主进程以 CJS 打包（见 vite.config.ts），__dirname 天然可用。
// 这里的声明只为 TypeScript 类型检查；运行时被 CJS 全局覆盖。
declare const __dirname: string;

const DEV_SERVER_URL = "http://localhost:5173";
const isDev = !app.isPackaged;

// 把 main process 的 console.error 重定向到日志文件,方便调试导入管线。
const LOG_FILE = join(app?.getPath?.("userData") ?? process.env.APPDATA ?? ".", "lookatstudy-import.log");
try {
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    origError(...args);
    try { appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${args.map(String).join(" ")}\n`); } catch { /* ignore */ }
  };
  // 启动时清空旧日志
  try { writeFileSync(LOG_FILE, `[${new Date().toISOString()}] === electron started ===\n`); } catch { /* ignore */ }
} catch { /* ignore */ }

// 项目根目录：从 dist-electron/main/ 退两级到项目根
const PROJECT_ROOT = resolve(__dirname, "../..");

// 关闭硬件加速。
// 原因：Windows 上 Electron GPU 磁盘缓存创建经常因权限失败
// （`Gpu Cache Creation failed: -2` / `Unable to move the cache: 拒绝访问`），
// 导致渲染层 DOM 正常但合成失败 → 黑屏窗口。
// 软件合成对本应用（无 3D / 无视频）完全够用，且更稳定。
// 必须在 app.whenReady() 之前调用。
// --shots/--shots-en(README 截图模式)例外:capturePage 需要真实 GPU 合成,禁用后可能抓到空帧。
const isShotsRun = process.argv.includes("--shots") || process.argv.includes("--shots-en");
if (!isShotsRun) {
  app.disableHardwareAcceleration();
}

// Electron 44/Windows(v0.35 升级实测):Chromium 的原生窗口遮挡计算会把透明窗/
// 挪屏外窗/被遮窗标成 visibilityState=hidden —— 页面级 rAF 全停(伴学动画冻结,
// ui-test 插桩 rafTicks=0 + visState=hidden 实锤;33 无此行为)。桌宠透明窗与
// ui-test 隐身窗都依赖"show 着但视觉不可见仍产帧",关掉该遮挡计算。
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

let mainWindow: BrowserWindow | null = null;


function createWindow(): void {
  // v0.12 语音输入:允许渲染层请求麦克风(默认 handler 会拒,getUserMedia 直接失败)。
  // 只放行 media(麦克风),其余权限仍走默认询问/拒绝。
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "media");
    });
  } catch {
    /* 测试模式等无 session 场景 */
  }

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 832,
    // minWidth=560 = 单栏档(T3)对话的舒适下限。三档布局(T1≥1240 三栏 / T2≥920 双栏 /
    // T3 单栏+按钮组)由渲染层 paneTiers.ts 决定,窗口可自由缩放跨档。
    // 低于此值三栏 flex 布局会溢出(右栏 min-w 被挤)。改宽度规则时同步算这个。
    minWidth: 560,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: "LookatStudy",
    backgroundColor: "#0a0a0a",
    webPreferences: {
      // preload 与 main 平级：dist-electron/preload/index.js
      preload: join(PROJECT_ROOT, "dist-electron/preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // preload 用到部分 Node API（ipcRenderer）
    },
  });

  mainWindow.on("ready-to-show", () => mainWindow?.show());

  // 外链走系统浏览器:window.open / target=_blank。
  // 协议白名单(2026-09-13 审计修复):渲染层展示不可信课程内容,ms-msdt:/search-ms:
  // 等系统协议处理器是本地 RCE 历史入口——非 http(s)/mailto 一律拒绝交 OS 处理。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    else console.warn(`[security] 拒绝外部打开非白名单协议链接: ${url}`);
    return { action: "deny" };
  });

  // 外链同窗口导航拦截:点击 <a href="https://...">(ReactMarkdown 渲染的链接)
  // 默认会让当前窗口导航到该 URL → 整个 app 被网页覆盖,丢失所有 UI。
  // 拦截所有非内部(file:// / dev server)的导航,转给系统浏览器。
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const isInternal =
      url.startsWith("file://") ||
      url.startsWith(DEV_SERVER_URL) ||
      url.startsWith("about:");
    if (!isInternal) {
      event.preventDefault();
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
      else console.warn(`[security] 拒绝外部打开非白名单协议链接: ${url}`);
    }
  });

  // 右键菜单:复制文字 / 复制图片 / 保存图片(像操作网页一样)
  setupContextMenu(mainWindow);

  if (isDev && process.env["NODE_ENV"] === "development") {
    // Electron 44(2026-09-14 实测):dev 启动竞态——应用侧 DB/seed 让 loadURL 晚于
    // 探针数秒,撞上 vite 模块图未就绪/network service 崩溃重启窗口时,首次加载
    // 永不 settle(did-finish-load 不触发,窗口停在 backgroundColor=黑屏)。看门狗:
    // 5s 未完成即重试,至多 6 次;did-fail-load 也立即重试。
    let loadSettled = false;
    let retries = 0;
    mainWindow.webContents.on("did-finish-load", () => { loadSettled = true; });
    mainWindow.webContents.on("did-fail-load", (_e, code, desc, url, isMain) => {
      console.error(`[dev] did-fail-load code=${code} ${desc} main=${isMain} ${url}`);
    });
    const reloadWatchdog = setInterval(() => {
      if (loadSettled || retries >= 6) {
        clearInterval(reloadWatchdog);
        if (!loadSettled) console.error("[dev] 加载看门狗耗尽:页面仍未完成加载");
        return;
      }
      retries++;
      console.error(`[dev] 加载看门狗第 ${retries} 次重试(loadURL 未在 5s 内 settle)`);
      void mainWindow?.webContents.loadURL(DEV_SERVER_URL).catch(() => {});
    }, 5000);
    void mainWindow.loadURL(DEV_SERVER_URL).catch((e) =>
      console.error("[dev] loadURL rejected:", String(e).slice(0, 120)),
    );
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    // 渲染层产物：dist/renderer/index.html
    mainWindow.loadFile(join(PROJECT_ROOT, "dist/renderer/index.html"));
  }
}

// (seedDevProviderFromEnv 逻辑已内联到 app.whenReady 的 isDev 块,避免 esbuild chunk splitting)

// 单实例锁:防止用户开多个主窗口(Windows 双击图标多次 / dev 叠加)。
// 测试模式(--self-test / --ui-test)是独立 headless 实例,绕过锁,不和主窗口互斥。
// dev 模式也绕过:dev 频繁重启,旧实例被 concurrently -k SIGTERM 后可能 zombie 持锁,
// 导致重启时新实例 requestSingleInstanceLock() 拿不到锁立即 quit(表现:重启 dev 打不开、
// electron exit 0 无任何日志)。production 打包后才需要锁(防用户双击多次开多窗口)。
const isTestMode = process.argv.includes("--self-test") || process.argv.includes("--ui-test") || isShotsRun;
// ui-test 需要真麦克风流来验证语音输入链:用 Chromium 假设备(正弦音)换真硬件。
if (process.argv.includes("--ui-test")) {
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
}
// 界面语言首启跟随系统 locale(i18n.ts localeToUiLang)后,测试/截图模式必须钉死
// locale:ui-test 的中文 DOM 断言与 shots 中文遍都默认"首启即中文",在
// en-US 机器上会整体假红。强制 Chromium locale=zh-CN(navigator.language 跟随),
// 走真实首启推导路径而非种 localStorage——推导链每轮 ui-test 都在真渲染层被覆盖。
// shots 英文遍不受影响(localStorage 显式写 en 优先于推导)。
if (process.argv.includes("--ui-test") || isShotsRun) {
  app.commandLine.appendSwitch("lang", "zh-CN");
}
if (!isTestMode && !isDev) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    // 自己是第二个实例,立即退出
    app.quit();
  } else {
    app.on("second-instance", () => {
      // 有人试图开第二个实例 → 把已有窗口提到前台
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

app.whenReady().then(async () => {
  try {
    // 加载 .env(可选,已 gitignore)。读不到静默跳过。
    loadEnv();
    await initDb();
    console.error("[lookatstudy] DB initialized");
    ensureSeedCourse();
    console.error("[lookatstudy] seed course ensured");
    // 给老库(本功能上线前导入的课程)补章节考试节点。幂等,已含 exam 的 section 跳过。
    const { patched } = ensureExamNodesForExistingCourses(getDb());
    if (patched > 0) {
      console.error(`[lookatstudy] 补了 ${patched} 个章节考试节点`);
      markDirty();
    }
    // 幂等 seed 3 个内置教学人设(direct/guide/practice)
    seedBuiltinSouls(getDb());
    console.error("[lookatstudy] builtin souls ensured");
    // 语言偏好: 首次启动按系统语言写默认值 (用户可在 Settings 改)
    const { ensurePrefLang } = await import("./services/lang-pref.js");
    ensurePrefLang(getDb(), app.getLocale());
    console.error(`[lookatstudy] pref_lang ensured (system locale: ${app.getLocale()})`);
    // dev 模式:从 .env seed provider(内联到 whenReady,避免 esbuild chunk splitting 拆函数致 not defined)
    if (isDev) {
      const zai = getZaiConfig();
      if (!zai) {
        console.error("[lookatstudy] dev: .env 无 Z_AI_API_KEY,跳过 provider seed(在 Settings 手动配)");
      } else {
        try {
          const PID = "custom-dev-env";
          const ex = getDb().select().from(customProviders).where(eq(customProviders.id, PID)).get();
          if (!ex) {
            getDb().insert(customProviders).values({ id: PID, label: "ZAI (.env dev)", baseUrl: zai.baseUrl, apiKey: zai.apiKey, defaultModel: zai.model }).run();
          } else {
            getDb().update(customProviders).set({ apiKey: zai.apiKey, baseUrl: zai.baseUrl, defaultModel: zai.model }).where(eq(customProviders.id, PID)).run();
          }
          const active = getDb().select().from(settingsTable).where(eq(settingsTable.key, "active_provider")).get();
          if (!active) {
            getDb().insert(settingsTable).values({ key: "active_provider", value: PID }).run();
          }
          markDirty();
          console.error(`[lookatstudy] dev: .env provider seeded (ZAI ${zai.apiKey.slice(0, 4)}…${zai.apiKey.slice(-4)}, model ${zai.model})`);
        } catch (e) {
          console.error("[lookatstudy] dev provider seed failed:", e);
        }
      }
    }
  } catch (e) {
    console.error("[lookatstudy] FATAL during init:", e);
    app.quit();
    return;
  }

  // 自检模式：npm run self-test，跑完即退，不开窗
  if (process.argv.includes("--self-test")) {
    await runSelfTest();
    app.quit();
    return;
  }

  // UI 验证模式：npm run ui-test，开一个 headless 窗口，加载渲染层，
  // 跑 DOM 断言（真 GUI：真 preload / 真 IPC roundtrip / 真 React 渲染），写结果文件后退出。
  // 这是 §8.2 UI 改造的闭环验证方式（纯 Node 测试无法断言 UI 布局）。
  if (process.argv.includes("--ui-test")) {
    const screenshot = process.argv.includes("--screenshot");
    await runUiTest(screenshot, PROJECT_ROOT);
    // Electron 44:经历 hide/show 解卡的半隐窗后 app.quit() 的优雅退出链可能挂起
    // (33 无此问题;run5 实测写完结果 40 分钟不退)。ui-test 用一次性临时 DB,
    // 无需优雅落盘——直接硬退出,stdio 也随之冲刷。
    app.exit(typeof process.exitCode === "number" ? process.exitCode : 0);
    return;
  }

  // 截图模式:npm run shots → 先中文(--shots)后英文(--shots-en)各跑一遍,
  // 产出 docs/screenshots/(zh,README.zh-CN 用)与 docs/screenshots/en/(en,README 用)。
  if (process.argv.includes("--shots") || process.argv.includes("--shots-en")) {
    const shotsMode = process.argv.includes("--shots-en") ? "en" : "zh";
    // runShots 内部任何未捕获异常都不能悬挂进程(UI 自动化偶发),保证退出
    try {
      await runShots(shotsMode, PROJECT_ROOT);
    } catch (e) {
      console.error("SHOTS_CRASH=" + (e instanceof Error ? e.message : String(e)));
      console.error("SHOTS_RESULT=" + JSON.stringify({ ok: false, saved: [] }));
    }
    app.quit();
    return;
  }

  // 画线往返测试:npm run test:highlight,验证 rangeToOffsets→offsetsToRange→applyPersistentMarks
  // 在各种 DOM 结构(标题/列表/代码块/嵌套 span/空白)下的精度。真 Chromium DOM。
  if (process.argv.includes("--test-highlight")) {
    await runHighlightTest(PROJECT_ROOT);
    app.quit();
    return;
  }

  if (mainWindow) {
    setupIpc(mainWindow);
  } else {
    createWindow();
    if (mainWindow) setupIpc(mainWindow);
  }
  // Phase 0: 注入状态变化 emitter。service 内 emitStateChange → 推 "state:changed" 给 renderer。
  setStateEmitter((kind) => mainWindow?.webContents.send("state:changed", kind));
  // 考试生成进度:exam-generation-store → 推 "exam:status" 给 renderer(实时进度/完成/失败)。
  setExamStatusSender((payload) => mainWindow?.webContents.send("exam:status", payload));
  console.error("[lookatstudy] window created, IPC registered");

  // v0.11 桌宠:设置开着就常驻(主窗 Creature 在 petMode 下隐身,避免双影)
  const petModeRow = getDb().select().from(settingsTable).where(eq(settingsTable.key, "companion_pet_mode")).get();
  if (petModeRow?.value === "1") syncPetWindow(true);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

