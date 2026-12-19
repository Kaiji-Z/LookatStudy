# AGENTS.md — LookatStudy

Guidance for AI coding agents working in this repo. Read this + `README.md` +
`PRODUCT.md` + `CHANGELOG.md` + `VERIFICATION.md` first, then `dev-docs/` for
architecture / build pitfalls / historical design plans.

## Mandatory protocol

Before developing any feature or changing any code, read and follow `VERIFICATION.md`.
Output that violates a red line in VERIFICATION.md §7 is void.

## What this is

Open-source, local-first, AI-driven desktop learning platform. Turns any GitHub
learning repository into a Duolingo-style course (gated skill map, AI tutor with
BKT mastery tracking, SM-2 spaced repetition, XP/streak/crown retention).
Supports 12 document formats (.md/.ipynb/.rst/.Rmd/.org/.adoc/.pdf/.pptx/.html/.txt/.epub/.docx) +
30+ code file types (.py/.js/.ts/.go/.rs/.java/.c/.cpp/.rb/.sh/etc) +
multimodal image import + AI vision + video import (B站直连音轨; YouTube/抖音等经 yt-dlp,字幕优先零转写).
Local voice (v0.12): sherpa-onnx TTS read-aloud + streaming ASR dictation,
models downloaded on demand (ModelScope mirror primary), fully offline inference.
Electron app, local SQLite (sql.js), BYO LLM API key. Light/dark theme.

## Tech stack (locked — do not change)

- **TypeScript** full-stack · **React 19 + Vite 6 + Tailwind v3** (renderer)
- **Electron 44** main process — **CJS output, not ESM** (see gotchas;v0.35 从 33 升级:NAPI 模块 ABI 稳定零重建,剪贴板 API 迁 W3C 异步 ClipboardItem 模型)
- **Vercel AI SDK v5** (`ai` + `@ai-sdk/openai` + `@ai-sdk/openai-compatible` + `@ai-sdk/anthropic` + `@ai-sdk/google`) · **zod v3** for tool schemas
- **sql.js** (SQLite compiled to WASM, pure JS) + **Drizzle ORM** — *not* better-sqlite3
- **pdfjs-dist** (PDF rendering, pure WASM/JS) — for PDF text + image extraction, no canvas dependency
- **@napi-rs/canvas** (预编译 napi, v0.20) — 主进程整页渲染 PDF→PNG(公式密集页 vision 转写取图源);`globalThis.Path2D` 胶水必须在 import pdfjs 前补(`pdf-page-image.ts`);主束/移动束 external,平台无预编译自动回退文本层
- **katex** + **remark-math** + **rehype-katex** (v0.19 数学渲染) — 讲解区/对话流公式渲染(插件序 raw→sanitize→katex);v0.22 起插件集收口 `src/renderer/lib/math-plugins.ts`(`useMarkdownPipeline`:基础管线 gfm/raw/sanitize 同步常驻,含公式内容才动态拉 katex 三件——**主束不得静态引数学插件**,verify-math-render T3 守);**getTextModel 跳过 `.katex-html` 只收 `.katex-mathml` annotation**(画线/朗读匹配对公式课不断裂的红线);朗读口语化在 `shared/math-speech.ts`(只转喂引擎的文本,句事件发原文)
- **sherpa-onnx-node** (native sherpa-onnx) — local TTS (Kokoro fp32) + offline ASR (Whisper turbo/small int8, v0.13 质量优先取代 zipformer 流式).
  CRITICAL: every native→JS Float32Array transfer MUST pass `enableExternalBuffer: false`
  (Electron 21+ bans external array buffers in ALL process forms — M0 spike proved it;
  the flag is read by the native side, centralised in `speech-engine.ts` `synthesize()`).
- **tsx** runs `scripts/verify-*.mjs` deterministic tests · `scripts/live-test/*.mjs` for LLM behavior tests

## Architecture boundaries (critical)

```
Renderer (React) ──IPC──→ Main (Node.js) ──→ SQLite / LLM API / CDN
```

- **Renderer never touches DB, files, or API keys directly.** All cross-process calls go through `window.api.*` (contextBridge isolation in `src/preload/index.ts`).
- **IPC contract is `shared/types.ts` → `ApiExpose` interface.** Editing it = editing the protocol; both ends (preload + main handlers) must sync.
- **Channel naming: `domain:action`** (e.g. `course:list`, `soul:setActive`, `proposal:apply`, `thread:create`, `canvas:save`, `xp:getStatus`, `asset:listByNode`, `asset:getDataUrl`). Handlers in `src/main/ipc/index.ts`, grouped by domain.
- **Native context menu** (`src/main/context-menu.ts`): right-click copy text / copy+save images / editable roles. Registered in `index.ts` via `setupContextMenu(mainWindow)`.
- **LLM calls and API keys stay in main process.** CSP in `src/renderer/index.html` forbids renderer-side LLM endpoints; renderer only sees booleans for key presence (`agent:isReady`;2026-09-13 审计后 `settings:get` 对 `*_api_key` 恒 null——存在性走 `settings:has` 布尔,密钥明文永不回渲染层/serve WS)。
- **AI persistent-state mutations go through Proposal (Propose→Apply).** AI drafts state changes, human applies/rejects — never let AI write learner state directly (see `proposal-service.ts`). **v0.41 撤销(issue #19)**:apply=commit(前后抓受管表 progress/kc_mastery/srs_items/settings(learner_profile+XP 计数)的行级 diff 存 `snapshot_json`),学习者点已应用提议卡的「撤销」→ `proposal:undo`=revert(状态行还原 before,XP 行逆补偿 after-before;agent 永不经此——base-prompt 红线第 3 条)。冲突策略=任意顺序可撤+回执标记被覆盖的新记录;不回滚 streak/固化/human_obs(诚实边界);`lesson:reverted` 事件刷地图(不 emit mastery 防庆祝);verify-proposals T11-T19。
- **Custom providers** (`custom_providers` table) bypass preset key settings — their API key is stored in the table row, resolved by `resolveLlm()` when `active_provider` starts with `custom-`。v0.16 `vision` 列:kind=llm 行由用户显式声明"支持看图"(勾选 → capabilities 含 vision → 直通;不勾选 → 保守 false → 配了覆盖走桥接、没配走 reject);kind=vision 天生支持。
- **Third runtime: serve (mobile/web).** `src/main/serve/server.ts` runs the SAME 141-handler table (`ipc/index.ts` `collectHandlers(deps)`) behind a WebSocket dispatcher — Electron's `ipcMain` and serve share one registry, zero drift. Protocol in `shared/ws-protocol.ts`; channel names ARE the IPC `domain:action` names. Renderer web mode: `src/renderer/lib/api-web.ts` (`installWebApi`) builds `window.api` from `shared/api-channels.ts` when preload is absent (`main.tsx` boot fork + token gate). Token auth (`dataDir/serve-token`, persisted), WS rejects with close 4001. Portable bundle via `scripts/build-mobile.mjs` (esbuild CJS, electron + pdf-inspector + @napi-rs/canvas external, companion wasm/seed beside server.cjs).
- **Streaming is parts-based.** Main emits `chat:part` events with a `ChatStreamPart` discriminated union (text / reasoning / tool-start / tool-result / tool-error). Renderer accumulates them via a **pure** `accumulatePart` (no mutation — React 19 StrictMode double-invokes updaters).
- **Renderer 非首屏组件一律 React.lazy (v0.22 入口包瘦身)**: SettingsView/ExamView/CommandPalette/CourseSearchPanel/artifact 渲染器(artifacts/index)/CanvasStage/SelfRatingCard/VoicePanel 按需拉 chunk(打开时才加载,主束 main-*.js gzip 397→276KB)。新增重组件先问"首屏要不要"——伴学伙伴/i18n/基础 markdown 管线例外(常驻)。

## Three-pane layout (v0.5)

```
┌─────────────┬──────────────────────────┬──────────────────┐
│ MapRail     │ ThreadSwitcher (tabs)     │ NotebookPanel    │
│ (skill map, │ ───────────────────────   │ (康奈尔笔记本:    │
│  nodes =    │ ChatStream (AI parts)     │  讲解 / 笔记)     │
│  session    │ ───────────────────────   │ persisted canvas │
│  groups)    │ ChatComposer + commands   │ + user 画线笔记   │
└─────────────┴──────────────────────────┴──────────────────┘
```

- **Left (MapRail)**: Duolingo-style skill map. 顶部课程名可点(2026-09-12):弹出全部课程列表浮层,点选切课(`map-course-switch`/`map-course-menu`),与导入页列表同源 `onSelectCourse`. A node is a *session group*: clicking it filters the middle pane's threads by `focus_node_id`. Node states: locked / available / in_progress / mastered. Collapsible (`Ctrl+B`).
- **伴学伙伴 v3 (companion, 单生物连续体)**: **全应用唯一一只**(`CompanionCreature` 根层 fixed 覆盖层,App 挂一次,`worldReady`=选中课程),三重世界连续行动(zone 状态机:优先级 输入框聚焦>朗读/记笔记>回左栏老家;回家等 `ZONE_RETURN_MS` 3.5s 防抖,直去中/右栏即时)。**左栏=原生物理世界**:`companion-flight.ts` 独立 Matter 引擎(视口空间,不进岛引擎——岛有顶墙会把生物关进一个 section)+PD 悬浮控制器(重力补偿/加速度钳制/确定性利萨茹巡航)——像钢铁侠悬浮;**自主巡航避让**(`avoidAccel` 感知域推离+速度感知制动,近距避让>巡航弹簧——宁可绕路不穿球,仿真断言最小间距>接触距,球布局不被自主行动搅乱;晕眩期不避让,用户拖球拍他不受影响);与地图球**跨引擎手工碰撞**(`crossImpulse`:重叠→法线/冲量按质量比分摊,球重伴学轻→球拍他=翻滚晕眩 900ms+surprised,他撞球=球荡开经 BallProbe.push 回灌岛引擎;锁定球=不可撼动);MapRail 经事件注册岛+nav+可见性进 `RailWorld`(bus ref,rAF 直读零重渲染)。**中栏=宠物世界**:textarea onFocus→飞来悬在输入卡上空(v5 放大+漂浮,见下),Bongo Cat 逐键拍臂(v5 加强);落栖有一次 WAAPI 压缩回弹(composite add,不碰 rAF 位移)。**动作细化**:poke 花样轮换(`pokeSeq` hop/wave/spin 循环)、窗口聚焦回归=挥手打招呼、口型宽度调制(`MOUTH_WIDTH`:E/I 横宽 O/U 收窄,口型高×宽两维)、星星眼闪烁(cp-star-tw)、睡眠呼吸(cp-sleep-breath)。**右栏=助教世界**:朗读(talking,信号**下沉到 useSpeech 引擎层**按 speakingMessageId 发,旧组件层对比法曾静默失效)→口型同步+栖右上(朗读跟句时被 .cp-reading-mark 实时位置接管,见 v6);划线加笔记(`companionNote`)→writing 姿势钉住 2.2s。**纱帘待机**:无交互 9s 或滚动中 2.5s→veil(半透明+轻模糊),点击/任意活动唤醒回前台;**待机/巡航锚点=`pickPerchBase`**:高度中部带 5×3 候选网格选离所有球最远的空地,每 3s/栏宽变化重选(纱帘后也照常选点,只是不喂物理)。**跨栏 transit**:zone 切换→cp-pose-flying(双臂后掠)+跟随倾角,950ms 姿势窗;目标栏不可见(T3 换栏)自动退回 rail, rail 也不可见则隐匿。五形态/壳+皮肤/设置选择器同 v2(`companion_form`)。**组件→bus 触发一律走 window CustomEvent**(`fire()`广播+install() 监听,与 companion-config-changed 同款——防打包器把 bus 解析成双实例直调丢事件;verify T15 守源级接线)。reduced-motion 物理与跟随全旁路静态贴锚;点击只落涂色区(svg visiblePainted)不挡底下 UI。
  - **v13 标题栏栖息地+流式思考召唤(2026-08-24,用户反馈加笔记后多余停留/笔记tab误召唤)**:①左栏不在场的家=v12 左缘停靠退役→**标题栏栖息**(`titlebarRoam` 纯函数,SIZE.titlebar=44,沿 header.app-header 横向利萨茹缓游 ~40s/来回,y 钉栏中心);与栏内可交互元素(button/[role=button]/a/input/select,150ms 矩形缓存)重叠→`cp-titlebar-dim` 半透明+svg pointer-events 穿透;禁入带钳制豁免 titlebar(家就在带里);左缘停靠只留跟句悬空兜底一处。②**拖拽语义**:松手在标题栏内=栖栏;栏外=手放落点(`manualHomeRef`,onUp 判 railOk false 时记录,`manualHomeWander` 原地 ±22/16 徘徊,pane 按落点 nb/chat),railOk 上升沿清空(有栏可归时家=左栏)。③**流式思考召唤**:desiredZone chatActive 加 `‖streaming`(App 既有 companionSetStreaming 接线),流式中飞输入卡上空 thinking 姿势,结束经防抖回家。④**笔记直回**:nb 定时信号(zoneNbUntil≠0)到期跳过 ZONE_RETURN_MS 防抖立即回家(写作 2.2s 即驻留,不再多呆右上肩 3.5s);talking(非定时)仍走防抖;笔记 tab 点击不再 companionNote(切标签不是记笔记)。verify T13 行为断言+T15 十项守卫;ui-test v9=空态标题栏带内/v10=轮询容忍瞬态/T3=rail 卸载后 zone=titlebar。
  - **v0.28 视觉审查打磨(2026-09-02,实机 serve+Playwright 逐状态截图审查驱动)**:①**朗读避让整句化(压句 bug 根修)**——避让障碍从"已播前缀 Range 行盒"升级为**整条显示句**行盒:v11.4 起 mark 只覆盖已播前缀,长句被强断成多块时只让开前缀=身体压住同一句已高亮未读行(实测 6s 稳定压句 ~2000px² 且 occluding=false——对片段合法对整句违例)。`shared/speech-text.ts` 新增 `displayGroupSpanAround`(块段→句组跨度,句界判定与 splitSentences 同源:终点块含闭合符不外扩/向前扫到文本头即句头/maxSpan 防病态长文),highlightText 双 Range 登记(`readingSentenceRange`,前缀 Range 仍只管高亮),Creature 避让消费 `getReadingSentenceRange() ?? readRange`(T15 守消费点级接线,防 includes 弱标记);writing 落点同理避让画线所在段落逐行行盒(块级 Element.getClientRects 只回巨盒,必须 Range)。②**星尘亮缘**:astro 外轮廓描边 OUT→RIM(#A79BFF,7 处主轮廓/耳舱/天线环/尾焰锥)——旧深紫描边与左栏夜空几乎同色整体隐身;家族"暗描边"语法对暗色身体的反转延伸,内部细节仍 OUT。③**纱帘分档**:`[data-zone="rail"].cp-veil` 0.3→0.55+blur(0.5px)——地图锁定深色,0.3 叠夜空待机点全隐形;内容栏浅底维持原值。④**栏缘净空**:pickPerchBase 评分 `clear` 初始值从 ∞ 改为 `min(cx, w-cx)`——离缘距离与离球距离同台比较,空旷地图不再选中 0.86w 贴分界线列("挤墙角"观感)。⑤**庆祝落点外推**:celebrationPerch x 加 `+0.4×size`(origin=题卡右上角内侧点,旧 +36<身体半宽必骑题干/选项行),身体左缘恒在 origin 右侧。verify:T11b 跨度边界+T14 栏缘+T19 落点外推+T15 消费点守卫;实机量化复验=朗读稳态核心盒与高亮重叠 0px。
  - **v0.36 开屏导师空态剧本**:未选课态中栏=BootGuidePanel(bot 主持冷启动/回访建议),生物挂载即 `companionZoneFocus(true)` 召唤坐镇、卸载放手回家;锚点=chatAnchor 兜底链末位 `data-companion-anchor="boot-guide"`(无输入卡时);答题/选 MBTI 表情爆发 `companionNodePoint`,试玩题答对走 celebrate 总线(既有监听);verify T15 守三项(锚/召唤/表情)。
- **v12 召回制(2026-08-23,用户反馈遮挡阅读)**:游走只锁左栏(`nextRoamPane` 恒 rail,环形跨栏退役);中/右栏=召唤制——输入框聚焦/**听写 listening**/朗读/记笔记等 duty 信号飞来(`desiredZone` 的 chatActive=zoneChatAt‖listening),信号结束(ZONE_RETURN_MS 防抖)回家;**庆祝召唤**:答对(题卡 QuizArtifact/复习自评 ReviewPanel)与解锁(MapRail)随 celebrate 总线带 `origin` 事件坐标,伴学飞到源旁庆祝 ~3s(`celebrationPerch`)再回落;锚点健壮性=球 rect 必须真在视口内才携带(onScreen 守卫,虚拟化屏外球负坐标不带)+落点 `elementFromPoint` 无宿主不召唤(不兜底猜栏);答错/其他高光不召唤,考试中不抢陪考位。左栏不在场时的家见 v13 标题栏栖息(左缘停靠已退役);朗读无跟句锚时讲解面板右上肩停靠(wanderInPanel 只许喂 navRect);**拖拽松手同步 rail 刚体到落点**(onUp 里 Body.setPosition,否则滑回拖拽前旧坐标=观感"回原点");`CRUISE_HOME=0.5` 回家档(ROAM<HOME<OP,有来有往)。verify T19 召回制/巡航档序 + T15 守卫;**ui-test 窗口必须透明 show**(src/main/dev-harness/ui-test.ts runUiTest,2026-11-11 大手术自 index.ts 迁出)——从未 show 的窗口拿不到合成器 begin-frame,rAF 1fps 后全停,伴学动画断言假红(backgroundThrottling:false 救不了合成器)。
  - **v4 细化**:情境反应(App 派发——进考试=cheer 挥手后离场零干扰/复习抽屉开=自豪待命/隔天回来 `getStreak().lastActiveDate<今天`=星星眼转圈;MapRail 派发——导入 `companionImporting` 监工旗(豁免纱帘+地图面板隐去也在栏内值守)+`importDone` 成功欢呼/失败鼓励/取消无反应);**抓取拖拽扔出**(Mascot onPointerDown+window pointermove/up 采样速度,抓=挣扎+物理旁路,快扔=真实初速+throwDizzy 翻滚→回稳后 huffy 鼓脸余怒,慢放=温柔;touch-action none 触屏同款);**宠物音效**(`pet-sfx.ts` WebAudio 合成零资产,戳/开心/被拍/落地/抓住 五枚低音量啾哔,设置 `companion_sfx` 开关);**记忆联动**(Creature 按 courseId 调 `getDashboard().frictionByNode[0]`,把待机空地钉到卡点球旁 8s+nodePoint 托脾指向);**等级徽标**(bus 读 XpStatus.level:≥3 头顶小皇冠/≥7 金色光环,壳层渲染全形态共享);**飞行细节**(cp-thruster 喷焰粒子随飞行姿势点亮/地面阴影随 --cp-alt 高度缩放/天风 `weatherPhysFor` 吹斜+雨中 cp-shiver 抖水);**落绳栖息**(veil 时 `pickRestSpot` 选最近绳粒/球顶,settle 模式定住休息)。
  - **v5 栏内临场感**:体型 chat 76px/notebook 88px(rail 88 不变)。**中栏悬浮**:锚点 `composer-card` 上缘上空(完整可见,拍键手臂全程外露;v6 撤掉过一版半身藏卡 clip 方案——效果粗糙)。**栏内漂浮**:chat/notebook 锚点叠 `zoneDrift` 慢利萨茹漂移(chat ±9/±5px、notebook 更收敛 ±5/±4px——他在附近轻轻游动,不是钉死)。**打字反馈升级**:拍臂 ±26°→±52° + cubic-bezier(0.2,1.5,…) 回弹过冲 + 整机 translateY/scale 压弹同拍(SVG g 的 transform-origin 默认 viewBox 原点,须显式 `transform-box:fill-box` + `50% 62%`,否则从左上角缩放跑偏)。verify T14b 纯函数 + T15 源级守卫。
  - **v7 景深+伪3D+口型+起飞**:SIZE 近大远小 rail 60/chat 84/notebook 108(Mascot svg 尺寸 CSS transition=跨栏变大动画本体);`BevelPlate`(forms/shared,R-06 blk 倒角棱:左上光/右下暗,inverted=凹槽)应用到 ember 头盔/身体/耳舱/屏框+通气缝螺栓细节;起飞=WAAPI 蓄力弹射+cp-takeoff 喷焰增强;航灯 cp-beacons(左红右绿,飞行加速闪);口型=共振峰法(`visemeFromFormants` F1 180-900/F2 900-3200 能量质心→五元音锚点最近邻,use-mouth 双帧确认);**手机修复**:rail 不在场(railOk false)时 eff 回退 chat/notebook 锚点(不消失)。待做:Rhubarb 式离线口型时间轴(每句 AudioBuffer 起播前预分析→播放时钟查表)。
  - **v6 朗读句级跟随(karaoke)**:整课朗读时讲解区高亮正在读的句子 + 伴学跟句指向 + 🔊 悬浮。**播放序**:useSpeech 新增 `playingSentence`(缓冲起播计数 startedRef,非合成到达序——edge 预取深 2,到达序超前 1-2 句);句子表 v11.4 起高亮**直接吃合成侧权威原文**(ttsAudio.sentence 随块下发,渲染层 playedSentencePrefix 拼已播前缀,零复算——旧"从 content 复算句表+组号映射"两侧分叉是错句之源,详见 v9 bullet 末尾 v11.4)。**高亮**:`highlightText.markReadingSentence`(getTextModel 文本搜索三级兜底:精确→空白归一化→前缀,与持久画线同款;wrap 算法抽 `wrapRangeWithElement` 共用)+ `.cp-reading-mark`(accent 16% 底,box-decoration-break clone);句子滚出视野(±48px 容差)才 smooth center 跟随,不逐句乱跳;停止/切节点 clearReadingMark。**跟句指向**:Creature rAF 在 notebook zone 直查 `.cp-reading-mark` 元素(rect 随滚动自动更新,零事件通道),`readingAnchorPos`(纯函数:句右侧优先/超面板换左侧,y 钳制安全带)定锚,pose `point`/`pointr`(armL -92°/armR +92° 抬平指向+微倾;换侧翻转),跟句时叠 drift 关掉、lerp 110ms 平滑换句;**指臂方向约定**:SVG 正角=屏幕顺时针,下垂手臂 +92° 从 6 点扫向 9 点=向左外伸——point=armL +92°、pointr=armR −92°,符号写反手臂横穿身体藏到头后(实测踩过,T15 有方向正则锁)。**chat 消息朗读同款**:MessageRowV2 透传 playingSentence,消息容器(整条 msg,句可跨 text part)做 karaoke 搜索容器;Creature 跟句不限 notebook——mark.closest(notebook-panel/chat-stream) 取 clamp 面板与体型(chat 76/notebook 88),中栏朗读时伴学留在中栏指读。**v6 修乱序/错位**:①音频乱序根因=decodeAudioData **完成序**进队(短句先解完,合成快于收听时全员竞争——最后一句插进第二句后面念过,竞态 v0.13 起就在)→ pendingRef Map 按 sentenceIndex 建池+nextSeq 只按序消费;②句子匹配=matchSentenceTokens 纯函数(空白切 token 顺序匹配,token 间隔=段落边界/行内代码/表格竖线等读显差异;单调游标 WeakMap 防重复回跳;跨度 sanity 防误命中)+resetReadingCursor(readingIdx===0 归零);③chat 匹配 within 限定 part-text(思考块渲染但不读);④lookatstudy-speech-start 跨实例互停。verify T16 纯函数+T15 守卫。**🔊 sticky**:朗读按钮从标题行挪进 `sticky top-0` 悬浮行(讲解视口右上,吸顶行 pointer-events-none 只按钮可点)——滚到哪都能停。
  - **v8 入住感+渲染崩溃根治**:①**渲染失败双层修复**——(a) karaoke 高亮从 span 包裹迁到 **CSS Custom Highlight API**(`markReadingSentence` 返回 Range,`CSS.highlights.set("cp-reading",…)`+`::highlight(cp-reading)` 样式,**零 DOM 改动**;不支持的环境回退旧 span 包裹):旧方案改写 React 管理的 DOM,朗读逐句重渲染时 reconcile 撞外来节点即崩(重试重挂又好、下一句再炸——这就是"朗读时回到渲染失败"的复现链);Creature 跟句改读 module 单例 `getReadingRange()`(Range.getBoundingClientRect 随滚动自动更新)。(b) `course:getNodeContent` **读取口对原文与翻译都过 `sanitizeTranslatedMarkdown`**(此前仅 CDN 拉取路径净化;AI for beginners 类含断行链接的畸形 markdown 原文/翻译直喂 rehype-raw 即崩 ErrorBoundary——"部分课程才有"的根源;净化幂等,重试好转=旧 DOM 恰好重建成功,非真修)。②**右栏徘徊**:`wanderInPanel` 纯函数(利萨茹+倍频微扰)在讲解面板右侧空白带游弋,顶部 96px 标签/按钮安全带与底部 16px 让位,朗读时仍逐句跟读。③**景深调档** SIZE rail 76/chat 96/notebook 120;手机切栏体型由 `dispZone`(rAF 写 ref、变更才 setState)驱动,不再只认 desktop zone。④左栏=高空无落地影(`[data-zone="rail"] .cp-shadow` 隐藏)+钢铁侠推进喷焰(更长更亮+drop-shadow 辉光+cp-thruster-pulse 脉动)。⑤按需求**移除皇冠徽标**(光环保留)。verify T15 v8 标记(Size/无 crown/Highlight API/rail 无影/wanderInPanel 接线)。
  - **v9 口型双路径+常驻+整句高亮**:①**口型=离线时间轴**(渲染层 `viseme-timeline.ts` 纯 JS radix-2 FFT,每句 AudioBuffer 解码后预分析→cue 表,播放时钟 `ctx.currentTime-startedAt` 查表;`speech-analyser.ts` 增活动播放登记所,use-mouth 时间轴优先、实时 Analyser 退兜底)②**剧本口型**(主进程 `viseme-script.ts`:edge 档 `saveSubtitles` 开 WordBoundary 逐词 sidecar + pinyin-pro 声母映射→SpeechVisemeCue 随 ttsAudio 事件下发,`tts-cache` 加 {key}.cues.json 随音频缓存;无 cue 的引擎自动落渲染层 DSP)③词表=shared `SpeechViseme` 九形(closed/A/E/I/O/U/SS 齿擦/L 舌尖/FV 咬唇,main/renderer 同一真源);ember 三辅音嘴型全套手绘,其余形态 `coarseViseme()` 降级最近母音。④**伴学常驻**:App 无条件挂载(worldReady 门控移除),空态/两栏锚点全缺→`freeRoam` 整窗游走绝不隐匿,朗读中切课不消失。⑤**karaoke 整句对齐**:`matchSentenceAligned`(canonicalSpeechIndex 规范化:全角→半角/小写/滤标点空白+规范位→原文下标映射;整句 indexOf 优先→token 间隔兜底;句界扩展=句首吃开引号/句末吃标点闭引号)替换旧 token 匹配,修"高亮落在句中"。verify T16 重写+T17 时间轴+T18 剧本口型,T15 v9 标记含 startedAtCtxTime 实接线串(弱标记曾放过改名破坏)。**v10 连续性重设计**:zone 机第四态 `roam`(闲时跨栏游走,时间桶 `nextRoamPane` 调度 ~30% 相邻栏;栖 rail 仍物理世界,他栏面板游弋);**双槽信号** `zoneChatAt`/`zoneNbAt`(最新激活者胜,边朗读边输入跟最新动作;单对象信号会被 talking 结束连带清掉仍生效的 focus——实测踩过);**限速滑翔 `glideTo`**(指数趋近+远距封顶巡航,治闪现;CRUISE_OP/READ/ROAM 三档);朗读锚点 v11.5 重做 `readingAnchorFlex`(用户拍板:生物不压**正在高亮的句**,压未高亮文字可接受):障碍物=高亮句**全部行盒**(sent 第 5 参,Creature 从 readRange.getClientRects 全收集——多行句只让开末行会被上半身压住前面满宽行);候选序 整句右侧→左侧→**正下方**(多行满宽句主位)→**正上方**(句贴面板底)→全撞句时最小遮挡+`occluding=true`(渲染层 cp-occluding 半透明);返回 `{x,y,dir,occluding}`,dir 四向驱动姿势(point/pointr/**pointu** 抬臂 172° 指上/**pointd** 外展 -38° 下指,CompanionPose 扩两值);记笔记落点通道 `setLastNoteMark`(画线 mark→飞线旁+本笔道具 cp-writing/cp-pen;v11.1 文本自愈:mark 节点被 React 重渲染换掉后按画线文本重找回,治"加笔记后 bot 消失");打字=臂内收敲身体+胸屏显字 `lastKey`/`cp-screen-key`;肩甲 v11.3 已按用户反馈移除(`Shoulders` 组件删除,五形态+霜绒冰棱全拆);`data-zone` 混合(op 态=bus zone[headless 安全],roam 态=dispZone——rAF 驱动值在隐藏窗口会冻死,ui-test 实测踩过)。⑥**v9.1 三修**:rAF effect deps 补 `enabledLoaded`(否则设置异步加载后 deps 不变,循环永不启动=左上角卡死,ui-test 位置探针锁定该回归类);`speech-text` HARD/SOFT 全角标点 typo 根修(！？；，：从未进集合——v0.x 潜伏,中文 ！？ 不切句+全角逗号非软标点→超长硬断,即"高亮句中断开"主因);**TTS 块≠显示句**——`endsWithSentenceEnd`/`groupSentenceChunks`(shared)把强制断句块在渲染层并成显示句组,NotebookPanel/ChatStream 高亮整组、组切换才重标;ui-test 窗口 `backgroundThrottling:false`(隐藏窗口暂停 rAF,位置探针曾读到假冻结)。**v11 形态平等化+桌宠**:frost/moss/astro/ink 补齐 SS/L/FV 真辅音嘴型+主题 BevelPlate(`coarseViseme` 删除);`pickRoamIntent` 目的性游走(复习徽章/下节课球/卡点回访,~1/3 桶,`INTENT_HOLD_MS` 3s);`correctStreak` 3 连对 flame+`coreLit` 金环;`noteTick` 金勾(笔记 tab `companionNote` + 卡点毕业经 `companion-state-changed`→getDashboard 检测);**桌宠模式**=`companion_pet_mode` 设置→`pet-window.ts` 透明置顶穿透窗(`setIgnoreMouseEvents` forward 热区切换,`companionPet:setClickThrough` 通道,`pet.html`/`PetCompanion.tsx` 双页 vite input,bus `petMode` 主窗隐身);听写胸屏 `cp-screen-wave`;栏矩形 150ms 节流。verify T20(意图/情绪/记忆纯函数)+T21(桌宠接线守卫)。**v11.1 四修**:karaoke 句匹配 getTextModel 加 `includeMarks` 选项(markReadingSentence 用——画线 mark 的文字必须计入句文本,否则含画线的句子匹配失败→加完笔记高亮熄火;持久画线偏移侧仍跳过 mark 保持对称);拖选「提问/加笔记」按钮 250ms 尾随防抖→80ms 节流(按住拖选途中即现);rail 滑翔 glideTo 包住物理刚体坐标(旧:DOM 先写一拍,物理下一帧拉回=跨栏回栏瞬移)。**v11.2 表意分隔**:`speech-text` 换行/emoji 都是句界(整行成句、句尾 `\n` 作显示终点标记;emoji 序列含 ZWJ 连写/VS16/肤色修饰整体成句;CRLF 归一 LF),显示组另加 `DISPLAY_GROUP_MAX`=160 上限——治"无标点段落被并组吞成整段、高亮铺满到结尾";verify T9+T10(单一入口守卫)。**v11.2.1 emoji 句匹配回退**:matchSentenceAligned 对规范化为空的句子(emoji 独立句/ZWJ/VS16 序列/省略号句——表意句界的产物)回退**原文逐字查找**(canonical 只留文字字符,emoji 句 canon="" 旧逻辑必 null → 高亮冻结在上一句=用户实测"高亮慢一句"的根因;插桩定谳法:页面劫持 AudioBufferSourceNode.prototype.start 记音频起播时刻 + CSS.highlights.set 记高亮切换时刻,两张时刻表对齐看,修复后每句 ~80ms 内切换);verify T16 ⑥(UTF-16 代理对偏移直测)。**v11.4 权威原文直挂**:ttsAudio 事件携带 `sentence`(该块朗读原文,合成侧唯一真源),useSpeech 登记 `streamTexts`(ref 供 pump/state 供 karaoke)+`playingSentence.text`;NotebookPanel/ChatStream karaoke 一律 `playedSentencePrefix(streamTexts, idx)`(shared 纯函数:向前收拢到最近句终点块,拼**已播**前缀——强断句块并回同句且只亮到进度,高亮随音频逐块生长)——**渲染层零复算句表**(旧"从 content 复算+组号映射"两侧分叉之源,净化差异/翻译切换/参数漂移都会错句;用户两轮实测不同步后的根治);verify-speech-split T10(渲染层禁 speechSentencesOf/内联切分,T10 变为架构守卫)+T11(前缀纯函数)。**v0.17.2 精细化**:表情全收进头部屏幕(五形态 `cp-scr-face` 屏幕剪裁包 Face+FaceExtras,思考眉入屏 y55/口腔上收 y≤86,毕业金冠=头顶实体在剪裁外)、嘴型机器人化(舌=发光音素条 p.pupil/齿=分段刻度/咬唇=快门压光,五形态同契约)、喷焰粒子推出身形半径外做定向尾焰(旧版距旋转原点仅 ~15-23px 被身体盖死从未可见)+焰长随 --cp-speed 伸缩、**点球互动**(`companionBallTap` 物理球/键盘球/搜索三路发射→ref 级 BallTap 注册表 rAF 直读;rail 在场飞球右肩+轻顶非锁定球,T3 无 rail 在当前栏朝左注目礼;表情爆发复用 nodePoint);verify T24 守全链。**键盘反馈包**:`sideFromCode` 真实键位(QWERTY 左右半区→左右臂,未知键交替)/胸屏信号面板(`scopeBars` 确定性脉冲条+字符读数,Enter→/退格⌫闪发 keyFlash)/击键 squash(wrap class 重触发)/爆发专注(KEY_BURST_MS 3s 内 6 键→thinking,每键续期)/**暂停相位** `pausePhaseOf`(1.2~6s listening·6~15s thinking,存 `state.pausePhase` 让 tick 提前返回能感知相位转移;lastPress=0=从未打字哨兵)/backStreak≥3→encourage 汗滴/compositionend 汉字上屏;verify T25。**v0.17.1 质感五件**:①mascot SVG `overflow: visible`(旋转/抬臂越界不裁剪);②中/右栏投影=CSS `drop-shadow` 整身投影跟随剪影(右下偏移对左上光源,纯合成器零逐帧;`GroundShadow` 椭圆地影组件+`--cp-alt` 高度感链路全删,左栏天空无影);③喷焰速度驱动(Creature rAF prevPosRef 算帧速→`--cp-speed`(0..1)/`--cp-thrust-deg`(焰朝向=运动反方向) CSS 变量,静止即熄,不再只绑 flying 姿势);④五形态 `<Arms>` 移到 cp-head 之后(抬臂不被头盔遮);⑤手机工具栏图标化(coarse 隐藏 `.tb-label`/`.tb-chevron`,ModelPicker 补 `.coarse-only` Boxes 图标,`.composer-toolbar` nowrap 单行——修 40px 命中把文字钮撑爆换行的回归);T15 有五件标记(含 lastIndexOf("<Arms")>indexOf("cp-head") 逐形态图层序断言)。
  - **竖线眼**(用户拍板,EVE 式冷萌):五形态全表情统一竖圆棒词汇——`forms/shared.tsx` Face 眼区重写为 `bar()` 圆头竖棒助手(旧圆角矩形瞳孔眼/横线睡眼退役),情绪=棒的长短/粗细/浓度(常态 13 双棒、惊 18 拉长收细 4.5、思考左短 9 右长 13 不对称、听 12.5、睡两粒 4 短淡点 op .55);竖线的两种变形按用户点名:笑(happy/cheer/proud)=竖棒弯成上拱弧 `^_^`、鼓脸 huffy=竖棒旋横 `-_-(h12)`;星星眼=竖棒本体+棒旁小星芒。**视线跟随=整眼平移**:棒渲染进 `cp-pupils` 组(星/横线/默认三分支),壳的 pointermove→lerp 机制零改动继承,幅度 3/2px→**5/3px**(竖棒比旧瞳孔大,小位移看不出);眨眼=外层 cp-eyes `scaleY(0.14)` 压扁竖棒成短点(实测组合无冲突;口型/打字链不碰眼睛)。verify T15 守 bar() 助手+^_^/-_- 变形串+pupils 三分支计数+5/3 幅度串。
- **CompanionPack 自定义纸偶(v0.31,第 6 形态 custom)**: 用户导入立绘 PNG → `cutFromImage` 切分成分件包 → 作为伴学第 6 形态渲染,**行为系统零改动**(Mascot/Creature/bus/flight 全零 diff,G1 守卫名单;姿势/拍臂/口型/朗读跟句等行为天生共享)。切分降级链=多模态识图折线(headBoundary/臂缝)→几何臂带(3-run 行包络)→L1 整图;部件加白描边(原始 alpha 盒模糊 r2→阈值 108→分离膨胀,治 AA 逐列抖动被膨胀放大的轮廓台阶,T26 锁)。布局=parts 并集 figureBox 原样 contain + **底部锚定**(任何纵横比素材脚都踩载具顶面,G2f;不得混回画布宽高)。臂 **rest 角补偿**(§17.12):姿势固定角隐含"臂竖直 90°",用户 PNG 臂任意 A-pose 必指偏——`armRestAngleDeg` 从臂部件像素量"肩原点→手尖"方向,姿势 CSS 按 `rotate(calc(目标角 − var(--cp-rest)))` 求差;选择器必须复合写法 `.cp-form-custom.cp-pose-point`(后代组合器永不命中——两类都挂 svg 根,实测踩过,G2h 全局禁)。悬浮载具=程序化 SVG 机械平台(顶/壁/底三层有厚度+前沿仪表舱接纳壳层胸屏内容+三喷口 idle 微焰/飞行加力),**五款形态主题**(`renderer/lib/companion/veh-themes.ts`:小焰熔岩橙/霜绒冰蓝/苔芽绿/星尘紫夜+星点/墨墨漆黑+朱砂;颜色全内联 TSX,CSS 只持动画——类规则 fill 会压过 SVG 表现属性)存 `manifest.vehicle` 持久化;向导 step3 选型+形象栏卡片色点即改(`companionPack:setVehicle`,激活包即时换装)。**多 bot**:包存 `userData/companion-packs/custom-<hash8>/`(内容哈希多实例,重导同图零 LLM 幂等),设置页包卡(色点换载具/×删,ConfirmCard 确认)+「+」进三步制作向导(①原图指引不上传 ②一键复制管线友好 chibi prompt(特征锁定+二头身规则+A-pose 比例+绿幕条款,双语在 i18n `companion.wizard.prompt`)+豆包/即梦/ChatGPT 直达 ③导入→切分预览→命名保存即用)。协议 `companionPack:cutFromImage/applyPack/getActive/list/activate/delete/setVehicle`;识图 locate 走 `buildImportModel`(与导入同源纪律,G2m 守——裸模型无 thinking 字段,glm 系端点默认开思考:桌面 184s/手机 2s 空回复,2026-09-12 真机定谳);verify-companion-pack(G1-G5)+verify-companion-cut(T1-T26)双套守。PNG 像素进出**双后端**(`services/pure/png-codec.ts`:napi 优先、pngjs 纯 JS 兜底——Android 无预编译,Termux 手机本机可跑完整向导;缩略图统一 resizeBox 面积平均,全平台逐像素一致;LOOKATSTUDY_PNG_BACKEND=pure 强制纯 JS);verify-companion-png T4 同 fixture 双后端全链对拍。
- **Middle (chat)**: `ThreadSwitcher` (Chrome-style horizontal tabs, one thread per tab) + `ChatStream` (parts rendering) + `ChatComposer` (input + 教学人设 soul 药丸 + starter prompts + 附件📎/粘贴/拖拽 + 底部工具栏:思考强度 · 上下文用量表 · 模型切换). `Ctrl+K` opens the command palette; `Ctrl+Tab` cycles threads.
- **Right (NotebookPanel)**: 康奈尔笔记法三区(讲解/笔记)+ **黑板 tab**(v0.12:对话最新重产物 concept_map/diagram/compare_table/code_walkthrough 的大画布,流式中出现新重产物自动切到该 tab,App `canvasArtifact`+`forceTab` 联动;画布=CanvasStage 纯 transform pan/zoom,contain 适屏自适应容器,缩放锚定手势中点,双击适屏↔100%,四产物 canvas 裸内容变体经 ArtifactRenderer variant 透传,放大弹窗同引擎)。讲解 tab 显示节点 markdown + 支持选区画线(`✏️ 加笔记`)+ 🔊 整课朗读按钮(v0.13,切节点自动停;v6 改 sticky 悬浮讲解视口右上角不随正文滚动,朗读时讲解区句级高亮 + 伴学跟句指向)。笔记 tab 三区:🗺️理解区(AI 产物:概念图/对比表/流程图/代码讲解)、✏️笔记区(用户画线 user_note,带溯源跳转)、📝练习区(quiz + last_result 答题记录)。画线用 `highlightText.ts` 的文本搜索方案(不依赖 DOM offset 稳定性)。
- **Responsive tiers (v0.11, `lib/paneTiers.ts` + `useWindowTier`)**: T1 ≥1240 三栏共存;T2 920~1239 双栏(中栏+一侧,侧栏互斥——显示左则隐右,默认右侧);T3 <920 单栏(默认对话,对话流卡片模式:每 AI 回合一卡+scroll-snap 邻近吸附「一幕一屏」)+ 单行窄标题栏(51px:左 XP 紧凑数字 / 中居中分段切换器 课程/导师/黑板 / 右设置;三栏名即教室隐喻 i18n `pane.*`)+ 内容区水平滑屏切换(纯函数 swipeTarget,横向>60px 主导;data-noswipe 区域豁免)+ 左栏选球自动切到对话栏。拉宽自动弹回(进 T1 三栏全恢复,T3→T2 承接当前侧);窄化自动收。中栏宽 clamp(480,36vw,800);笔记本内容居中封顶 960;T3 地图全宽(物理岛按新墙宽自动重建);窗口 minWidth 560。
- **栏宽拖拽 (issue #14, `lib/pane-resize.ts` + `PaneResizeHandle`)**: T1/T2 在场栏间边界可拖调宽——左栏 `pane_width_left` [240,480]、中栏 `pane_width_mid` [480,1100](settings 持久化,空=未定制=响应式默认),右栏恒 flex-1 吃剩余。钳制**视口感知**(`clampRail/MidCandidate`:三栏皆 shrink-0/flex-1,宽度和超视口=右栏被顶出屏幕,flex 兜不住;`solvePaneWidths` 渲染期把旧定制宽压回当前视口预算,中栏硬底 320);拖拽中宽度 imperative 直写目标元素(**不逐帧 setState**——左栏物理地图整树/中栏消息流重渲染不可接受,左栏岛 ResizeObserver→重建按 100ms 节流跟随),松手才提交 React 状态+持久化;中栏 width transition 拖拽中置 none;双击手柄重置。手柄命中区触屏 44px/细指针 12px(index.css),`useViewportWidth` 仅定制宽度存在时订阅 innerWidth(档内 resize 不全 app 重渲染,与 useWindowTier 同哲学)。verify-pane-resize 纯函数+源级守卫;ui-test 合成 PointerEvent 异步分段派发(pointerdown 后必须等 React commit,window 监听才挂上)。
- **Async sessions (v0.23)**: streaming follows the **thread**, not the view. `chat:part/done/error` carry `threadId` (+`focusNodeId` on part); `useChatStream` routes events into per-thread buckets (`stream-buckets.ts` pure functions, LRU 8, streaming buckets never evicted, same-thread sends blocked while streaming, cross-thread free). Switching nodes/threads mid-stream is allowed — the old thread keeps accumulating in the background; indicators: spinner on thread tab + map node badge. The former global focus lock (block switching while streaming) was removed 2026-08-23 because the real guard was the threadId-less protocol that mixed streams across views; buckets make the lock unnecessary.
- **HMR rule**: renderer-only changes (CSS/TSX) auto-hot-reload via Vite — no restart needed. Main process or preload changes require `taskkill electron + npm run dev:electron`.

## Common commands

```bash
npm run dev:electron      # dev: vite dev server + electron window
npm run dev               # vite only (renderer debugging, HMR)
npm run build             # production build
npm run start             # build + launch electron
npm run dist              # build + electron-builder (produces .exe/.dmg/.AppImage)
npm run serve             # dev serve: esbuild server bundle only + serve dist/renderer (web 模式调试;默认 --data .serve-data 一次性目录,传任何参数都不丢该默认——旧版带 --port 就静默落回 ~/.lookatstudy 持久目录)
npm run build:mobile      # 便携包 dist/mobile/: server.cjs 单文件 + web 前端 + install-termux.sh(Termux 手机端)
npx tsx scripts/live-test/live-test-epub-corpus.mjs # EPUB 拆分健壮性语料核查(8 本结构各异 Gutenberg 真书;下载缓存 scripts/fixtures/epub-corpus/,gitignored;断言标题-内容对齐/license 零残留/章数带宽)
npx tsx scripts/live-test/live-test-pdf-corpus.mjs     # PDF 提取样料核查(6 真样本+合成扫描件;部首区零残留/正文量/扫描诚实空;缓存 fixtures/pdf-corpus/)
npx tsx scripts/live-test/live-test-web-corpus.mjs     # 网页正文抽样核查(5 站点;尾部站点模板零残留;知乎 403 诚实报错断言)
npx tsx scripts/live-test/live-test-subtitle-corpus.mjs # 字幕成文核查(freeCodeCamp 真人翻 srt;滚动窗去重/CJK 接行零污染)
npx tsx scripts/live-test/live-test-pptx-corpus.mjs    # PPTX 解析核查(PyPI python-pptx 真 PowerPoint fixtures 12 件含病理;表格找回/备注/图片/诚实空)
node scripts/build-termux-voice.mjs  # Termux 语音引擎包(NDK 交叉编译,~12MB;CI termux-voice.yml 同源)

npm run verify:core       # 134 pure-Node/tsx logic test suites (feat/ui-polish +verify-ui-polish:可访问性红线/令牌一致性/滚动降级源级守卫;v0.40.1 +verify-voice-append:续录拼接 CJK 纯函数,issue #20;v0.39 +verify-review-session:复习会话轮次状态/收束写入/引擎接线/同源纪律;i18n kickoff 标记纪律;+verify-ui-lang-boot:界面语言首启跟随系统 locale 纯函数/子进程真实模块初始化/显式选择优先/源级接线守卫——AppImage 目录收录前提,PR #9039) (incl. verify-serve: real bundle child process;verify-build-manifest 无 dist 时 SKIP,CI 在 vite build 后另跑;六个安全加固套件 ipc-input-guards/xss-hardening/db-migration/secret-handling/engine-hardening/p23-hardening 守 2026-09-13 审计修复面)


npm run self-test         # electron main DB-layer self-check → .self-test-result.json (headless)
npm run ui-test           # real-GUI verification (headless Electron, 80+ DOM assertions(按分支浮动);incl. proposal undo IPC roundtrip(applied→undo→state restored+double-undo rejected,v0.41);incl. shimeji 第七形态四断言(importZip→角色清单→confirmImport→list→activate→getFrame 协议全流程/设置页第七形态选择项+区块+导入卡/形态切 shimeji→cp-form-shimeji+帧渲染器挂载/删包回落)+incl. companion-pack M2 全链(cut→apply→渲染→行为复跑→持久化→按 id 删回落)+incl. companion v3 single creature (rail home zone after course pick + composer focus flies to chat zone w/ win.focus() for real focus events + read-aloud talking → notebook zone + T3 pane-switch persistence + form live-switch) + a11y + reactive i18n + cold-start gating + empty-start course gating (no auto-select, manual pick, delete→empty-state) + boot guide (引导屏出现/三问向导走完入库+boot_done/不重播/resume_last 一键恢复/右栏回顾两态) + course search (tree nav + title filter + jump) + incl. ui-polish 批次 1(真键盘事件走 webContents.sendInputEvent——回车须补一个 char 事件才有 keypress:Tab 停靠会话标签/方向键换标签并激活/回车选中;焦点环不改圆角探针;工具错误=摘要+折叠原文;对话流 role=log;CDP `Emulation.setEmulatedMedia` 模拟 prefers-reduced-motion→跳转消息滚动瞬时、对照趟动画;**kokoro 就绪时**另跑真朗读跟句:讲解视口临时压到 150px 逼出跟句滚动,按原生 scroll 事件分段——reduce 下每次跟句只有 1 次事件(瞬时跳变),同趟原生平滑滚动标定 ≥8 次/段证明探针看得见动画,不模拟的对照趟逐帧连发;高亮文本读 `CSS.highlights.get("cp-reading")` 首个 Range 的原文,朗读态按钮 testid 是 node-content-speak-active) + start-learning action-label bubble (no prompt leak) + seed bilingual 🌐 switcher + post-reveal choices + competence badges + due/interleave/dashboard + start-here cue + exam answering integrity (option display order matches grading, click correct text → 3/3, long prompt stays in viewport) + voice tiers (mic click→voice mode→hold→release→review/error panel→continue-say append(issue #20,追加不截断+错误重试保文本;假设备正弦音转不出成功文本,续录环节 best-effort,接线由 verify-voice-append T8 源级守卫锁)→back to keyboard, 设置页语音按钮组(朗读 Edge/本地/系统/自定义,听写 本地/自定义)+ whisper 模型下拉 + 讲解 🔊;**语音 ready 双分支要模型对 ui-test 可见**:deps.dataDir 被 2026-09-12 隔离进 %TEMP%\lookatstudy-uitest-files,speech:getModelStatus 读它——开发机做一次 junction 即激活:`cmd /c mklink /J %TEMP%\lookatstudy-uitest-files\speech-models %APPDATA%\lookatstudy\speech-models`,激活后 ASR 真跑 Whisper、朗读走 kokoro 本地环(不激活则恒走 model-missing/网络依赖分支);摘除只许 `rmdir` 或 PowerShell `(Get-Item <路径>).Delete()`——**绝不能 `rm -rf`**,会顺着 junction 删进真模型目录)) + incl. ui-polish 批次 2(设置页字号三档:大 18px / 小 16px 且标题栏 A- 禁用 / 恢复成进来时的档;**CDP `Emulation.setTouchEmulationEnabled` 仿真粗指针**(`setEmulatedMedia` 的 features 覆盖不了 pointer,实测)→ 清单内目标命中盒逐个实测 ≥44×44、图标字形不变、伪元素外扩目标盒子不变、标签条宽度不变、细指针下点得到的「+」粗指针下不被挤出、齿轮与代码复制钮 opacity=1,关掉仿真逐像素复原;**CDP `Emulation.setSafeAreaInsetsOverride` 喂刘海屏 inset** → 标题栏整体垫高 47(内容行高度不变)、中栏底衬 34、输入卡上移 34,清零后逐像素复原) + shiki 代码高亮(讲解区代码围栏 .shiki 节点 + 双主题 CSS 翻转 computed color 变化))
npm run lint              # oxlint
npm run shots             # capture README screenshots (7 scenes × zh+en) → docs/screenshots/ + docs/screenshots/en/ (headless window, temp DB, real .env LLM; GPU stays ON for capturePage; exam scene waits out minutes-long KC-backfill generation via Node-side polling — js() has a 30s cap)
npx tsc --noEmit                       # typecheck renderer
npx tsc -p tsconfig.electron.json --noEmit  # typecheck main/preload
npx tsx scripts/live-test/live-test-teaching.mjs    # LLM teaching behavior test (needs API key)
npx tsx scripts/live-test/live-test-review-session.mjs # LLM 复习会话行为测试(五轮真实会话:开场先忆后问且对准上轮薄弱点/测验真调 generate_quiz/收束真调 end_review_session 且 quality 合法/全程不调 mark_mastered)
npx tsx scripts/live-test/live-test-mastered-proposal.mjs # LLM 收尾提议行为测试(默认思考档必须真调 mark_mastered 工具、正文不得手写「[工具调用已执行]」假标记;2026-08-31 手写标记事故的行为验收)
npx tsx scripts/live-test/live-test-lang-parity.mjs  # LLM 双语行为等价测试(zh 中文本体/en 英文本体同一收尾场景:真 tool call+零手写标记+输出语言跟随;en 组 rationale 也应英文)
npx tsx scripts/live-test/live-test-exercise.mjs    # LLM exercise quality test
npx tsx scripts/live-test/live-test-summary.mjs     # LLM summary + Ollama test
npx tsx scripts/live-test/live-test-hook-opener.mjs # LLM "开始学习" hook 起手式形状测试(动机层:钩子+二选一猜测+不计分)
npx tsx scripts/live-test/live-test-import-pipeline.mjs  # full import → structure pipeline
npx tsx scripts/live-test/live-test-video-import.mjs     # 真实 B站拉流+fMP4→ADTS+全管线(转写桩)
npx tsx scripts/live-test/live-test-import-sources.mjs   # 非仓库来源真实链路核查(arXiv/网页/EPUB/docx/Whisper/yt-dlp,条件项自动 SKIP)+ 全程落库两档:无 key 降级档(arXiv/EPUB/docx 文件夹→规则结构化→落库,断言最终课程形状)与有 key LLM 档(.env 端点建 custom provider 跑真实 Step2/4)
```

Standard verification triad after code changes:
```bash
npm run verify:core && npx vite build && npm run self-test
```

## Release process

1. Fold `[Unreleased]` in `CHANGELOG.md` into a versioned section and bump `version` in `package.json` (one commit, `chore(release): vX.Y.Z`).
2. Push tag `vX.Y.Z` — `package.yml` (3-OS matrix) and `android-build.yml` both auto-trigger on `v*`. **Neither creates the Release**: their attach steps (`gh release upload`) fail with `release not found` until the Release object exists. So right after pushing the tag, run `gh release create vX.Y.Z --title "vX.Y.Z" --notes-file <file>` (notes drafted per human-writing + check_prose, English first). If the attach jobs already failed, `gh run rerun <id> --failed` after creating the release — builds are cached, only attach re-runs.
3. To backfill or rebuild installers on an **existing** release, dispatch `gh workflow run package.yml --ref main -f release_tag=vX.Y.Z` — the attach happens from CI. Don't download/upload big artifacts locally; the network path to GitHub is unreliable.
4. Release notes are bilingual (English first, then 简体中文), edited via `gh release edit vX.Y.Z --notes-file <file>`.
5. `ci.yml` runs oxlint + both typechecks + 134 verify suites + vite build + mobile bundle on every PR and push to main — never merge a red PR. `android-build.yml` (tag `v*` or dispatch with `release_tag`) builds `LookatStudy-launcher.apk` + `lookatstudy-mobile.zip` and attaches them to the Release.

Config already wired into the workflows (don't undo these): `electron-builder --publish never` (it auto-publishes inside GH Actions and dies hunting GH_TOKEN), `permissions: contents: write` (default GITHUB_TOKEN is read-only → 403 on release upload), mac `identity: null` (unsigned — first open needs right-click → Open), `author.email` in package.json (deb metadata requires it). Runners are Node 22; tsx breaks on Node 20, so the engines floor is 22.

Asset coverage matrix (v0.42+, craft-launcher-style within Electron's reach — package.yml header comment is the truth): win x64/arm64 × nsis+zip, mac x64/arm64 dmg, linux x64 + arm64 (all four formats each; arm64 cross-built on x64 runner — electron-builder's fpm ships x86-only prebuilts, native arm runners can't run it), `lookatstudy-web-vX.Y.Z.zip` self-host bundle (build-mobile output), merged `SHA256SUMS.txt` (checksums job waits for android/termux sibling assets, then hard-reconciles downloaded-file count against release asset count — the name wait alone is order-fragile: it only works because each sibling's `gh release upload` happens to upload the waited asset after its other non-sidecar assets; reordering those args would silently drop entries from the sums). Known traps: **windows nsis & linux AppImage default names carry no arch** — cross-arch matrix entries MUST pass `--config.artifactName` or `gh release upload` (spaces→dots) clobbers them; cross builds force-install target-arch native prebuilds from the parent's optionalDependencies (win-arm64 has no sherpa/pdf-inspector prebuilds, mac-x64 no pdf-inspector — both degrade gracefully by design); **linux build legs are pinned to `ubuntu-24.04`, not `ubuntu-latest`** — the latest image rolled 2026-10-21 to one carrying rpm 4.20, whose rpmbuild sandbox change kills fpm's rpm target instantly (fpm#938; exit 1 with stderr swallowed); 24.04's rpm 4.18 is the environment that shipped green; a corrupt multi-part electron download can poison `%LOCALAPPDATA%/electron/Cache` (symptom: unpacked dir missing electron.exe → rename ENOENT — purge cache and retry). freebsd/riscv64 are unreachable (no official Electron builds).

## Path aliases

- `@shared/*` → `shared/*` (IPC types shared between main + renderer)
- `@renderer/*` → `src/renderer/*`

## Schema rules (single source of truth)

1. Edit **only** `src/main/db/schema.sql` (the truth).
2. Sync `src/main/db/schema.ts` (drizzle definitions, derived from sql).
3. `runMigrations()` in `src/main/db/index.ts` auto-reads schema.sql via `?raw` import — for new tables/columns use `CREATE TABLE IF NOT EXISTS` and the idempotent `addColumnIfMissing` helper.
4. Run `npm run verify:core` to confirm consistency.
5. When you add a table, **bump this list** below (don't make agents recount).

20 tables: `courses`, `content_nodes`, `exercises`, `progress`, `srs_items`,
`streaks`, `chat_sessions`, `settings`, `souls`, `proposals`, `friction_log`,
`memory`, `custom_providers`, `canvas_items`, `threads`, `chat_messages`,
`node_assets`, `content_node_translations`, `knowledge_component_mastery`,
`exam_attempts`.

## Key services

| Service | File | What it does |
|---------|------|-------------|
| Agent engine | `services/agent/agent-engine.ts` | `handleAgentChatThread` — thread-based context assembly, 6 display tools (`show_concept_map` / `generate_quiz` / `compare_table` / `draw_diagram` / `show_code_walkthrough` / `pose_guess`), `chat:part` emission, mastery-based teaching strategy; 注入近期 friction 卡点(`pure/friction-context.ts` buildFrictionContext)让 AI 看见学习者挣扎点;**AI 输出语言 = 界面语言**(i18n,非课程 🌐):渲染层穿 locale → `resolveOutputLang`(`@shared/locales`,纯函数)→ `agent/base-prompt.ts` 组装提示词(zh 中文本体逐字节回归锁;非 zh **英文本体**——2026-08-31 i18n 落地,与中文版三级分层逐段同构,非旧版"中文约束+一句英文指令";「[工具调用已执行]」标记字样保留中文原样,系统注入格式不翻译);语言学习双轴(v0.33,课程 `language_target` 非空=导入时 LLM 判为语言课):目标语言 carve-out + 【语言教学姿态】块注入基座——教学语言=界面语言,题目语言素材=课程目标语言原文(issue #15 学英语被翻中文出题的根);exercise/exam 出题同一链(`questionLanguageLine` 双轴);**v0.39 复习会话**(threads.kind=review):`assembleContextBlocks` 注入【复习导师姿态】(`base-prompt.ts` `buildReviewTutorBlock` 双语,先忆后问/错了才讲/收束标尺)+ 注册 `end_review_session` 收束工具(quality 1~5 喂 SM-2+XP+streak,**不写 BKT**;双重防重复=回合硬闸+`shared/review-session.ts` 按 `[[review-kickoff]]` 标记的轮次判定;context-usage 同源吃 reviewMode) |
| Soul (教学人设) | `services/souls/soul-service.ts` + `prompt-builder.ts` | 教学人设/persona CRUD + 激活;`buildSystemPrompt(db, BASE)` 把激活 soul 的 body 拼到 base prompt 后面注入 `streamText({system})`。3 内置 soul:精讲(direct)/引导(guide)/实战(practice)。**注:soul=persona,非过程性 playbook**;真 skill(多步任务固化)是未来独立模块。`active_soul=null` 时返回 base(等价关闭,无 flag 门控) |
| LLM client | `services/agent/llm-client.ts` | `resolveLlm` (3 protocols), `testLlmConnection` (主模型/视觉覆盖双路,回显延迟 ms), `classifyLlmError` (auth/rate-limit/network), `fetchOpenRouterModels`, `fetchProviderModels`。openai-compatible 协议分家:官方 OpenAI 端点 `createOpenAI`(原生 providerOptions),第三方端点 `@ai-sdk/openai-compatible`(chat/completions 解析 `reasoning_content` → reasoning-delta,思考流进 UI;includeUsage 与官方包对齐)。v0.38 预设分支 models=策展∪overlay(`presetWithOverlay`),supportsVision 查表能看见 overlay 添加的模型 |
| LLM presets | `services/agent/llm-presets.ts` | 19 provider presets (GLM standard/CodingPlan, DeepSeek, Kimi, Qwen, SiliconCloud, OpenRouter, OpenAI, Anthropic, Google, Groq, Together, Mistral, xAI, Volcano, Baidu, MiniMax, Baichuan, StepFun);2026-12-09 全量刷新——模型 id 一律以一手源为准(各家官方模型列表/定价页;z.ai coding /models 真端点实测;models.dev 与 OpenRouter 只做交叉核对),价格口径=美元端点官方美元价、人民币端点官方价 ÷6.69 折算参考、分时档取覆盖更长的档。策展条目=合并真相层:**目录只补元数据不改可见性、填充不覆盖**(null 才填,窗口/价格/能力永不翻案策展值)——硅基 DeepSeek-V4.1-Flash 一例即此机制的价值(models.dev 误标 free,策展价显式携带压住,verify-model-catalog T3b 以真实快照钉) |
| 模型目录供给链 | `services/agent/modelsdev-map.ts` + `model-catalog.ts` + `model-overlay.ts` + `lib/model-catalog-refresh.ts` + `scripts/build-model-catalog.mjs` | v0.38 元数据三层合并:user overlay(预设 `model_overlay_json` / custom modelsJson)> 预设策展 > 目录(运行时刷新缓存 `model_catalog_cache` 新者胜,否则构建期快照 `src/main/assets/model-catalog.json`——models.dev api.json 生成,16 家映射 757 条,离线常备;快照资产三触点=vite emit 插件+build-server beside+seed 同款多候选 walker)。映射表单源 `modelsdev-map.ts` 生成脚本与运行时刷新共用;`resolveModelMeta`/`effectivePresetModels` 是渲染层与两个收口(resolveActiveContextWindow / getProviderPresets)的统一出口;快照缺失=空目录优雅降级(增强层永不阻塞启动)。发现:`agent:discoverModelsFor`(key 主进程侧解析,返回条目已做目录回填)→ 设置页 ModelDiscoveryPanel 勾选添加/手工直填/移除(overlay 纯变换在 `@shared/model-overlay`);另有 `agent:getModelMeta`/`getModelOverlay`/`setModelOverlay`(learner_profile 同款归一化闸门)/`refreshModelCatalog`(24h 缓存,失败静默用快照)。渲染层消费:ModelPicker 价格/推理/免费徽标+deprecated 淡化、ContextMeter 单价行、EffortPicker 目录诚实态(reasoning=false 禁深度档)。verify-model-catalog T1-T8 |
| 模型管理弹窗 | `renderer/components/ModelManagerModal.tsx` + `ModelVisionTab.tsx` + `Toggle.tsx` | v0.38:设置抽屉的「AI 模型/看图模型」区整体迁入专属弹窗(App 根层 lazy 挂载,PersonalProfileModal 同款骨架:遮罩+role=dialog+useFocusTrap+自有 Esc),抽屉换两张紧凑卡(模型卡=当前 provider/模型+元数据徽标+看图状态行,整卡可点;看图状态卡)。顶部分段 [主模型][看图]:主模型 tab 双栏=左列表(搜索/预设+custom/激活·key 两态点;**点选=浏览不切激活**)+右详情(key 失焦即存永不回显/模型下拉**选定即激活**/发现面板/测试);看图 tab=原 MultimodalContent 整体迁入(testid 全不变)。五入口:抽屉两卡/ModelPicker 底部(不再绕抽屉)/Composer 无 key CTA/keyless 卡/开屏 settings_llm——props 名 `onGotoSettings`→`onOpenModelManager`(App state 下传,家规不用 CustomEvent)。浏览非激活 provider 也要能测 → `agent:testProvider`(key 主进程侧解析)。旧「保存 AI 配置」页脚退役(即时生效);openrouter 旧会话态发现路径退役。SettingsView 净删 ~600 行;ui-test T18b + verify-model-catalog T8 守;verify-pdf-math-vision/secret-handling/pane-tiers 断言已重定向 |
| Vision bridge | `services/agent/vision-bridge.ts` | 图像转译桥(v0.11,describe-then-chat):`visionRouting`(native/bridge/reject)是**三处喂图点共用的通道路由**——① 聊天附件注入 ② 课文图主动注入(方案 B,`flag_multimodal_import` + `isImageRelatedQuery` 门控)③ `attach_node_images` 工具。native=主模型直看 file-part;bridge=纯文本主模型 + 配了 `vision_provider_override`/`vision_model_override` → 视觉模型(`resolveVisionLlm`)转译成**不可信视觉证据**文字注入(工具则返回转译文本;reject 通道下工具不注册、方案 B 不喂图,修掉纯文本模型硬吃 file-part 的 400 坑);主模型永远是唯一大脑。学习者原话原样转发(任务导向转译);sha256(图+问题+语言) 进程内缓存(FIFO 200);watchdog 120s/5min;失败带指引报错绝不静默丢图;`parseDataUrl` 统一图源归一化(纯 base64)。`agent:getContextUsage` 的 `visionCapable` 桥感知 + `visionBridgeModel` 驱动输入框转译提示;设置页视觉覆盖不被 `flag_multimodal_import` 门控。v0.16 `isImageRejectionError` 拒图措辞识别 + `agent-engine` 400 保险丝(首 part 即错时自动降级重试一次,桥接/不喂图,附可见提示) |
| npm 分发(Termux 双包) | `build-termux-voice.mjs` 产 `lookatstudy-termux-voice` + `android-build.yml` 产 `lookatstudy-mobile`,**trusted publishing(OIDC 零 token**;需 npmjs.com 一次性配 pending publisher,npm≥11.5.1)发 npm,npmmirror 自动同步;安装与升级(`update.sh` 生成体与安装器逐字同源)**同一条下载链**:npmmirror 主源(+滞后守卫)→ npm 官方源 → GitHub 直连 → gh 代理;解析函数恒 exit 0(`set -e` 契约,miss 返回 1 会杀脚本),verify-termux-voice T7 守链序/双脚本 bash -n/契约、T9 守 apt/curl 活性门四分支(apt 死拦下/curl 死可修放行/双健康零干预/修不好拦下) |
| Termux 语音引擎 | `scripts/build-termux-voice.mjs` + `.github/workflows/termux-voice.yml` + `install-termux.sh` 语音段(默认装,零交互) | 路 3 交付:NDK 交叉编译上游 C-API NAPI 绑定(链接 k2-fsa 官方 android 预编译 .so,零核心编译)→ `lookatstudy-termux-voice.tar.gz` 挂 Release;用户零编译,解压到 node_modules + 启动点 LD_LIBRARY_PATH 注入。关键配方:上游 src/*.cc 是指向 harmony-os 的软链(tar 解包要还原)、NDK 默认 --no-undefined 拦 NAPI 符号要 `-Wl,-z,undefs`、RUNPATH 打 $ORIGIN |
| Speech models | `services/speech/speech-model-manifest.ts` + `speech-model-service.ts` + `pure/speech-plan.ts` | 语音模型清单(单源事实:URL 实测)与下载器:ModelScope 逐文件主源(断点续跑=逐文件粒度)+ GitHub 归档代理链兜底(unbzip2-stream+tar-stream 流式解压);`.part`→rename 原子落盘;纯函数层(计划/路径安全/变体挑选/进度聚合)verify 直测。v0.13 条目:tts-kokoro(430MB)/ asr-whisper-turbo int8(1GB,推荐桌面)/ asr-whisper-small int8(360MB,轻量;fp32 兜底);旧 asr-zipformer 退役(盘上文件不删、清单不再列) |
| Speech engine | `services/speech/speech-engine.ts` | sherpa-onnx 懒加载持有者(进程内,无子进程)+ 纯配置构建器 + `synthesize()`(**enableExternalBuffer:false 唯一收口**,Electron 红线)。kokoro fp32 TTS(24kHz,句级缓存见 tts-cache)+ Whisper 离线 ASR(`OfflineRecognizer.decodeAsync` 非阻塞,按 模型目录+语言 缓存;turbo/small 前缀布局,int8 偏好) |
| TTS 朗读+剧本口型 | `services/speech/tts-service.ts` + `tts-tiers.ts` + `edge-tts-client.ts`(v9 saveSubtitles 逐词 sidecar) + `viseme-script.ts`(v9 词时序+拼音→SpeechVisemeCue) + `azure-tts-client.ts` + `tts-cache.ts`(v9 cues sidecar) | v0.15 档位:**edge 在线(默认,免费无 key,node-edge-tts→mp3;Windows 需 ipv4first DNS 调谐)** / local kokoro / custom-<id>(OpenAI 兼容 /audio/speech,`openai-tts-client.ts`,音色=tts_custom_voice 可空,测试=真实合成一句);v0.18 第四档 **system**(浏览器/系统 speechSynthesis,显式自选不进自动降级链:渲染层第二播放管线`useSpeech` 逐句 utterance→playingSentence 驱动 karaoke/伴学,句切分共用 speechSentencesOf,口型时间轴不可用=嘴型静默;音色挑选 `renderer/lib/system-tts.ts` 纯函数偏好名→中文→default,WebView 无该 API 置灰;档位缓存 window 事件广播);azure 为旧库遗留仍解析(UI 无入口);edge 句级预取(深度 2)+ **失败自动落 local**(fellBackTo 回执),azure 失败即报错不静默降级;缓存键=sha256(engine\|voice\|speed\|sentence)(custom 档 engine=provider id、voice 段含模型)按容器分 .wav/.mp3;首次 edge 用回执 firstUse 驱动一次性在线披露;事件载荷加 mime。讲解 tab 标题旁 🔊 整课朗读(`NotebookPanel` useSpeech 实例 id=content-{nodeId},切节点即停,markdown 净化复用 normalizeSpeechText) |
| ASR 听写 | `services/speech/asr-service.ts` + `asr-tiers.ts` + `cloud-asr-client.ts` + `renderer/lib/useAsrInput.ts` + `silence-detector.ts` + `audio-trim.ts` + `shared/speech-wav.ts` + `shared/voice-append.ts` + `components/VoicePanel.tsx` | v0.13 质量优先管线(流式退役):渲染层录完整段(全量缓冲+RMS 音量条)→ **无入声守卫(detector.hadSpeech()==false 不喂模型 → no-speech)** / 静音自动停(可关)/ 松开大按钮 → **首尾静音裁剪(audio-trim,治 Whisper 静音幻觉)** → 客户端 WAV 编码(shared/speech-wav,16kHz 单声道)→ 一次 `speech:asrTranscribe` 换全文。路由:**local=Whisper 离线(asr_local_model 指定 turbo/small,所选未就绪回退 turbo 优先;自带标点,decodeAsync 串行化防 CPU 互拖;zh 输出经 opencc-js 繁→简归一)** / custom-<id>(OpenAI 兼容 /audio/transcriptions,`openaiTranscribe` 通用化,groq=其固定参特例)/ groq、azure 为旧库遗留仍解析(UI 无入口)。v0.14 交互(飞书式):工具栏 🎤 点击切语音模式,整卡换「按住说话」大按钮(beginHold/endHold 立即起录,无 400ms 判定),录音/转录/复查浮层(VoicePanel 四视图)锚卡片上方;识别全文进**可编辑复查浮层**改完再发送(自成一条消息,不并草稿),「切回键盘」返回打字;auto-send 设置已废。**v0.20 续录(issue #20)**:复查浮层「继续说」按住追录,转录经 `appendTranscript`(shared/voice-append 纯函数,CJK 感知拼接)追加而非替换;**释放监听挂 window**——按下后浮层切 recording 视图按钮本体卸载,元素级 pointerup 收不到(ChatComposer handleContinueHoldStart);错误浮层「重试」=关错误保留已积累文本;verify-voice-append |
| Threads | `services/thread-service.ts` | CRUD for `threads` + `chat_messages`; `findRecentThreadByNode`; thread is node-bound (`focus_node_id`);**v0.39 `kind` 列**(chat/review——复习会话线程,引擎按它注入复习导师姿态,ThreadSwitcher 加 Repeat 徽标)。`chat_messages.display_text`:按钮触发的消息气泡只显示短动作标签(完整提示词在 `content`,只给 LLM;手打输入 `display_text=null` 原样展示) |
| Canvas | `services/canvas-service.ts` | 康奈尔笔记本:AI 产物 + user_note 画线 + quiz 答题记录 (`canvas_items`);byZone 三区筛选(understand/note/practice);溯源字段(source_type/source_anchor) |
| Highlight | `lib/highlightText.ts` | 画线定位:getTextModel + 文本搜索(applyPersistentMarksByText)+ 跨节点包裹(wrapRangeWithMark)+ 闪烁(flashMark)。**不依赖 DOM offset**(ReactMarkdown 重渲染不稳定),用 indexOf 在纯文本上定位;getTextModel 跳过 `[data-md-diagram]` 图卡子树(mermaid 围栏图卡不进画线/朗读跟句文本) |
| Course search | `components/CourseSearchPanel.tsx` + `lib/course-tree-filter.ts` | 课程搜索面板(MapRail 全栏 overlay):空查询=章节→课时树状导航(锁定行与地图球同规则 disabled),关键词=标题多词 AND 过滤 + 全文内容匹配(`search:content` 只留本课节点,防抖 250ms)。跳转=切 world + onJumpNode + 滚动定位到球。过滤/锁定计算是纯函数(verify-course-search.mjs) |
| Custom providers | `services/custom-provider-service.ts` | BYO user-defined provider rows; bypass preset settings, resolved by `custom-` prefix。v0.15 `kind` 分区(llm/vision/tts/asr,老行默认 llm):主模型区/主模型快切(ModelPicker)只列 llm,看图/语音各区只列自己的;`tts_engine`/`asr_engine` 取值可为 `custom-<id>`(active_provider 式)。v0.16 `vision` 列:kind=llm 行用户显式勾选 → `resolveLlm` 合成 models 条目含 vision capability → `supportsVision` 统一查表决定 native/bridge/reject |
| Serve runtime | `src/main/serve/server.ts` + `serve/index.ts` | 手机/浏览器模式:同一 handler 表的 WS 分发 + 静态前端 + token 鉴权(4001 拒连);启动序与 Electron 主进程对齐(initDb→seed→souls→prefLang),CLI `--port/--data/--web/--tls-cert/--tls-key`(TLS 成对提供→https/wss,解锁 LAN 安全上下文;渲染层 `installWebApi` 落 `__lookatstudyWeb` 标记,桌宠入口/主窗隐身在 web 运行时自动失效) |
| Handler registry | `src/main/ipc/index.ts`(collectHandlers 表)+ `runtime.ts`(RuntimeDeps 类型)+ `electron-wiring.ts` | `collectHandlers(deps)` 单表双接线(RuntimeDeps:emitter/dialog/dataDir/ui);Electron 走 ipcMain,serve 走 WS——改 handler 只动一处 |
| Web transport | `src/renderer/lib/api-web.ts` + `shared/api-channels.ts` + `ws-protocol.ts` | 浏览器版 window.api(WS req/res + event 帧,断线重连,4001 不重连);141 方法↔channel 映射自 preload 生成,verify-serve T5 守漂移 |
| Mobile bundle | `scripts/build-mobile.mjs` + `scripts/lib/build-server.mjs` + `scripts/install-termux.sh` | `dist/mobile/` 便携包:vite 前端 + esbuild server.cjs(外置 electron/pdf-inspector,companion sql-wasm.wasm/seed-course.json);install-termux.sh 是完整安装器(CN 时区 TUNA 镜像/apt-get、依赖按需检测、ghproxy 下载回退链、boot+bashrc 双自启、电池白名单+OEM 指引、~/lookatstudy 四常用脚本),随 Release 单独发布 |
| Context usage | `services/agent/context-usage.ts` + `shared/token-estimate.ts` | 输入框上下文表(v0.10):`agent:getContextUsage` 返回固定开销(系统提示/课文/学习者快照的启发式 token 估算)——装配抽 `agent-engine.assembleContextBlocks` 与实发同源不漂移;渲染层本地叠加对话历史+草稿(`estimateTokens` CJK 感知纯函数,窗口 = `resolveModelContextWindow` 统一解析:预设表 → 自定义 provider modelsJson 条目(设置页可编辑,OpenRouter 发现自动带回 context_length,其余家 /models 不含窗口需手填)→ null 诚实未知;窗口解析统一出口=llm-client.resolveActiveContextWindow) | v0.26+ **历史预算裁剪**:runAgentTurn 装配时对历史按 预算=(窗口-4096)×0.6-固定开销 从最新往回保留(`shared/history-budget.ts` 纯函数+verify-history-budget;minKeep=2 当前问题与最近一轮永不被裁;窗口未知保守 32k;裁在 preparedMessages 构造前→fuse/降级零漂移; 渲染层用量表不裁,读到略高于实发的保守值) |
| Chat attachments | `services/attachment-store.ts` + `pure/attachment-files.ts` + `shared/attachment-intake.ts` | 聊天附件(v0.10):image(≤5MB,≤4/条)落盘 `userData/attachments/` + 本轮 vision file-part 注入(engine 不受 multimodal flag/关键词门控);text(≤256KB)正文内联进 content(持久化+LLM 历史天然可见);文件名 uuid 守卫防穿越;thread 删除顺带清盘。渲染层 📎/粘贴/拖拽三入口,消息 parts 用 `attachment` part 渲染缩略图+灯箱 |
| Reasoning effort | `shared/reasoning-effort.ts` | 思考强度方言表(v0.10,存 `settings.reasoning_effort`:""自动/fast/deep)。支持的家族与方言(2026-12-09 跟世代核对一手文档):GLM→thinking.type + reasoning_effort(**GLM-5.4/5.3/5.3-Flash 强制思考 cannot be disabled,fast 档按 body.model 门控只发 effort=low**);DeepSeek→thinking 对象 {type}(2026-09-21 修 issue #17:初版字符串 "max" 被 serde 拒 400);Kimi K3→顶层 reasoning_effort low/max(K3 不支持 thinking 参数,官方明言移除 K2.x 配置);阶跃→reasoning_effort low/high(3.7-flash 档顶 high,不赌 step-5 独占的 max);MiniMax→reasoning_effort low/max(M4/M3.1-Flash 强制思考,disabled 直接 400);豆包 Seed 2.1→thinking.type(官方表格逐模型列 disabled 支持面);Qwen/SiliconCloud→enable_thinking(经 `llm-client.buildLanguageModel` 的 fetch 覆盖注入);OpenAI→reasoningEffort;xAI→reasoningEffort(按模型门控,裸 grok-4 传参报错自动落 none);Anthropic→**output_config.effort low/high**(2026-12:手动 budget_tokens 已废弃,Claude 4.7+ 直接 400,现役模型思考自适应常开,effort 是唯一安全旋钮);Google→thinkingBudget;百度预算式形状特殊未进表,芯片禁用+引擎降级 none,宁可不生效不瞎发参数。**家族嗅探必须传 hints**:UI 门控(supportsReasoningControl)与引擎调用点(reasoningPlanFor)都按 baseUrl/模型名嗅探 glm-codingplan 预设与 custom-*(2026-08-18 修:引擎调用点曾漏传 hints,fast 对它们静默失效——开了快速仍思考 9187 字);verify T6d 是源码级接线守卫 |
| Course generator | `services/course-generator.ts` | `generateCourseFromMarkdown` + `generateCourseFromRepoFiles` |
| Course structure | `services/course-structure-service.ts` | LLM-based course restructuring (two-phase: classify uncertain → group sections) + `generateLessonSummaries`(批量) + `generateLessonSummary`(单课懒生成:首点节点球一次调用同时落 summary+summary_en+knowledge_points——双语摘要+KC,新管线课程的 KC 唯一自动来源,字段齐备前可重试补齐) + `generateLessonSummaryEn`(历史节点英文摘要补齐,不动已有 KC)。**LLM 调用纪律与导入同源**:8 处调用全部走 `buildImportModel`+`generateTextWithTimeout`(fast 思考档+家族感知上限+活性看门狗)+ `extractJsonBlock(Any)` 解析硬化,禁止裸 `generateText`(verify-lesson-summary-kc T14 静态守卫) |
| Repo fetcher | `services/pure/repo-fetcher.ts` | CDN fetch + `detectRepoPattern` (course/well-organized/single-file/docs-rich/unsupported + awesome-list 检测) + `fetchRepoInventory` (Step1: 多入口 README + 多分支 + tree + file list) + `fetchFileOutlines` (Step3: H1/H2/H3 + chars + `bodyPreview` 正文前~300字摘录) + `extractOutlineWithCharCounts` + `extractBodyPreview`(纯函数:跳标题/围栏/符号行,链接留文字图片丢弃——Step4 语义分组依据) |
| Import plan | `services/import-job-service.ts` + `pure/import-plan.ts` + `import-plan-store.ts` | 导入编排器(**五种 spec** 共用一条 5 步路径:github/folder/url(智能链接,github 域名内部分流)/text(粘贴,epub 同构)/epub + plan 断点续跑):每步产物快照落盘断点续跑、同源再导自动复用(零 LLM)、漂移检测——github/folder 看路径集合(treeHash),url/text/epub 这些"改内容不改路径"的源看**内容哈希**(`computeContentHash`,epub 重打包不换身份、正文更新重走 AI,不走 bestEffort);虚拟文档源正文随快照落盘(`docCache`)——URL 失效/文件丢失也能续跑;课程包=github 快照文件直接分享(`import:resume`/`import:importPack`/`import:exportPack`,新 kind 不 packable);planId 标注包住 Steps 2-5;**全链路取消穿透**:fetchFn 收口注入 signal + httpsGet signal + 各网络循环取消检查,外层 try/finally 保证轮询清理;savePlan 落盘审计日志(写 lookatstudy-import.log) |
| Import pipeline | `services/import-pipeline.ts` | `executeImport` (Step5): **两阶段**——拉正文+图片内联(可取消 `shouldAbort`,零写库) → 落库(无 await 同步段一次写完,无半成品窗口,意外失败清理残留) → 翻译落库(显式配对优先,多布局 pathResolver 兜底) → 验证。后台 job 模型: `import:localFolder`/`import:github` 即返 jobId, `import:done`/`import:cancel` 事件。通过 `ContentSource` 抽象不关心来源 |
| Import LLM | `services/import-llm-service.ts` | `classifyFileRoles` (Step2: LLM 文件角色 original/practice/**translation**(lang+translates 显式配对) + sourceLang + **languageTarget**(v0.33 语言学习课程判断:被教语言 BCP-47/null,教材书写语言≠被教语言;无 key/规则档恒 null 零变化;落 `courses.language_target`) + 翻译布局检测 + `excludeSuffixTranslations` 规则分流) + `generateTextWithTimeout`(streamText 活性看门狗:无输出 120s 判死/硬上限 20min,流在动不杀,abort 真取消请求;`pure/stream-watchdog.ts`) + `designCourseStructure` (Step4: section/lesson/world + 长文件拆分 + attachImages 关联,prompt 每文件带 bodyPreview 摘录;`designSectionsResilient` 截断二分自愈——输出撞 provider 上限被截半个 JSON 时批拆半重试,单文件仍败按 h1/文件名兜底一课,一批失败不炸整个 job;网络/看门狗错误不重试原样上抛) + `extractJsonBlock`/`extractJsonBlockAny`(字符串感知平衡块抽取,对象/数组泛化,JSON 前后带废话救回——懒生成层同款复用) |
| Content source | `services/content-source.ts` | `ContentSource` 接口 + `GithubContentSource` (CDN) + `LocalContentSource` (磁盘) + `MemoryContentSource` (url/文本/epub 的内存虚拟文件;图片 null——绝对 URL 在 inlineImages 已透传) — 统一 executeImport 的文件/图片获取 |
| URL import | `services/url-import-service.ts` + `pure/url-route.ts` + `pure/html-article.ts` + `pure/text-chunk.ts` | 智能链接导入:`routeImportUrl` 四分流(github/arXiv(新式+旧式 ID)/article/video(B站 BV/av/分P/b23.tv 短链 → bilibili 源;youtube/youtu.be 与抖音 douyin.com/v.douyin.com/iesdouyin.com → ytdlp 源,导入 job 内二次分流));`extractArticle` = linkedom DOM + @mozilla/readability 正文抽取 + turndown 转 markdown(纯 JS 零原生;标题保留、img 相对地址绝对化、非文章页诚实返回 null);`stripTailNavigation` 尾部**站点模板指纹**清理(2026-08-23,5 站点采样:搜狐返回行/阿里云侧栏/行内导航后缀/裸图路径行,尾窗 25 行+markdown 前缀感知——规则只删跨文章稳定的机器模板,作者推广段是正文不碰,尾部语义边界交 Step4 LLM);`fetchArxivMarkdown` = abs 页取标题(`extractArxivTitle` 纯函数:citation_title meta 优先 + `<title>` 剥 `[论文号]` 前缀兜底——旧贪婪正则会回溯到只剩一个字符,已修)+ PDF 下载(`downloadToBuffer`)走 `parsePdfText`(扫描版报错不硬吃);`text-chunk.ts` = 无标题长文的句子边界预分段(粘贴/arXiv/(M3)转写共用,`prepareSingleDoc`:≥3 个 H2 或 ≤8000 字整体单文件,否则分段) |
| Video import | `services/video-import-service.ts` + `pure/bilibili-wbi.ts` + `pure/subtitle-parse.ts` | 视频链接导入(虚拟源 kind=video,身份=归一化URL):**B站直连** = wbi 签名(`bilibili-wbi.ts`:nav 取 img/sub_key + MIXIN_KEY_ENC_TAB 重排 + MD5 w_rid,免登录)+ view 取 cid/标题/分P列表 + playurl(逐P) DASH 最低码率音轨;**B站多分P整季**——URL 不带 `?p=` 导全部分P(audio-multi:每P逐段转写各成虚拟文档,Step4 按集分章,200P 封顶),带 `?p=N` 只导该集;**同 URL 重导早退**——已有快照带 docCache 直接恢复,零拉流零转写(Step1 现拉铁律在视频源上的例外,整季重转写代价过高);**YouTube/抖音/千站** = yt-dlp 检测已装(PATH 探测)+**字幕优先**(`--write-auto-subs` → vtt/srt 经 `subtitle-parse.ts` 剥时间轴成文本,零转写零模型;**成文三修(2026-08-23,freeCodeCamp 真人翻 srt 语料)**:滚动窗去重(YouTube 自动字幕 cue N+1 首行复述 N 尾行,近窗 2 去重且基于原始行)、CJK 感知接行(汉字间不加空格,旧实现全文空格污染)、`pickSubtitleFile` 多语言取件中文优先(readdir 字母序会让 en 压过 zh-Hans);B站 CC 字幕 API 免登录返回空(需 SESSDATA),维持音轨转写),无字幕才 `-f bestaudio` 下载;未装 yt-dlp 给平台安装指引文案。音频解码走 audio-file-decode(fMP4 兜底见下行);docCache 随快照落盘断点续跑。live-test 真实B站全链(Rick Astley MV: 拉流→fMP4→ADTS→解码 212s) |
| Audio import | `services/speech/audio-file-decode.ts` + `speech/asr-service.ts#transcribePcmChunked` + `speech/pure/audio-segments.ts` + `pure/fmp4-to-adts.ts` | 本地音频/视频转写成课:audio-decode(纯 JS/WASM,mp3/m4a/flac/aac/ogg/opus;wav 走自家 decodeWavPcm16)→ 16k 单声道 PCM → `transcribePcmChunked` 分段转录(60s/段,单段入 runLocal 队列与听写公平交错,段间响应取消,进度回调);缺模型由导入层 ensureSpeechModel 自动下载;转写稿走 text-chunk 分段,多文件=多集;身份=各文件字节哈希聚合(verify-audio-import 注入 transcribeAudioFile 桩测编排,本地引擎不进 verify)。视频容器 mp4/m4v/mov 借 AAC 路径取音轨;**fragmented MP4(B站 DASH m4s 等)audio-decode 解不了 → `fmp4-to-adts.ts` 纯函数转封装**(esds 全局扫 ASC + tfhd/trun 按 ISO 14496-12 fullbox 解样本表,逐帧包 7 字节 ADTS 头喂裸 AAC 流,直解失败自动回退);mkv/webm 诚实报错指引转 mp4 |
| EPUB parser | `lib/epub-parser.ts` | fflate 手解 zip + container.xml→OPF→manifest/spine/toc(EPUB3 nav 与 EPUB2 ncx 都认)+ `htmlToMarkdown` 每章转 markdown;**章内二次拆分(2026-08-23,8 本 Gutenberg 真书采样:spine 文件≠章是常态,章号常是裸文本行)**:`sanitizeEpubBody` 清 Gutenberg 头/尾块+装饰行,`splitChaptersInBody` 按 CH/Letter 标记(heading 或裸行,裸行限行长防误切)切真章,罗马/裸序号须连续递增序列才切;license 文件单标记救章、大 body 保附录;目录页/元数据小页不成课;每章一虚拟文件(`chapters/nn-标题.md`,`# 标题` 开头,标题=首个章标记而非歪 toc);verify T5-T15 合成 fixture 锁行为(含出版社形态三修:扉页配对/兜底停编造"第N章"→"未命名章节"交 Step4 命名/版权页著录字段密度+目录页链接密度过滤,2026-08-23 沉思录真书驱动),真书语料核查在 live-test-epub-corpus(9 书,含本地缓存-only 的沉思录);officeparser 的 epub AST 丢章节边界(spike 实测)故不用;`parseEpubFlat` 供文件夹路径压平 |
| Code parser | `services/pure/code-parser.ts` | 代码文件(.py/.js/.go 等 30+ 语言) → markdown: docstring/注释块提取为正文 + 代码体围栏包裹。纯函数 |
| Translation layout | `services/pure/translation-layout.ts` | `detectTranslationLayout`(tree) — 自动检测翻译约定: microsoft(translations/{lang}/) / parallel({lang}/) / suffix({file}.{lang}.md|.txt|.html)。返回 pathResolver；`excludeSuffixTranslations`(规则分流成对双语,孤儿保守留原文) + `resolveSuffixTranslationPath`(剥原文自带语言后缀,与落库共用单一实现) |
| 路径守卫 | `services/pure/entry-guard.ts` | `safeEntryDest`(IPC 落盘路径穿越守卫:绝对路径/盘符/`..` 拒绝,resolve 后包含校验)+ `unzipGuardFilter`(zip-bomb 滤网:按声明解压总量/条目数限额,fflate filter 超限条目不解压)。**纪律:凡渲染层字符串进文件路径的 IPC 落盘点(shimeji 解包/部件文件名/导入会话 id/模型删除 id/课程包 planId…)一律过闸**,verify-ipc-input-guards 守卫名单 |
| Local scanner | `services/pure/local-folder-scanner.ts` | `scanFolder` (递归扫文档格式含 .epub(`parseEpubFlat` 压平,章标题降 H2 给 Step4 拆课) + 30+ 代码格式; `dedupByLang` **同语言内部去重,双语配对保留**——分流交分类层,不再"中文优先"吞英文原稿) + `buildLocalInventory` (本地清点: docs + images + translations + README + fullTree + standaloneImages) |
| File classifier | `services/pure/file-classifier.ts` | Rule-based `classifyFile` — high-confidence noise filter (translations/notebook/lab/example/section-intro/meta) + uncertain flag for LLM |
| Exercise | `services/exercise-service.ts` | AI exercise generation (mcq/fill_blank/true_false) + grading |
| Exam | `services/exam-service.ts` + `exam-generation-store.ts` | 章节考试 v2:KC 分批后台出题(真实进度,`exam:status` 事件)+ `regenerateExam` 重新出题(删旧题/在飞 no-op/悬挂判死/历史星数保留;判分快照 prompt/options 让历史回顾自包含)+ attempt 档案(`exam_attempts`,逐题增量持久化/悬挂自动判死/terminated 未答=错);`shared/exam-logic.ts` 纯函数(题量**覆盖优先 clamp(KC,3,15)**——每 KC 恰一题,>15 等距采样首尾必选,<3 凑下限;2026-09-19 拍板"题不在多而在精准"/v0.19 每题限时动态:45+cjk/5+词/3+选项×8+代码25+公式25,clamp(60,300)/attemptId 种子重排题序+选项序);不回写 BKT。**考试范围三修(2026-09-19,用户实测考点超纲)**:①出题前补齐本章无 KP 课时(`ensureSectionKcs` 3 路并发复用 generateLessonSummary,失败不阻塞伪 KC 兜底;同步前缀不变量=补 KP 的 setGenerating 先于首 await,否则 setPromise 挂不上)②出题上下文加厚:摘要前置+正文 800→1500 字 ③prompt 章节围栏(只考察提供内容中出现的概念,禁止引入其他章节);verify-exam T2 钉新配额+T18 三修源级守卫 |
| Dashboard | `services/dashboard-service.ts` | `getDashboard` — section mastery, metrics |
| Progress | `services/progress-service.ts` | DB-injected progress read/write (headless-testable) |
| 课程推进边界卡 | `shared/next-lesson.ts` + `lesson:mastered` 事件(ipc/index.ts 双过渡点) + `App.tsx` 边界卡 + `MapRail` next-cue 环 | 一课**首次**毕业(`proposal:apply` 的 mark_mastered 与 `quiz:recordAnswer` 两处 `!wasMastered` 过渡,与记忆固化同口径)→ 对话区出卡;点「开始下一课」伴学飞下一球旁指向(companionWhistle+NodePoint)+金色虚线呼吸环常驻到点球(render 时挂类,物理解锁重建岛不丢)+T2/T3 强制左栏/T3 切屏(handleBootPickCourse 同款活路,**不走 setView 死线**)——bot 指路、用户开车,不自动切节点;下一课排序=`nextLessonAfter` 纯函数(同段顺延→下段首课跳空段),agent 不参与排序;最后一课=终点态卡(无按钮 10s 谢幕);base-prompt 【课程推进边界】条款同弹落地(禁"说继续自动开讲"空头承诺);verify-next-lesson 守 |
| Per-KC BKT | `services/kc-service.ts` | Per-Knowledge-Component BKT: `getKnowledgePoints`/`ensureKcRows`/`updateKcMastery`/`computeAggregateMastery`(min)/`floorAllKcMastery`。课级 mastery=min(各 KC)；防假毕业 |
| Memory | `services/memory-service.ts` | 学习者模型(定性层,补 BKT 定量 + friction 原始事件之缺)。`remember(db,input,merge,courseId)` agent 实时手动记(注入式 merge,生产 `defaultLlmMerge`);`consolidate(db,window,fn)` **记忆固化**——系统级兜底,从原始数据(对话/friction/答题)一次 LLM 提炼+合并进全三类(注入式 `defaultLlmConsolidate`,测试 stub),不靠 agent 自觉;`gatherConsolidationWindow(db,{courseId})` 采集窗口;`getLearnerMemory(db,nodeId,courseId)` 拼块注入。按 `(category,nodeId,courseId)` 槽位 upsert。**课程隔离**:friction_pattern 带 course_id、global 跨课程、node 靠 node_id。flag `memory_system` 门控(默认 off)。**触发**:里程碑(节点**首次** mastered=拿皇冠,quiz:recordAnswer + proposal:apply 两处都做过渡检测 `!wasMastered`,一节点只触发一次)fire-and-forget + on-demand `consolidate:run` IPC。**watermark 增量**:`getConsolidationWatermark/setConsolidationWatermark`(settings),gather 传 `since` 只采上次水位之后的新数据(不重复处理历史) |
| Learner model | `services/learner-model-service.ts` | **读投影**(CQRS):`buildLearnerSnapshot(db,nodeId,{includeMemory,courseId})` 把散落的三处学习者状态注入(掌握度+教学策略 in 原 nodeContext + buildFrictionContext + memory)收成一个"【学习者当前状态】"块。`getTeachingStrategy(mastery)`(4 档,从 agent-engine 移入)。**不合并底层 store**(BKT/friction/memory 是不同数据类型,合并降正交)——只在读侧投影;`includeMemory` 显式传入(解耦 flag 机制) |
| Search | `services/search-service.ts` | RAG `LIKE`-fallback search |
| XP | `services/xp-service.ts` | Daily XP tracking (correct+10/wrong+1/mastered+50) |
| SRS | `services/srs.ts` | SM-2 spaced repetition; `recordReviewDb`(pure/srs-db.ts, db 注入,**v0.39 返回 Sm2Result 回执**)与 BKT 闭环——答题/复习双向同步(答对推迟、答错近期重练);`srs:record` 与复习收束工具都 `touchStreakToday`(纯复习日不断连胜) |
| Streak | `services/streak.ts` | Streak + freeze transitions |
| 更新检查 | `src/main/lib/update-check.ts` | 轻量新版本提示(v0.35 审计后续):`fetchLatestTag` 走 releases/latest 重定向(8s 超时,离线/被墙恒 null 零打扰)+ 24h 缓存(`update_check_cache`)+ 每版本只提示一次(`update_prompt_seen` 由渲染层真正弹出时写);IPC `app:getUpdateInfo`,App.tsx 首次选课查一次,Toast 带「去下载」action(外链经 setWindowOpenHandler 白名单);空态不查。只提示不自动下载安装 |
| 开屏导师 | `shared/boot-guide.ts` + `src/main/services/boot-state-service.ts` + `src/renderer/components/BootGuidePanel.tsx` | 未选课态中栏的冷启动/回访引导：`computeBootGuide` 纯函数状态机（初次四步向导 + 回访九景，"继续上次/复习到期"优先于一切）；`gatherBootState` db 注入式一次聚合全部输入（`boot:getState` 单往返，含 resume 目标/卡点/快毕业/考试中断/streak 含 freeze 语义/隔天回归 + 右栏 recap 数据）；台词全本地 i18n 零 LLM；boot 向导 `boot_done` 看过即置位永不重播（向导走完或左栏选课离场两路都置位）；引导屏不是 gate，actions 一键出口 |
| 学习者画像 | `shared/learner-profile.ts` + `src/main/services/proposal-service.ts#update_learner_profile` | 声明侧画像（区别于 memory 推断侧）：MBTI 快捷入口展开 style 四维真源（start/interaction/feedback/pacing，16 型双语表+场景题兜底）+ 动机阶段 `motiveStage`（OIT 内化连续体 2-6 级五选一，白话外壳 `motiveDisplay` 零术语暴露；注入「学习动机」行+【动机适配】五级内化教练+双护栏——动机是连结器不是内容边界/闭嘴纪律不泄漏理论；**AI 不可提议改动机**——LearnerProfilePatch 与工具 schema 双层排除，goal/goalNote 已退役）+ 兴趣一等字段 `interests`（兴趣个性化挂钩素材：注入数据行「兴趣点：…」+ 搭桥条款，`parseInterestsInput` 共享解析，向导卡2/编辑表单双入口，AI 可经工具提议补充），settings `learner_profile` JSON（**未加表**），`profile:get/set` 结构化通道；注入提示词第④层（agent-engine profileBlock，独立于 node-bound 快照——无课也生效；防注入标注+合意困难条款+与 soul 冲突时人设优先的明写优先序）；AI 补画像走 `update_learner_profile` 工具 Propose→Apply（证据≥2 才提议；apply 前仲裁——提议发起后用户手编则判 stale 不覆盖） |
| 个人资料窗口 | `src/renderer/components/PersonalProfileModal.tsx` + `ProfileEditForm.tsx` + `lib/avatar.ts` | 画像显式中心：标题栏头像入口(首字母+nameAvatar 稳定底色)→ 弹窗三区(我声明的=ProfileEditForm 共享编辑 / AI 建议的=画像提议消费点 `profile:listProposals`,建议卡+历史 / AI 记住的=memory 三槽 `memory:listAll`+`memory:deleteSlot`,flag 默认关+一键开启)；画像提议不在聊天流出卡(ChatStream 只渲染 part-profile-suggest 指路静行),工具描述约束自然停顿发起 |
| 人工观测封顶 | `services/human-observation.ts` + `pure/mastery-cap.ts` | 防假毕业(v0.35 审计后续):update_mastery 提议在节点无人工判分记录(settings `human_obs:{nodeId}`)时 BKT 写入封顶 0.85(KC 行与聚合都过**单调**封顶——legacy 高值持平不回撤),永不自动毕业;quiz 点选/练习提交判分即置位标记、封顶解除。mark_mastered(收尾提议)不受影响 |
| dsh 导入 | `services/dsh-import-service.ts` + `pure/dsh-import-map.ts` | 设置页「数据」区把 dsh-plugin-lookatstudy 的 state.json 学习进度迁入本库(全平台:importFromText 通用通道,detect/importFromPath 桌面自动探测)。**全量迁移**:课程(正文/摘要/翻译)+进度+KC+SM-2+考试星数+康奈尔笔记(canvas_items user_note:quote 当画线文本、正文当注释)+黑板产物(guess 无对应,过滤计数)+学习者记忆三槽(memory 表 global/node/friction_pattern)+卡点(friction_log);对话历史不迁(源在 dsh 会话存储)。兼容插件全部 state 版本(v1 字段子集直过/v2 全量/v3+ 诚实拒);课程三态 create/map/refresh(同标题同结构直写既有节点;map 不碰正文/摘要/翻译),行 id `dsh-<hash8>` 确定性 → 幂等;XP 水位增量合并(`dsh_import_xp_seen`)/streak 取较大;导入前 flushDb+备份库文件;成功发 `import:done` 复用课程列表刷新链。CLI 同源脚本 `scripts/import-dsh-progress.mjs`(node:sqlite 零依赖,核心进度) |
| CompanionPack | `services/companion-pack-service.ts` + `shared/companion-cut.ts` + `renderer/lib/companion/custom-pack-store.ts` + `renderer/lib/companion/veh-themes.ts` | 自定义纸偶第 6 形态:cutFromImage 切分(vision 折线→几何→L1 降级,白描边平滑+figureBox 底部锚定)+ 协议七通道(apply/getActive/list/activate/delete/setVehicle/cutFromImage;包目录 userData/companion-packs/custom-<hash8>,manifest 增 name/vehicle 字段);渲染=custom-puppet.tsx 分件 image+rest 角补偿+五主题载具(已抽共享 `forms/vehicle.tsx`);设置页多 bot 包卡(色点换载具)+三步制作向导 |
| Shimeji 桌宠 | `services/shimeji/pure/shimeji-parse.ts` + `services/shimeji/shimeji-pack-service.ts` + `renderer/lib/companion/shimeji-pack-store.ts` + `components/companion/forms/shimeji-form.tsx` | 第 7 形态(独立精灵图路线,不走纸偶切分):双格式解析(日版原版 動作/ポーズ 标签 + Shimeji-ee Action/Pose,同构一一映射)+ 91 动作全归档表 ACTION_ARCHIVE(en/ja 名对 + scene/slot:ground/wall/ceiling/mouse/panel);zip 唯一入口(unzipSync)双布局角色发现(自包含 `<角色>/conf/Actions.xml+img/` 直下帧 vs 引擎布局 img/<品种>/,icon.png 不计帧)+ staging 角色勾选 → confirm 落盘 `userData/shimeji-packs/shimeji-<hash8>/`;协议七通道(shimeji:importZip/confirmImport/list/getActive/getFrame/activate/delete);渲染=ShimejiArt 帧动画(50ms 调度循环,anchor 底中对齐,expression→动作偏好表,挂载即 refreshActiveShimeji 拉激活包);二期调度器=`renderer/lib/companion/shimeji-scheduler.ts` 纯状态机(地面 idle/步行/坐/躺 + 爬墙→爬顶→坠落→落地 settle 全链 + 被抓 dragged 挣扎;slot 由 confirm 从 88 归档表烘焙进 manifest,旧包按 kind 退化;**v0.37.1 池内随机选播**:idle/walk/rest 池 pickVaried 加权随机+防连播(修"动作很少"——旧 pickFirst 恒取池首,40 动作包可见坍缩到 ~7 个;表情偏好仍最高优,rng 注入同种子复现不变,verify T15);**v0.37.2 可达性修满(P0+P1+P2)**:解析烘焙 archiveOf(en 标准名)+archive 类别——调度器语义判定(REST/AIR/DRAG)与表情偏好全走 semanticName(archiveOf 优先,日文包座って/落ちる/ドラッグされる此前正则全盲:不坐下/无挣扎帧/无坠落帧/表情动作全断);getActive 懒补回写旧包(不需要重导);触发链四池 pickVaried(原恒池首);Animate 进 idle、panel(IE 特技无表面)移出随机池、skip 永不进、空 poses 过滤;Sequence(複合)静态摊平(duration 按比例缩放/kind 按首叶子重写/环缺引超深白名单),地面场景系解锁——旧包 XML 已弃置需重导吃 P2;审计 npm run audit:shimeji(可达性/设计排除/真残留三口径,判据:真残留≤8 且非白名单=0),verify T18/T19/T20;拖拽经 companion-grab 总线消费——抓=挣扎跟手/松手 speed≥2.5(与壳 throwDizzy 同阈)=扔出 air 重力坠落,壳负责屏幕运输、调度器只管动作语义与舞台局部运动学,SPEC 停止条件:飞行器跨栏手感留用户拍板);设置页整合(2026-09-12):入口统一「新建 +」卡 → 选择弹窗(自制/Shimeji,悬停介绍)→ ShimejiImportDialog 弹窗导入(原 SettingsShimejiSection 独立区块退役);形象区固定 7 卡(5 原形+Shimeji 卡+自制卡+新建卡),点来源卡弹包列表选择(选中持久化,列表内删除/换载具;shimeji 换装走 shimeji:setVehicle→manifest.vehicle,机械臂同链,VehArmsGate/VehGroup 共吃 vehTheme);**机械臂接管**(2026-09-12 用户拍板):共享载具组件 vehicle.tsx(VehGroup+VehArms 机械臂对),refs.armL/armR 直挂臂组——逐键 WAAPI 拍打/姿势 CSS(指向朗读句等)零接线落机械臂;机械臂=L1 兜底制(同日二次拍板):**能切出臂件的纸偶手臂动作仍归 PNG 臂**(refs/姿势链不变),仅 L1 整图档(无臂件)由机械臂接管(`!hasArms` 条件渲染);shimeji 载具+臂**常驻**(三次拍板:bot 本就悬浮),仅 wall/ceiling 模式经 `cp-veh-hide` 收起(贴边攀爬平台碍事);**墙对齐可见容器边缘**——form 每 tick 测 composer 卡/讲解面板矩形换算舞台坐标,经 `tickShimeji` 的 sandboxOverride 参数喂入(调度器纯函数默认沙盒不变,verify T12 锁);值勤时精灵钉到平台中心,载具动画规则泛化 `.cp-veh` 作用域 |
| Export | `services/export-service.ts` | JSON + Markdown learning report export |
| Starter prompts | `services/starter-prompts-service.ts` | 4 巩固选择(深入/举个例子/考考我/我没太懂),hook 揭晓后、对话开始后才出现(语境前零决策税);原 ? 卡点表单折进「我没太懂」(发消息+记 friction);`frictionCategory` 字段标记;每个带稳定 `key`，渲染层按界面语言查 `starter.{key}.*` 字典覆盖 label/hint/message |
| Multimodal assets | `services/asset-service.ts` | `node_assets` CRUD — 图片/PDF 渲染图元数据(二进制存 `userData/assets/{courseId}/`,不入 DB blob);`listAssetsByNode` / `getAssetDataUrl` (base64) |
| PDF text | `lib/pdf-text.ts` | `parsePdfText(buf)` — PDF **文本**提取路由:优先 `@firecrawl/pdf-inspector`(预编译 napi-rs, layout-aware markdown — 标题层级 + 多栏阅读顺序), 失败/平台不支持(Intel Mac/WinARM 无预编译)回退 `pdf-parse`;`LOOKATSTUDY_NO_PDF_INSPECTOR=1` 强制回退;双出口统一过 `normalizeRadicals`(2026-08-23:pdf-inspector 对中文 PDF 输出康熙部首区字形 U+2F00-2FDF,"手"变"⼿"——检索/画线/朗读全断,逐字符 NFKC 归一;live-test-pdf-corpus 真样本核查)。**已知局限:纯文本层不解码数学公式**——密集页走下一行 vision 转写 |
| PDF math vision | `services/pdf-math-vision.ts` + `pdf-page-image.ts` + `pure/math-dense.ts` | v0.20 PDF 公式密集页 vision 转写(BYOK, flag `flag_math_vision` 默认 off):`mathDensePageIndexes` 纯函数双信号检测(数学字形密度≥6/千字 或 符号汤行≥20%;×÷ 是 WinAnsi 里唯二能穿过 pdfjs 提取的运算符,± 会被换成 –)→ `openPdfPages` 整页渲染(@napi-rs/canvas 预编译 napi + pdfjs,`globalThis.Path2D` 胶水必须在 import pdfjs 前补;standardFontDataUrl 双环境候选)→ 视觉模型按页转 LaTeX(`generateTextWithTimeout` messages 模式,sha256 缓存 FIFO 120)。三层门控不满足/单页失败/平台无预编译一律回退文本层并留进度消息;文件夹导入(scanner `parsePdf` 注入)与 arXiv(`fetchArxivMarkdown` opts.parsePdf)两入口接线 |
| PDF renderer | `lib/pdf-renderer.ts` | pdfjs-dist 封装:**内嵌图片提取**(纯 JS PNG 编码,无 canvas 依赖);`classifyPdfPageByTextRatio` 判断纯文字/纯图片/混合。文字提取已移至 `lib/pdf-text.ts`,本文件现仅图片 |
| PPTX parser | `lib/pptx-parser.ts` | officeparser AST → `{markdown, images}`;每 slide 一个 `##`(讲者备注非标题随 slide), **表格节点 → GFM markdown 表格进正文(2026-08-23,真 PowerPoint fixtures 驱动:此前 table 节点整层被忽略表格文字全丢;竖线转义/全空表整张跳过/表不当标题)**, 现有导入管线自动每 slide 一节课。内嵌图片复用 pdf_page source(避 schema CHECK 迁移)。仅 `.pptx` |
| Notebook parser | `services/pure/notebook-parser.ts` | Jupyter `.ipynb` JSON 解析:markdown cell 原文 + code cell → ```代码块 + output 图片提取(base64);`inferLanguage` 从 kernelspec 推断语言 |
| RST parser | `services/pure/rst-parser.ts` | reStructuredText → markdown:标题下划线/code-block/image/note admonition/行内角色 |
| RMD parser | `services/pure/rmd-parser.ts` | R Markdown → markdown:剥 YAML front matter + ```{r} chunk 归一化 |
| Org parser | `services/pure/org-parser.ts` | Org-mode → markdown:标题/SRC 块/链接/粗体斜体/元数据剥除 |
| AsciiDoc parser | `services/pure/adoc-parser.ts` | AsciiDoc → markdown:标题/source 块/image/link/粗体斜体 |
| Translation | `services/translation-service.ts` | `content_node_translations` CRUD — persist/read per-locale title/content; `getCourseLanguages`; `getCourseTitleTranslations` |
| Language pref | `services/lang-pref.ts` | `pref_lang` setting read/write + system locale detection + `resolveImportLang` (pref + sourceLang → import language) |
| i18n | `src/renderer/lib/i18n.ts` | zh-CN / en dictionary + reactive `useLang()` (useSyncExternalStore, no reload on switch) + `translate()` for non-component contexts. **首启跟随系统 locale**(`localeToUiLang` in `shared/locales.ts`:zh 变体→zh-CN,其余→en——AppImage 目录收录前提 PR #9039;显式选择存 localStorage 永不覆盖,垃圾值回落推导,无 DOM 的 Node import 路径保持 zh-CN) |
| Celebration bus | `src/renderer/lib/celebration.ts` + `components/CelebrationLayer.tsx` | `celebrate(kind)` event bus + 根级 canvas 粒子层;7 高光时刻统一渲染(correct/wrong/unlock/mastery/streak/energy-full/exam-pass);reduced-motion a11y 双轨(默认粒子爆发,reduced 静态图标淡入) |
| State emitter | `src/main/lib/state-emitter.ts` | main→renderer `state:changed` 推送(xp/streak/mastery 变化);修能量条运行时不动 bug;service 内 fire-and-forget,测试时 noop(同 markDirty 模式) |
| Code highlight | `src/renderer/lib/lazy-shiki.ts` + `components/CodeBlock.tsx` | shiki 语法高亮懒加载单例(v0.21):纯 JS 正则引擎(零 WASM 不碰 CSP)+ GitHub 亮/暗双主题;**双主题零闪烁**=HTML 内联暗色 + `--shiki-light` 变量,`html.light` 时 CSS 翻转(index.css `.md-shiki` 块)不重跑高亮;精选 35 门语言独立 chunk,别名归一(js/py/sh/yml…),未知语言回退 null→纯文本。**陷阱:`loadLanguage` 是 async,必须 await**——注册走微任务链,不等待则紧随的 codeToHtml 抢在注册前查询(实测静默 null)。三出口:讲解区+对话流(共享 CodeBlock,`md-shiki` dangerouslySetInnerHTML)+ 代码逐段讲解(`highlightLines` 逐行 token,固定深底面板单主题)。信任模型同 KaTeX:渲染层生成、输入永远是已净化文本、输出自带转义,**不经 rehype-sanitize**(schema 零改动)。verify-shiki 守转义红线/别名/确定性/接线。CodeBlock 双职:普通围栏 shiki 高亮,```mermaid 围栏=模型跳过 draw_diagram 时的渲染兜底(`mermaid-fence.ts` 判定→懒加载 MermaidArtifact,主束零污染,verify-mermaid-fence 守) |
| Concept map layout | `src/renderer/lib/cmap-elk-layout.ts` + `components/artifacts/ConceptMapArtifact.tsx` | 概念图 v2(v0.21,替代 v0.12 径向纯函数):elkjs Eclipse Layout Kernel 懒加载 chunk(动态 import,失败保占位不炸卡)——复合分组(可选 groups 字段,缺省 `clusterByAdjacency` 兜底聚类)+ 正交路由 + 组容器标题栏;**elkjs 陷阱:`hierarchyHandling: INCLUDE_CHILDREN` 把全部边 hoist 到根 edges 数组、`container` 字段声明坐标系**,flattenElkResult 用 containerOff 映射还原组内边绝对坐标(按树位置加偏移会把组内边整体错位)。皮肤=draw.io 词汇:同色系浅填充深描边五色色板(--cm-c0..c4 CSS 变量,暗色明度反转)+ 组容器低透明度 tint/标题栏条带(暗 .42/亮 .55)+ 边标签胶囊白晕;hub=最大度数节点加粗放大。verify-artifact-cmap-v2 守确定性/零重叠/组包含/**边端点贴节点边界**/边界防御(自环/悬空边跳过) |
| Mermaid theming | `src/renderer/lib/lazy-mermaid.ts` | mermaid `theme:"base"` + `themeVariables` 实时读 CSS 设计 token(暗/亮自适应);theme-changed 清初始化缓存,MermaidArtifact 监听同事件重渲染在场图卡。v0.21 ELK 布局:`loadMermaid` 注册 `@mermaid-js/layout-elk`(该包发布件**内联 elkjs 0.9.3** 644KB gzip 懒 chunk,与概念图 elkjs 0.12 无法去重,已知情接受双份);`renderMermaid` 喂 mermaid 前把 flowchart/graph 前缀改写为 `flowchart-elk`(`mermaid-elk-rewrite.ts` 纯函数)——**出题提示词与修复回路零改动**,只有渲染层改写;未注册 ELK 时 mermaid 静默退 dagre 并 console.warn(ui-test 用该 warn 做 ELK 生效哨兵) |
| Diagram repair | `services/agent/diagram-repair-service.ts` + `artifact:repairMermaid` IPC | v0.20.1 mermaid 语法自动修复(archify 思想:验证回执→带错定点修→限轮数):MermaidArtifact 渲染失败 → 带解析错误 IPC 回主进程 → LLM 修复(fast 档,buildImportModel+看门狗)→ 重渲。只对**原始**代码触发一轮(修复稿再败不循环),修复稿渲染成功才进 sessionStorage 缓存;LLM 失败 ok:false 不抛,守源码 fallback。draw_diagram 描述同步加图类型选型指南 + 标签引号规则(中文/括号 label 必须引号包裹,裸括号是渲染失败首因) |
| Map physics | `src/renderer/lib/mapPhysics.ts` | 左栏物理地图(Matter.js 0.19):真实重力场+球浮力(彩旗串悬垂链);绳=粒子链(受拉弹力/松弛垂坠);天气驱动环境(风/阵风/雨滴冲击/雪载增重/雾阻尼,weatherPhysFor);顺序=绳链(路牌绳结→球→…→紫考试球,更沉;考试球另系一条绳到下段路牌上缘,整图成连续链,挂点 x 按 section id 确定性随机);无弹簧回位自由摆布;锁定球=static 刚体(不可拖,解锁重建岛"苏醒");碰撞=squash+脉冲环(命中点用碰撞支撑点)+天气耦合;视口外岛冻结;reduced-motion 回退静态 |
| Motion infra | `src/renderer/lib/usePrefersReducedMotion.ts` | a11y reduced-motion 响应式 hook(useSyncExternalStore on matchMedia);动效预设直连 `motion/react`(旧 motion-presets.ts 零引用已删,2026-11-11 审计) |

Key renderer hooks: `useChatStream` (parts-based chat routed per-thread via `stream-buckets.ts` — async sessions, background streaming, pure `accumulatePart`),
`useThreads` (node-bound thread CRUD + soft-delete undo), `useCanvas` (canvas
item CRUD), `useFontSize` (3-tier A-/A+), `useLang` (reactive i18n subscription),
`useFocusTrap` (drawer/modal focus-trap + restore for a11y),
`usePrefersReducedMotion` (a11y 双轨:响应式检测系统减少动效偏好,所有动效分支入口),
`useSpeechMouth` (伴学伙伴口型:rAF 读朗读 AnalyserNode→量化母音档,档变才重渲染)。

## Verification discipline

- **Tests live in `scripts/verify-*.mjs`** (134 suites) — run via `tsx`, import real TS source.
- **Live tests in `scripts/live-test/`** — call real LLM, need API key, gate with `Z_AI_API_KEY` env or opencode config. `readApiKey` is unified in `_load-env.mjs`; `verify-live-test-smoke.mjs` does static checks (no key needed) to catch path/import rot.
- **Closed-loop required:** after writing a feature + its test, prove the test catches regressions by temporarily breaking the source.
- **Adversarial testing:** test edge cases (empty/NaN/huge/special-char inputs) — see `verify-xp.mjs` and `verify-export.mjs` for patterns.
- **Tests that import `schema.sql?raw`**: tsx can't resolve `?raw` — services that transitively import schema via `srs.ts` must use static imports in production, but the import chain must not reach `schema.ts` from verify scripts that don't use the DB.
- **React 19 StrictMode double-invokes state updaters.** Any accumulator over a stream must be a pure function (return new arrays/objects, never `x += y` mutation). `verify-stream-parts.mjs` has the T1b regression test — keep it.

## UI/UX polish audit & backlog (feat/ui-polish, 2026-12-19)

VERIFICATION.md「Trigger → Diagnosis Pipeline」第 4–6 步的落盘:一张表管到底,状态随批次更新。
证据标记:**✔** = 逐行读码或实机量测核过;**◇** = 隔离评审子代理的报告(评审 A 设计评审 / 评审 B 检测器 / 批次验收评审员,三者互不可见、都不看代码)。
状态:✅ 已修(注明批次与守卫)/ 🔧 进行中 / ⏳ 排入批次 / ⏸ 待用户拍板 / ↩ 初判不成立已收回。
基线:impeccable 评审 **25/40**(P0=2 P1=3 P2=3 P3=1;快照在 `.impeccable/critique/2026-12-19T01-40-33Z__src-renderer-app-tsx.md`,git 排除区)。

### 缺口清单

| 级别 | 问题 | 证据 | 状态 |
|---|---|---|---|
| P0 | 会话标签页是不可聚焦的 `div`(键盘只能靠 Ctrl+Tab) | `ThreadSwitcher.tsx` ✔ | ✅ 批次 1(verify-ui-polish T1 + ui-test 真键盘事件) |
| P1 | 全局焦点环给元素写死 `border-radius: 4px`(未分层,压过所有 Tailwind 圆角) | `index.css` ✔;ui-test 圆角探针 `9999px → 4px` | ✅ 批次 1(T2) |
| P1 | 暗色主题下 `--exam-locked-mix` 未定义,锁定考试球背景整条失效 | `index.css` ✔;评审员核暗色截图「改前幽灵球 → 改后实心石色」 | ✅ 批次 1(T3) |
| P1 | 8 处裸 `behavior: "smooth"` 绕过 reduced-motion(Chromium 不替 JS 滚动降级) | `highlightText.ts` 等 ✔;Electron 44 实测 | ✅ 批次 1(T4;ui-test 真朗读实证:reduce 下跟句滚动每次 1 个 scroll 事件) |
| P1 | 3 个输入框 `focus:outline-none` 且无替代焦点指示 | `ChatComposer/CommandPalette/VoicePanel` ✔ | ✅ 批次 1(T7) |
| P1 | 流式对话区无 `role="log"`/`aria-live` | `ChatStream.tsx` ◇→✔ | ✅ 批次 1(T8) |
| P1 | 复习自评失败被 `catch {}` 静默吞掉 | `ReviewPanel.tsx` ✔ | ✅ 批次 1(T5;只有源级锁,无 GUI 断言) |
| P1 | 工具调用失败把原始错误串当正文裸渲染(评审 A 的 P0) | `ChatStream.tsx` ✔ ◇ | ✅ 批次 1(T6;手动「再试一次」入口未做) |
| P1 | 触屏目标 <44px:会话齿轮 16 / 新建 24 / Toast 关闭 24 / 标题栏 28–36 / 地图药丸 22 / 图卡缩放钮 24 / 设置药丸高 39 | 粗指针对照量测 ✔:改前 11 个目标全部 <44;改后 5 档视口 × 清单内全部在场目标 ≥44(读数口径经标定块自证:素盒读数 = 真实宽 + 0.984) | ✅ 批次 2(T13–T16;ui-test 用 CDP 触摸仿真做真渲染断言。中途一版把齿轮做成盒子长到 44,标签条随之膨胀把「+」挤出屏——量测抓到后改走伪元素外扩,T13 锁死) |
| P1 | 触屏上「悬浮才出现」的控件不可见:`pointer-coarse:` 变体从未定义(死类)——会话齿轮 / 代码块「复制」/ 课程卡导出删除 | 构建产物零条对应规则 ✔;改后粗指针截图 ✔ | ✅ 批次 2(`tailwind.config.ts` 定义变体;ui-test 粗指针下实测齿轮 / 复制钮 opacity=1) |
| P1 | 触屏上「新建会话 +」被标签条滚出可视区(390 宽 x≈632、1600 宽 x≈938);栏宽手柄 44px 命中带盖住两侧顶行靠分界的各 22px | 主构建对照量测 ✔(非本分支引入) | ✅ 批次 2(「+」sticky 钉在标签行右端;手柄命中带从顶行之下开始) |
| P1 | 末位会话标签的齿轮紧挨「+」:两枚 `.touch-hit` 中心只隔 36.5px,「+」压掉齿轮右缘 7.45px(命中宽 36×44) | 单会话态 ui-test ✔(只影响末位标签,多标签量测抓不到) | ✅ 批次 2(末位标签右衬 22px,中心距 47.5px;T13 源级 + ui-test 命中区断言) |
| P1 | 单栏档伴学生物栖在标题栏头像与设置齿轮之间:两钮命中区被压到 23–42px(隐藏伴学后都是 44) | 改后量测两趟 ✔(伴学在场 / 隐藏) | ⏸ 并入下方「伴学遮挡」待拍板项 |
| P1 | Toast 容器视口顶部居中,任何 T1/T2 宽度都压会话标签行与右栏标签栏(评审 A 的 P0) | 实测矩形 ✔:T1 toast [562,60,1038,121] ∩ 会话标签行 [306,62,882,108] ∩ 右栏标签栏 [888,62,1600,123] | ⏳ 批次 3 |
| P1 | 设置抽屉 3 个内联弹窗与附件灯箱无焦点陷阱;命令面板 / ContextMeter 弹层等不响应 Esc | `SettingsView.tsx` ◇;命令面板 Esc 实机确认 ✔ | ⏳ 批次 4 |
| P1 | 伴学栖落遮挡功能 UI:等级章 / 连胜 chip / 分段胶囊 / 聊天正文行 / 手机档头部导航图标 | ◇(评审 A:12+ 张截图、三档位双主题一致)+ 上行量测 ✔ | ⏸ 待拍板(要动 `companion-flight` 避让障碍集与 1686 行字符串锁) |
| P1 | 头部游戏化读数不可解:「⚡0」与「860 总经验」无标签、「🔥6 ◯2」的冻结数无解释、「自动/~2.9k」无单位 | ◇(评审 A) | ⏳ backlog(文案 + tooltip,可并入批次 5) |
| P1 | 品牌按钮白字 on `#58cc02` = 2.1:1(连大字号 3:1 也不达) | ◇(评审 B 检测器,五个状态都有) | ⏸ 待拍板(调色板层面的决定) |
| P2 | 颜色令牌 `-rgb` 与 oklch 源对不上(同一个 token 在 Tailwind 工具类与 CSS 渐变里是两种颜色) | 64 对令牌 canvas 逐个光栅化 ✔ | ✅ 批次 1(T11;hex 回退层 12 对越界令牌与实渲不一致 ⏸) |
| P2 | 对话流内图卡默认 100% 缩放,宽图被裁且需横向滚动 | `MermaidArtifact.tsx` ✔ + README 截图 | ⏳ 批次 3 |
| P2 | 右栏「课时」kicker + 标题 + 正文 H1 同文重复(kicker 是设计底线禁用项) | `NotebookPanel.tsx` ✔ ◇ | ⏳ 批次 3 |
| P2 | 字形充当图标(`✕` 关闭钮、`★` 考试星、`✅ 已保存`)、重复 className | `App.tsx` 等 ✔ | ✅ 批次 1(T9/T10;测验/练习反馈文案内的 ✅/❌ 与 `review.selfrated` 的 ✓ ⏸) |
| P2 | 浅色主题成片低对比文字:切换器 3.7:1、复习徽章 3.3:1、球下标签 3.4:1、输入占位符 4.2:1 | ◇(评审 B) | ⏳ 批次 3(只压深 `html.light` 的文字令牌,不动品牌色面) |
| P2 | 导入面板文字压天空低对比、手机档云朵盖在按钮之上 | README 截图 + ◇ | ⏳ 批次 3 |
| P2 | 复习抽屉:主操作「交错复习」用中性灰;有到期项时到期区应为主行动;0% 行进度条被隐藏 | ◇(评审 A) | ⏳ 批次 3 |
| P2 | 浏览器表面未主题化(无 `::selection`、滚动条只有 webkit 分支);字号在 effect 里才生效,启动 16→17px 跳一下 | `index.css` / `useFontSize.ts` ✔ | ⏳ 批次 5 |
| P2 | z 层级无刻度且两处倒挂:Toast(100) 盖 ConfirmCard(60);下一课边界卡(40) 被抽屉(50) 盖 | `Toast.tsx` ✔ | ⏳ 批次 5 |
| P2 | 状态缺失:黑板画布 `Suspense fallback={null}`、模型管理列表无 loading/empty/error、全应用零骨架屏 | `NotebookPanel.tsx` ◇ | ⏳ 批次 4 |
| P2 | 输入框集群约 10 个可见交互元素(风格 3 + 巩固 4 + 🎤📎 + 自动 + 上下文 + 发送) | ◇(评审 A 认知负荷) | ⏸ 待拍板(交互改版) |
| P2 | 手机档细节:头部分段切换器文字被上缘裁;讲解表格首列一字一行 | ◇(评审 A) | ⏳ backlog(表格 <920px 降级为堆叠卡) |
| P2 | 个人资料「我声明的」空态只有一个「…」 | ◇(评审员) | ⏳ 批次 4(空态) |
| P2 | 设置页其余小控件(开关、下拉、行内小按钮)在粗指针下仍 <44(本批只覆盖清单内目标与药丸组) | `SettingsView.tsx` ✔(未逐个量) | ⏳ backlog(逐控件过一遍) |
| P3 | 死代码/漂移:5 个零引用 keyframes、`"DIN Round"` 无 @font-face、`.lesson-bubble-available` 拆两块、零引用阴影类与令牌 | `index.css` / `tailwind.config.ts` ✔ | ⏳ 批次 5 |
| P3 | 英文态文案:巩固胶囊中英混排、"2 review(s) due today"、设置英文 "Vision: main model can't…" 破碎 | ◇ | ⏳ backlog(i18n) |
| P3 | 默认课正文 `**教学人设 (soul) **` 闭合星号前多一个空格,粗体没生效 | ◇(评审员,前后截图同现) | ⏳ backlog(内容) |
| P3 | 地图课时名双重显示(白气泡 + 绿胶囊同文) | ◇(评审 A) | ⏸(A2 保留区) |
| ↩ | 初判不成立、已收回:朗读/头像/搜索是 lucide 图标非 emoji;"A- 偏灰"是大小字号的有意隐喻;3D 按钮光标 preflight 已设;交错复习是整宽中性按钮;「拖拽调整栏宽」提示无故出现 = **截图过程假象**(有头自动化窗口被物理鼠标路过,事件轨迹里是一条没有对应脚本动作的 trusted mousemove);「`padding-top: env(safe-area-inset-top)` 会在刘海屏吃掉标题栏内容行」= 不成立(头部内容自撑高,CDP 模拟 inset 实测行高不变) | ✔ | ↩ |

### 范围外(记录不处理)

营销官网 `site/index.html` 的 19 条检测器 finding(细边框 + 大模糊影、跑马灯、跳级标题等)不在本次应用界面精修范围;检测器对 3D 按钮硬底边、地图球状态光晕、全局过冲缓动、伴学程序化 SVG 的报告是产品文档明确保留的做法。

### VERIFICATION.md §8 填写状态(本次精修)

| 项 | 类别 | 状态 | 来源 |
|---|---|---|---|
| 8.1 系统入口 | auto-fill | 已填 | serve:`node dist/.serve-dev/server.cjs --web dist/renderer --data <dir> --port <n>`;桌面:`npm run dev:electron` |
| 8.2 测试基建 | auto-fill | 已填 | `npm run verify:core`(134 套)/ `npm run ui-test` / `npm run self-test`;断言框架 `node:assert/strict` |
| 8.3 Flag 机制 | auto-fill | 已填 | `FLAG_DEFAULTS` 只管 AI 行为;纯视觉打磨不加 flag(v0.5–v0.38 八次 UI 迭代先例) |
| 8.4 评审者设计 | must-ask | **未经用户显式确认** | 运行口径取自已批准的计划:隔离子代理只看验收标准 + 前后截图 + 断言 JSON,不看代码/diff;最终以用户实机复验为准。模型与数值阈值未单独确认,这里不代填 |
| 8.5 验收标准 | must-ask | 已确认 | 计划批准即确认(6 条正向 + 反向验收) |
| 8.7 评测工具链 | auto-fill | 已填 | 既有 verify 脚本即断言工具;impeccable 检测器只作评审输入,不进回归 |

## Design system

- **impeccable skill** is the design system authority. `PRODUCT.md` defines the register (**Playful Product**), color strategy (**Full Palette**: brand=progress / accent=interact / gold=mastery / warning=review / neutral), and key surfaces.
- **CSS tokens** in `src/renderer/index.css`: `btn-3d-*` (3D push-down buttons), `lesson-bubble-*` (4-state 3D bubbles), `surface-card`, elevation tokens (`shadow-elevated/card/pop` + `shadow-accent-soft/brand-soft`), animations (`bubble-pulse`, `streak-flame`, `typing-dot`, `msg-enter`, `toast-enter/exit`, `confirm-enter`).
- **Pane separation = surface depth tiers, no dividers** (v0.6). `bg-surface-rail` (left, deepest) / `bg-surface-0` (modals) / `bg-surface-1` (chat) / `bg-surface-2` (notebook, brightest). L step 0.04+ (Weber-Fechner: smaller is invisible on dark). Never add `border-r`/`border-l` between panes — adjust the L values instead. See PRODUCT.md "Pane separation".
- **6-tier semantic font scale** (v0.7): `text-caption/label/body/lead/title/hero`, all rem. Driven by `useFontSize` (html font-size 16/17/18px, A-/A+ in header). **Banned: `text-[10px]`, `text-[11px]`, `text-xs`** (0 remaining). Pick the semantic tier by role. See PRODUCT.md "6-tier semantic font scale".
- **Component primitives**: `ConfirmCard` (inline confirm, replaces ALL `confirm()` — never use native), `Toast` with `severity` prop (success/error/warning/info), `GlobalTooltip` (any `data-tooltip` element; desktop hover follows cursor, touch = long-press 500ms per Material spec; both viewport-clamped). Touch density: `pointer: coarse` media block in `index.css` lifts composer toolbar pills to ≥40px hit targets (fine pointers unchanged) — new touch UI must respect the 44px floor. Two utilities for that (ui-polish 批次 2, coarse-only, zero change on fine pointers): `.touch-hit` (transparent `::after` grows the hit area to 44 — for targets with a visible fill or free space around them; never changes layout) and `.touch-box` (`min-width/height: 44px` — for icon-only ghost buttons packed tightly together, where overlapping `::after`s would steal each other's taps). Inside a horizontally scrolling row (the thread switcher) only `.touch-hit` is allowed: `.touch-box` widened every tab by 27px and pushed the "+" off-screen. Pointer variants `pointer-coarse:` / `pointer-fine:` are defined in `tailwind.config.ts` (they were missing until 2026-12-19 — the three `pointer-coarse:opacity-100` usages were dead classes, so hover-revealed controls stayed invisible on phones). Two neighbouring `.touch-hit` targets need ≥44px centre-to-centre — where their `::after`s overlap the later one in DOM wins, so one of them silently loses hit width (the last thread tab's gear sat 36.5px from the "+" and measured 36×44; only the last tab is affected, so multi-tab measurements never saw it): its trailing padding is 22px under coarse pointers.
- **Button vocabulary**: `btn-3d-brand` = primary action everywhere (`btn-3d-blue` removed as orphan). `btn-3d-neutral` = secondary. `btn-icon-3d-brand`/`-warning` = circular 3D icon buttons (send/stop). Don't reintroduce raw `bg-brand`/`bg-neutral-200` buttons.
- **Brand colors** (Tailwind config): brand `#58cc02` (green), accent `#1cb0f6` (blue), gold `#ffc800`, warning `#ff4b4b` → orange `#ff7a00`.
- **Iconography**: unified on `lucide-react`. Emoji is reserved for skill-tree nodes and empty-state CTA cards only — do not reintroduce emoji in chrome, buttons, or copy. Tool-call status uses lucide `Wrench`/`XCircle`.
- **Theme**: **dual** (auto/light/dark) via `useTheme`. Dark default. Left rail (MapRail) locks dark via `map-rail-scope` (gamified scene, doesn't switch); middle/right panes + modals switch. Use ink/surface tokens for text/bg (not raw `neutral-X dark:neutral-Y` dual-writes).
- **i18n**: all user-facing strings use `translate("key")` from `lib/i18n.ts`.

## Gotchas (details in `dev-docs/BUILD-NOTES.md`)

1. **Main process is CJS.** Use the global `__dirname` directly — do **not** use `fileURLToPath(import.meta.url)` (breaks under vite-plugin-electron). Root `package.json` intentionally has no `"type": "module"`.
2. **vite-plugin-electron outDir must be absolute.** `vite.config.ts` sets `root: "src/renderer"`, so relative outDir resolves wrong. Always use `resolve(__dirname, "...")`.
3. **vite root must be absolute** (`resolve(__dirname, "src/renderer")`) — relative path causes `Failed to load /main.tsx` on Windows dual-drive mapping.
4. **GPU black screen on Windows.** `app.disableHardwareAcceleration()` in `src/main/index.ts` — required, not optional.
5. **vite must bind all interfaces on Windows.** `server: { host: true }` in `vite.config.ts` — otherwise vite binds `[::1]` and `wait-on` polling `127.0.0.1` never succeeds.
6. **sql.js is in-memory.** Mutations must call `markDirty()` (debounced 500ms save); `flushDb()` runs on `before-quit`. `sql.js` / `drizzle-orm/sql-js` / `electron` are rollup `external`.
7. **sql.js WASM lacks fts5 module.** RAG uses `LIKE` fallback, not FTS5.
8. **No native module compilation.** If a dep fails to build, switch to pure-JS.
9. **Electron stderr unreliable in headless.** Use `--self-test` / `--ui-test` and read JSON result files.
10. **HMR**: renderer changes (CSS/TSX) auto-reload. Main/preload changes need full restart.
11. **Seed versioning**: `SEED_VERSION` in `seed.ts` — bump to trigger seed course rebuild. 种子课程是 **LookatStudy 使用指南**(6 章 18 课，**中英双语**——原文 zh-CN + 内置 30 条 en 翻译，🌐 切换器开箱即可演示；内置为静态 `src/main/assets/seed-course.json`，离线、无网络、无 LLM，启动瞬时加载)。内容源码在 `scripts/build-guide-seed.mjs`(课程定义内联在脚本里)。要刷新:跑 `npx tsx scripts/build-guide-seed.mjs` 再 bump `SEED_VERSION`。灌入核心在 `seed-apply.ts`(db 注入式，verify-seed-bilingual.mjs 直测——seed.ts 引 db/index 的 `?raw` 链 tsx 进不去)。Never delete the DB to re-seed; it wipes custom providers.

## Docs to read before sensitive changes

**User-facing docs (tracked, at root):**
- `README.md` — project intro, install, quickstart
- `CHANGELOG.md` — what shipped when; the source of truth for "is feature X in?"
- `PRODUCT.md` — design system definition (register, color strategy, surfaces)
- `VERIFICATION.md` — red lines + supervisor-judge protocol

**Dev-process docs (gitignored, in `dev-docs/` — kept locally only):**
- `dev-docs/ARCHITECTURE.md` — design (Agent engine + Soul system + Propose/Apply + BKT + RAG)
- `dev-docs/ROADMAP.md` — milestone roadmap
- `dev-docs/BUILD-NOTES.md` — known environment/build pitfalls
- `dev-docs/PROMPT-LAYERS.md` — 对话提示词四层组装协议(基座/soul/课程上下文/学习者快照的职责边界与层间契约) + 基座三级分层(红线/行为/偏好)。改 base-prompt、教学策略档位或新增状态变更工具前必读
- `dev-docs/DESIGN-PLAN-v0.2.md` / `v0.3.md` / `v0.4-threads.md` — historical design plans. Read for intent, not current code state; the code has moved on.

## Project rules (repo hygiene)

These are the conventions every contributor (human or agent) follows. Treat
them as load-bearing, not optional.

### Directory layout

```
/                       user-facing docs only: README, AGENTS, PRODUCT, CHANGELOG, VERIFICATION,
                        LICENSE, CONTRIBUTING
/.github/workflows/     CI (ci.yml: lint+typecheck+verify:core+vite build+mobile bundle) + packaging
                        (package.yml: win/mac/linux matrix, android-build.yml: launcher APK + mobile zip,
                         workflow_dispatch or v* tag → Release)
/docs/                  user-facing assets (screenshots/ embedded by the READMEs; regenerate via npm run shots)
/dev-docs/              ★ gitignored ★ dev-process docs: ARCHITECTURE, BUILD-NOTES, ROADMAP,
                        DESIGN-PLAN-*.md — kept locally, NOT committed
/scripts/verify-*.mjs   deterministic test suites (tsx + node:assert)
/scripts/fixtures/      real-shape import fixtures: markdown fetched once from real arXiv paper + real web
                        article; verify-import-sources T8-T10 replays them through the full pipeline
/scripts/live-test/     LLM behavior tests (need API key)
/src/main/              Electron main process (CJS) — DB, services, IPC handlers
/src/preload/           contextBridge — the only renderer↔main path
/src/renderer/          React UI — never touches DB/files/keys directly
/shared/                types + shared channel/WS protocol shared across main + renderer
/android/               LookatStudy 手机引导器 APK(Termux 安装 + 一键一行安装 + 常用操作命令卡片
                        + Custom Tab;gradle 工程,termux.apk 构建时 fetch 不入库;见 android/README.md)
```

**The rule, stated once:** `docs/` (when it exists) and the root `.md` files are
the public face — what a user reads on GitHub. Everything about *how this is
built* (architecture decisions, build pitfalls, milestone planning, historical
design plans) lives in `dev-docs/` and is gitignored. If a doc would embarrass
you in a public release notes draft, it belongs in `dev-docs/`.

### CHANGELOG discipline

- **`CHANGELOG.md` is the source of truth for "what shipped when".** AGENTS.md
  describes the *current* system; CHANGELOG describes *history*. Update both
  when the system changes.
- Every user- or developer-visible change goes under `[Unreleased]` *before* the
  PR/commit lands, grouped under `Added` / `Changed` / `Removed` / `Fixed` /
  `Security`. Move it to a versioned section at release time.
- One bullet = one change. Fold pure-refactor / build-glue commits into a single
  internal line; do not pollute the log with them.
- Reference design docs when they exist: `(see dev-docs/DESIGN-PLAN-v0.2.md)`.

### Git hygiene

- **Commit messages** follow Conventional Commits (`feat:`, `fix:`, `chore:`,
  `docs:`, `polish:`, `test:`). Scope is encouraged: `fix(chatstream): …`.
  Imperative mood, lowercase first letter after the type, no trailing period.
- **Don't commit generated artifacts.** `.self-test-result.json`,
  `.ui-test-result.json`, `ui-screenshot.png`, `dist/`, `dist-electron/` are
  gitignored — leave them ignored.
- **Don't commit local-only files.** `.zcode/` (agent working state),
  `.zcode-reference/` (research notes referencing external projects),
  `dev-docs/` (architecture/build/roadmap/historical design plans), and
  `memory/` (per-developer agent memory) are gitignored. They are not project
  content and must never appear in a public release.
- **Open a worktree (not just a branch) before coding on any iteration.** The
  maintainer iterates on **multiple features in parallel sessions**. A bare
  `git checkout -b` is *not* enough isolation: all sessions share one working
  directory, so when session B checks out its branch it silently carries session
  A's uncommitted changes along — they drift onto the wrong branch. (This
  actually happened: soul-rename work done on `feat/soul-rename` got carried onto
  another session's `feature/ui-polish-token-a11y` when the branch was switched
  mid-session.) A **worktree** gives each branch its own working directory, so
  concurrent sessions never trample each other's tree. So: at the **start** of
  each iteration — `git worktree add -b feat/xxx ../LookatStudy-xxx` (sibling dir
  convention), `npm install` in it (a worktree has its own `node_modules`),
  *then* code. Trivial one-line fixes can go straight to `main`. If work already
  happened on `main` (you forgot), don't retroactively branch — commit to `main`
  and worktree-first next time.
- **`main` is merge-only — never iterate a feature on it.** The primary worktree
  (the repo dir itself) sits on `main`; it's where you merge feature branches in
  (`--no-ff`), not where you code them. Doing feature work directly on `main`
  defeats the whole point of the worktree rule (and `git worktree add`-ing a
  second tree for `main` is rejected by git anyway — `main` is already checked
  out in the primary worktree). Each iteration = one fresh branch + one worktree;
  don't pile features onto one branch or reuse an already-merged branch. Trivial
  one-line fixes are the sole exception — those may land on `main` directly.
- **Features ship on a branch and merge to `main` with `--no-ff`.** The merge
  commit summarizes the feature; the branch holds the granular history.
- **Never rewrite public history.** `main` is shared; if a commit is wrong,
  forward-fix it (`fix: …`) rather than force-pushing.

### Docs hygiene

- **Two tiers, strictly separated.**
  - **User-facing (tracked):** root `README/AGENTS/PRODUCT/CHANGELOG/VERIFICATION`
    + (optionally) `docs/` for anything a user reads. These ship in the public repo.
  - **Dev-process (gitignored, `dev-docs/`):** architecture decisions, build
    pitfalls, milestone roadmaps, historical design plans. Local only.
- **Root stays small.** Only README, AGENTS, PRODUCT, CHANGELOG, VERIFICATION,
  LICENSE, CONTRIBUTING, and build-config files live at root. Dev-process material goes in `dev-docs/`.
- **Historical plans stay historical.** When a design plan stops describing
  current code, leave it as-is in `dev-docs/` — don't quietly update it to match,
  that erases the decision trail.
- **AGENTS.md stays in sync with reality.** If you add a table, a service, a
  component, or a test suite, update the corresponding count/list here in the
  same PR. Stale AGENTS.md misleads the next agent that reads it.
