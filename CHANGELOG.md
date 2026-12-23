# Changelog

All notable changes to LookatStudy are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
once it reaches 1.0.0. Pre-1.0 versions are milestone-tagged and may break
persistence between bumps (the SQLite schema is migrated idempotently via
`runMigrations()`).

Entry conventions for contributors:
- Group changes under `Added` / `Changed` / `Removed` / `Fixed` / `Security`.
- One bullet = one user- or developer-visible change. Commits that only touch
  build glue or refactor internals can be folded into a single "internal" line.
- Reference the issue or design doc when relevant: `(see dev-docs/DESIGN-PLAN-v0.2.md)`.

## [v0.46.0] - 2026-12-23

### Fixed

- **窄屏(手机)上的「模型管理」窗口重做成全屏两级导航**(2026-12-23,作者在 360 宽的安卓 Chrome 上实测不可用):改前服务商列表是横向滚动条——总滚动宽 7090px≈19 屏、每个按钮 350px=整行宽,一屏只看得见 1 家,「新建自定义」在第 18 屏外;详情被挤到下方 356px 里还要内部滚动,键盘弹出后只剩 269px。病根 = 列表容器 `flex-row + overflow-x-auto` 配上带 `w-full shrink-0` 的行按钮。
  - **<768px(与 Tailwind `md` 断点同界)= 全屏页 + 列表 → 详情两级导航**:列表页 = 「正在使用」状态卡(点 = 进它的详情,新用户一眼知道该去哪填 key)+ 吸顶搜索 + 预设 / 自定义纵向列表(48px 行、状态点、使用中勾、「已配 key」行尾小字)+ 新建自定义;详情页 = `‹` 返回头 + Key / 模型两张卡片(输入、下拉、测试钮全宽 44px);新建自定义是独立全屏子页,保存后落到该服务商详情。
  - **逐级退**:Esc / 返回钮 / **安卓系统返回键**(web 模式接 `history.pushState` 守卫,Electron 零行为变化)都是「子页 → 列表 → 关窗」,不再一下关两层;返回后滚动位置与焦点落回原行;子页在场时底下的列表层 `inert`。
  - **桌面(≥768)双栏一行没动**:窄屏专属类不带前缀、桌面类一律带 `md:` 前缀还原;ui-test 拿改前录下的 1280 宽读数(弹窗 / 头部 / 搜索 / 列表 / Key 输入 / 模型选择 / 测试钮 / 新建钮)逐项对照。
  - **看图 tab 与「新建自定义」表单**在窄屏纵向堆叠(此前「名称+协议」「模型+密钥」并排,占位符被邻列挤到截断);设置抽屉里的语音自定义表单同样受益。
  - 子页进场转场走新动效令牌 `page-enter`(240ms,自右 28px 滑入),调用点带 `motion-safe:`,reduce-motion 下不播。
  - 守卫:新套件 `verify-mobile-usability`(13 条:导航状态机 / 返回键守卫纯函数直测 + 源级接线)+ ui-test 五条真 GUI 断言(窄屏列表 / 详情 / 逐级退 / 键盘场景 / 桌面基线对照);`verify:core` 134 → 135 套。
- **手机 web 模式的「学习服务无响应」自诊断**(2026-12-23,`feat/mobile-usability` 批次 A;作者真机复现的故障链收尾:Termux 被系统后台冻结时,产品此前零解释——WS「连得上、不回话」时调用静默挂 300s,断线也只单发重连一次(注释写「指数退避」,实现没有)):
  - **看门狗**(`api-web.ts` + `lib/serve-health.ts` 纯函数状态机,仅 web 模式):用轻量通道 `settings:has` 做 **3.5s 有界探活**;触发时机 = 回到前台 / 网络恢复 / WS 断开 / 调用超时 / 前台每 20s 轮询;失败按 **2s→4s→8s→15s** 退避重探(探活即重连,替掉旧的单发重连);恢复自动回 ok。健康变化广播 `lookatstudy-serve-health` 事件;Electron 桌面零成本(该模块不在执行路径)。
  - **`ServiceHealthBanner`**(仅 web 运行时挂载,`isWebRuntime()` 把门):服务无响应时顶部常驻「学习服务没有响应」+ **[唤醒 Termux]**(仅安卓,`intent://` 直跳)+ **[怎么永久解决]**(品牌指引表 `lib/android-bg-guide.ts`:vivo / 华为·荣耀 / 小米·红米·POCO / OPPO·realme·一加 / 三星 + 通用兜底,按 UA 预选、双语步骤、可切换;vivo 首位——真机实测 AOSP 忽略电池优化拦不住冻结,厂商私有「后台高耗电」才是决定性的)+ [重试];恢复自动消失,无需刷新。
  - **实测**(Playwright 对 serve 故障注入,两种故障形状):TCP 断死 → 横幅 **56ms** 出现、恢复 328ms;「只连不答」(TCP 保持、字节停 = 冻结的真实形状)→ 20s 轮询周期内(**22.4s**)检出、期间点重试不假恢复、解冻 92ms 恢复;健康服务 **100 次探活零误报**;恢复后操作无需刷新。
  - 守卫:`verify-mobile-usability` 13 → **17 条**(T14 看门狗状态机直测 / T15 品牌表与 UA 检测 / T16 接线:探活通道·触发时机·退避消费·双事件 / T17 横幅:`isWebRuntime` 把门·三出口·双语·永不触碰密钥字样)。
- **引导器 APK 学会分辨「没启动」和「被挂起」,后台放行从藏着的卡变成主屏状态行**(2026-12-23,批次 A 收尾;与网页横幅同一故障链——真机实测定谳 vivo 在 AOSP 忽略电池优化白名单里照样冻结,厂商「后台高耗电」才是决定性的):
  - **`WebUiActivity` 探活升级为两步三态**:旧版只做 TCP connect——冻结的进程由内核代答握手,连接照样成功,误判「可达」交给 Chrome 无限转圈。新版 TCP 2s 判「还没启动」;HTTP GET 2s 判「活着 / 被挂起」(TCP 通但读不到响应 = 正是冻结的形状)。挂起卡给三个出口:**回到 Termux**(一键拉起,点一下屏幕即唤醒)/ **允许后台运行**(BatteryGuide)/ **重试**;回到前台(`onResume`)自动重探——用户按指引唤醒后切回来就自己好了,不用手动找重试。
  - **`BatteryGuide`(新)**:「去放行」三路链 = Termux 定向豁免弹窗(`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`,清单补声明)→ **Termux 应用信息页**(`APPLICATION_DETAILS_SETTINGS` 直达包名,不再经系统电池列表)→ 系统电池优化列表;附厂商化一句话路径(vivo / 华为·荣耀 / 小米 / OPPO 系 / 三星 + 通用兜底)。**修一个真 bug**:`HelpActivity` 的兜底分支原来跳的是引导器**自己的**包(`package:$packageName`),用户被带去引导器的设置页而不是 Termux 的。
  - **主屏「后台运行权限」状态行**:绿点 = Termux 已在 AOSP 白名单,灰点 = 未放行,点击弹引导对话框(三路链 + 厂商路径)——引导器用户此前只有「常用操作」里一张深藏且指错包的卡。
  - **安装脚本第 6 步讲清楚**:系统弹窗只是 AOSP 层第一步,厂商开关才是决定性的;写明不放行的后果(切走后冻结 → 网页打不开/点了没反应)与症状。**README**「手机上也能跑」新增故障条目(冻结的解释 + 各品牌开关位置 + vivo 样例 + 插线用户一条 ADB 直达 Termux 应用信息页)。
  - **真机实测两雷(发布前在 vivo V2068A 上把整条链跑完才抓到,桌面/编译永远发现不了)**:①Termux 已进 AOSP 白名单时,定向豁免弹窗 `startActivity` **不抛错但系统不弹任何界面**——旧链只在异常时降级,用户点「去放行」永远停在无害的第一步;修 = 第 1 路加 `isIgnoring` 门控,已放行时直接落 **Termux 应用信息页**(真机复验:一键直达,「电量」入口就在页内)。②Custom Tab 会话在 vivo 上栈开了内容不跟(落到 about:blank),且 `launchUrl` 紧跟 `finish()` 的切换竞态会把浏览器启动整个取消退回主屏;改 = 标准 `ACTION_VIEW` 浏览器意图 + `finish()` 延迟 500ms,真机全链复验(引导器按钮 → 探活 → Chrome 打开真实应用)。失败 Toast 带每步异常 trace(用户可截图反馈)。
  - 守卫:`verify-mobile-usability` 17 → **20 条**(T18 引导器源码:三路链每路·厂商 when 真分支·主屏点击接线·探活三处超时·挂起卡出口调用点·清单权限·**第 1 路 isIgnoring 门控** / T19 安装脚本冻结后果文案 + `bash -n` / T20 README 故障条目与 ADB 命令);变异闭环全灭(接线守卫锚调用点,弱 includes 被注释/相邻行救活的教训与 A-web 批次同源);`./gradlew assembleRelease` 编译通过;真机三态实测(还没启动卡 ✓ / 活着→浏览器 ✓,挂起卡形状由桌面故障注入覆盖)。

## [v0.45.0] - 2026-12-20

### Added

- **设置页「外观」新增「界面字号」三档**(小 16px / 标准 17px / 大 18px;与标题栏 A-/A+ 同一真源 `useFontSize`,`aria-pressed` 标当前档):单栏档(手机)的标题栏没有 A-/A+,此前完全没有字号入口。ui-test 真点三档验证 html 基准字号随之变化、小档时标题栏 A- 禁用,并把档位恢复成进来时的值。

### Fixed

- **个人资料弹窗「我声明的」在未设置画像时永久卡骨架**(2026-12-20 收尾复评挖出的既有缺陷,v0.36 起):`profile:get` 对未设置画像返回 null(`宽容解析→null` 契约,注释里写着「渲染层兜底」),渲染层 `profile ? 表单 : 骨架` 的 falsy 判断把 null 当加载中——新用户从此入口永远到不了表单,6 秒采样 12 次骨架不退场、0 个输入框。修复 = 挂载点把 null 兜底成 `emptyProfile()`,apply 后的刷新位不再裸喂 `setProfile`;ui-test 新增真实 GUI 断言(清空 learner_profile → 开弹窗 → 表单必须出现、骨架必须退场),`verify-ui-polish` 84 → 85 条,逐条先证红(未修树恰好 1 红;源级变异 2 处 + GUI 定向一轮各恰好命中,逐字节复位),ui-test 119/119,门禁五项绿。

- **UI 精修·批次 5 浏览器表面与清理**(2026-12-20,`feat/ui-polish`;`verify-ui-polish` 源级 / 纯函数守卫 78 → 84 条、ui-test 真 GUI 断言 115 → 118 条,逐条先证红。覆盖:选区 / 光标 / 滚动条走主题令牌、启动不再跳字号、z 层级命名令牌化并修两处倒挂、单栏档通知胶囊让开左栏顶栏、模型管理筛空提示的文字色、死代码清理。源级变异:实现的 50 处逐一退回,49 处各自恰好命中对应断言、没有期望之外的红,另 1 处是「只在注释里写旧字样」的对照(保持绿,证明守卫不数注释)。GUI 定向变异两轮,都只打在边界卡共存这一条断言上:边界卡升到胶囊档 → 118 条里恰好 1 条红(命令面板开着按钮仍可点、模型弹层 2 行里 1 行被盖);边界卡与设置抽屉退回主分支数值 → 恰好 1 条红(抽屉开着按钮点不到)。最终树 ui-test 118/118,verify:core 134 套 / self-test / tsc×2 / oxlint 全绿。过程中自己踩的坑如实记:① **滚动条退步是读数量出来的,不是看代码看出来的**——第一版把标准属性 `scrollbar-width: thin` 写在根元素上,源级断言与门禁全绿;真渲染一量,Chromium 121+ 只要元素上两个标准属性之一不是 auto,该元素的 `::-webkit-scrollbar` 自定义样式就整段失效,所有内滚动条从 8px 圆角细条变成 15px 系统条(无头浏览器默认隐藏滚动条,第一轮读数全是 0,换了不隐藏滚动条的运行器才量到)。② **层级第一版也退步了**——边界卡直接升到胶囊档,前后截图一对才发现命令面板开着时它仍在面板之上、按钮照样可点,宽屏下还盖住模型弹层的供应商行,于是刻度从五档加到七档。③ 审计点名的「5 个零引用 keyframes」核对后全部在用,初判收回。)
  - **文本选区与输入光标跟随主题**:选区底色是品牌色的 30% 淡染,输入光标是品牌绿(浅色主题经令牌自动用深一档);此前选区是浏览器默认蓝、光标是近白色。
  - **滚动条**:Chromium 上仍是 8px 圆角细条(改前改后同值),颜色收进一个令牌 `--scrollbar-thumb`(暗色 = 边框色,浅色 = 18% 黑,与改前同值),旧写法与新写法共用;标准属性 `scrollbar-width` / `scrollbar-color` 只在不含 `::-webkit-scrollbar` 的内核里生效。**这条分支没有在任何非 Chromium 内核上实测过**(本机没有 Firefox / WebKit,只有源级守卫)。
  - **启动不再跳字号**:防闪脚本在还原主题类名的同一刻还原字号档(小 16 / 标准 17 / 大 18px,与标题栏 A-/A+ 同一存储键),内容出现的第一帧就是所选字号。6 倍 CPU 降速下各跑 3 次:改前 3 次都有 1 帧内容按默认字号显示,改后 0 帧。
  - **z 层级七档命名令牌**:左栏 40 / 抽屉 45 / 边界卡 48 / 弹层 50 / 胶囊 55 / 模态弹窗 60 / 全屏 70,组件里写 `z-[var(--z-*)]`,不再有数字 z 类。设置与复习抽屉从 50 挪到 45(与前后图层的相对顺序不变)。
  - **下一课边界卡看得到也点得到**:此前课时毕业卡片(层级 40)被设置抽屉的全视口根层(50)压住——卡片在,按钮点不到。现在卡片在抽屉之上、命令面板与输入框弹层之下:命令面板开着时面板盖住它;模型弹层盖在它上面(1600 / 1100 宽各量一次,弹层 2 行无一被卡片盖住)。
  - **通知胶囊不再盖住确认卡**:胶囊从 100 降到 55,确认卡 60。同屏实测(420 宽对话屏;两者自然位置不相交,把胶囊平移到与删除确认卡重叠后再量):改前重叠区 24 个采样点全是胶囊在上,改后全是确认卡在上。平移是脚本强加的,层叠关系是真的;其他宽度下按档位序处理是外推,没有逐宽度实测。
  - **单栏档地图视图里通知胶囊让开左栏顶栏**:胶囊锚点的顶行清单补上左栏顶栏。420 宽实测:改前胶囊纵向 59.5–102,压在 51–219.5 的「课程地图 / 导入课程」切换器行带上;改后落在 227.5–270。
  - **模型管理「没有匹配的 provider」提示**换成标准次级文字色:暗色实算对比度 5.56 → 7.26,亮色 6.01 → 8.45(两档都过 4.5,属于加强;上一批评审员指出偏弱)。
  - **死代码清理**:删掉 5 个零引用样式令牌(`--warning-glow` / `--warning-ring` / `--review-glow` / `--exam-locked-rgb` / `--ease-spring`)、2 个零引用阴影类(`.shadow-accent-soft` / `.shadow-brand-soft`)、字体栈里没有对应字体文件的 `"DIN Round"`;`.lesson-bubble-available` 两块定义合并为一块(呼吸动画保留)。**没有删任何动效关键帧**——审计点名的 5 个核对后全部在用;弹簧曲线也在用(3D 按钮回弹经 `ease-spring` 引用),死的只是 `--ease-spring` 这个变量。
  - **对话区错误横幅的边框此前从未生效**:用了一个未注册的颜色类名 `border-warning-tint-border`,改走令牌。
  - **测试自身的两处修补**(不是产品改动):命令面板断言从固定等 400ms 改成轮询(面板是懒加载 chunk,机器慢时 400ms 不够,出过假红);批次 5 新增的三条 GUI 断言放在整套最后——放在中间会被前后的用例改窗口尺寸 / 切视图打断。
  - **隔离评审(只给验收标准 + 前后截图 + 读数)**:首轮 7 条里 5 条达标、1 条限 Chromium 达标、1 条证据不足(「胶囊不盖确认卡」当时只有档位读数),结论可交付。按意见补量六处:胶囊与确认卡同屏、命令面板遮罩确实压暗卡片(按钮像素均值关 → 开恰为 60%)、伴学盖不住胶囊(三次运行 110 个采样点,关闭钮全部命中胶囊自己)、面板与设置抽屉同开、亮色主题整套补拍、两处读数口径澄清。评审员首轮的两条层级观感(「面板开着时卡片看着能点」「伴学压住胶囊」)经它复核原始记录后撤回。复核轮结论:**七条全部达标、交付前必改项为零**,余下五条是证据包措辞修订,已改。另记两条不属于本批的既有现象:下一课边界卡按视口居中,宽屏下压住右栏左下角一行;改前构建的一张截图顶部出现过一帧被裁的字样(按同序重跑未复现,未归因)。

- **UI 精修·批次 4 弹层与状态**(2026-12-19,`feat/ui-polish`;`verify-ui-polish` 源级 / 纯函数守卫 57 → 78 条、ui-test 真 GUI 断言 +11 条(全量 104 → 115,数字以各轮跑数为准),逐条先证红——主体五条:断言写完时产品代码未动,110 条里恰好 5 条红;追加五条(见下面两条子项):在「主体在场、追加修复不在场」的中间态上,115 条里恰好 5 条红。源级变异:实现的 31 处逐一退回,29 处各自恰好命中对应断言、没有期望之外的红;余下 2 处是如实记录的源级盲区(加载态里有没有骨架:标记都还在,只是渲染不出来或不显示——改由 GUI 断言守,同一个退回在 GUI 定向变异里真红了)。GUI 定向变异三轮:去掉「只有栈顶那一层响应」→ 3 条红(内联弹窗 / Shimeji 导入,外加一条以前提被破坏而连带变红的抽屉断言);去掉「被盖住就让位」并让三个弹层不接 Esc → 5 条红(四条新断言 + 一条既有的「模型管理 Esc 能关」);藏起加载骨架并去掉面板可聚焦 → 恰好 1 条红。每轮跑完文件逐字节复位。最终树 ui-test 115/115,verify:core 134 套 / self-test / tsc×2 / oxlint 全绿。过程中自己踩的坑如实记:① 迁移第一版把三个弹窗面板的 `className` / `data-testid` 挪成 Overlay 的属性,既有 `verify-shimeji` T16 的字面量锁(Shimeji 包列表面板上的 `max-h-[85dvh]` 与 testid)变红——反向验收不许既有断言变红,改成面板 JSX 原样留在调用处、由 Overlay 注入 dialog 属性,那条既有断言一个字没动;② 暂存的断言把个人资料窗口的裸省略号占位数写成 2,实现时发现第三区「AI 记住的」在开关状态读回之前也是同一个占位,实际 3 处,一并换成骨架、断言改成 3;③ 有一轮 ui-test 尾部连续四条超时,是我在它运行期间并行跑了几遍截图脚本造成的,零并行重跑后全绿——**ui-test 在跑的时候不要起别的浏览器**;④ 批次主体做完做验证时,实测出自己引入的回归:设置抽屉接上捕获阶段的 Esc 之后,叠在抽屉上、没走钩子的三个弹层收不到按键(见下面两条子项),提交前修掉——顺带量出模型管理的焦点陷阱从来没生效过;⑤ 变异闭环抓到一条我写得不够狠的源级断言(只删调用、留函数定义时不红),补狠后整套重跑;GUI 定向变异的预期我写错了两次(模型管理与向导在去掉栈顶检查后其实是绿的,「让位」规则单独就够;有一轮还漏算了一条既有断言会变红),另有三条断言共用一个错误变量导致连带判红——已把命令面板那一步拆开;⑥ GUI 变异脚本的复位步骤在变异态下加载即崩(变异表模块在加载期校验锚点),一轮跑完工作树停在变异态,靠起跑时的备份逐字节恢复后才继续,校验已挪出加载期):
  - **一次 Esc 只关最上层**:新增 `lib/useEscapeKey.ts`——捕获阶段挂在 `window` 上、拦在下层监听之前,模块级栈保证只有最后挂上的一层响应,焦点落在确认卡(`.confirm-card`)里时让位给确认卡自己的处理。
  - **设置抽屉的三个内联弹窗有了焦点陷阱**(自制包选择 / Shimeji 包选择 / 新建伴学):此前 `role=dialog` / `aria-modal` 挂在遮罩上,焦点却留在背后的抽屉里(改前实测:弹窗开着时按一次 Tab,焦点落到遮罩后面的卡片上)。现在迁到 `components/Overlay.tsx`(遮罩 + 面板,面板作为唯一子元素传入,Overlay 注入 `role` / `aria-modal` / `aria-label` / `tabIndex=-1` / 点击拦截):焦点进弹窗、Tab 在弹窗内回绕、Esc 只关弹窗、关闭后焦点回到打开它的那个控件;空列表没有任何可聚焦元素时焦点落在面板自身。
  - **没有会话时 Esc 也能关命令面板与设置抽屉**:App 的全局 Esc 写的是「有进行中的会话才响应」——刚开屏没选课时,命令面板(输入框旁一直画着「ESC」键提示)与设置抽屉都关不掉;有会话时同一次 Esc 会连同抽屉和正在流式输出的会话一起处理掉。现在两层各接 `useEscapeKey`:弹窗 → 抽屉逐层关,轮不到 App 的全局处理。
  - **附件灯箱补齐模态三件套**:`aria-modal`、焦点陷阱(关闭后焦点回到缩略图)、Esc 走同一个钩子;关闭钮标签从写死的英文 `close` 改走 i18n。
  - **骨架屏**:新增 `components/Skeleton.tsx`(`aria-hidden` + 呼吸动画,系统开了「减少动效」由全局守卫压成静态;`lines` 出多行占位)。黑板画布与笔记区产物的 `Suspense` 兜底、个人资料窗口三个区的加载占位(此前各是一个裸「…」,读屏会把省略号念出来)都换成骨架。
  - **模型管理三态**:加载中是照成品形状摆的骨架(此前是一个 60vh 高的空白壳);加载失败有可见的错误 + 重试——此前 `catch` 后直接当「已加载」,界面与「真的没有 provider」一模一样;只在一件数据都没拿到时才顶替界面,有过数据后的刷新失败保留旧数据。搜索对不上任何 provider 时有提示(此前什么都不渲染)。
  - **笔记标签页支持方向键**:← / → 在讲解 / 笔记 / 黑板之间移动并自动激活,到头回绕;Home / End 跳首尾;漫游 tabindex(只有当前标签在 Tab 序里),内容区 `aria-labelledby` 指向当前标签。真实按键六连按:讲解 → 笔记 → 黑板 →(回绕)讲解 →(← 回绕)黑板 → End 黑板 → Home 讲解。
  - **叠在设置抽屉上的另外三个弹层也各管各的 Esc**(批次主体做完做验证时实测出来的回归,提交前修掉):抽屉接上捕获阶段的 Esc 之后,叠在抽屉上、没走钩子的弹层就收不到按键了——模型管理(自带一个冒泡阶段的监听)变成「Esc 关掉抽屉、弹窗留着」,Shimeji 导入弹窗 / 自制伴学向导(本来就没有 Esc 处理)连抽屉一起没(改前实测:这两个按 Esc 没反应)。修法两层:① `useEscapeKey` 多一个参数,调用方把自己那一层的元素传进来;被没进栈的弹层整个盖住时让位(3×3 采样 `elementFromPoint`,全都不在自己身上才算)——按实际画在最前面的元素判,不看焦点,因为有的弹窗根本不把焦点移进来;② 三个弹层各自接入钩子,模型管理原手写的 `window` 冒泡监听拆掉。现在:模型管理 / Shimeji 导入 / 向导叠在抽屉上时,Esc 只关最上面那个,抽屉不动,焦点回到打开它的控件;盖在上面的弹层若自带 Esc 处理,按键先归它,它撤掉之后抽屉照常关。
  - **模型管理的焦点陷阱真的生效了**:它从来没工作过——挂载时渲染的是没有可聚焦元素的加载壳,面板自身也不可聚焦,焦点从没进过弹窗(改前实测:弹窗开着时焦点停在背后的卡片上,Tab 会跑到抽屉里)。三个面板(加载 / 失败 / 正常)补 `tabIndex={-1}`;`useFocusTrap` 在焦点落在容器自身时也按「到边界」处理(Shift+Tab 回绕到末项)。加载期间的骨架此前只有源级守卫,现在另有 GUI 断言(从点开卡片起记录加载期间出现过什么)。

- **UI 精修·批次 3b 版式碰撞与层级(下)+ 批次 3a 隔离评审的两条必改**(2026-12-19,`feat/ui-polish`;`verify-ui-polish` 源级 / 纯函数守卫 42 → 57 条、ui-test 真 GUI 断言 15 → 21 条,逐条先证红。七处实现(图卡适屏 / 图卡工具钮 / 左栏玻璃文字 / 导入面板底衬 / 复习抽屉 / 结算页对齐 / 导入面板触屏命中)一次退回改前形态跑一轮 ui-test:104 条里恰好 7 条红、97 条绿,红的正是七处各自对应的断言;还原后最终树 104/104。过程中自己踩的坑如实记:① 变异脚本的还原步骤——两条 CSS 规则被变异成同一个字符串,还原锚点各命中 2 次,脚本按「全中才写」整批拒写,五个文件停在变异态;锚点带上选择器前缀后还原,`sha1sum -c` 逐文件证明精确复位(未提交的工作没丢,只是带着变异);② 导入面板断言把输入框占位符(设计上允许 55% 白)并进了「正文至少 60% 白」那一组,恒差 0.05——是断言口径错,不是产品问题,改断言后重跑;③ 英文态会话标签折行在现码上不复现(已有 nowrap + truncate,README 那张截图是 v0.40 的),未改):
  - **对话流里的图卡默认适屏**:此前恒按 100% 显示,宽图被裁掉右半张、要横向滚动才看得到(同一张图在黑板 tab 本来就能适屏)。现在首帧按渲染区宽度算缩放(向下取整到 1%,下限 15%),放大 / 缩小照旧,重置钮回到适屏值。实测(1100 宽):图的自然宽 1358px、渲染区 662px → 46%,`scrollWidth = clientWidth` 无横向滚动;放大到 66% 后可横滚,重置回 46%。**不能用 `clientWidth` 量**:它含着滚动条的反馈环——宽度决定缩放,缩放决定高度,高度决定竖向滚动条出不出来,滚动条又回头改宽度;纯函数 `lib/diagram-fit.ts` 的网格模拟里 4620 组(宽, 高)有 27 组永远在两个状态间振荡。改为只用不依赖滚动条的输入(边框盒宽 − 边框和内边距、探针量出的经典滚动条宽 `lib/scrollbar-width.ts`、最大高度)一次判定会不会出竖向滚动条,`ResizeObserver` 盯边框盒。
  - **图卡工具钮在触屏上可见尺寸不再变大**(隔离评审员指出批次 3a 的漏网:缩放 / 放大钮用了「盒子长到 44」的那一档,带边框的按钮在手机上从 26 肉眼可见地长到 44):改走透明伪元素外扩——可见盒子细 / 粗指针下都是 25.5×25.5,粗指针下命中区 44×44,按钮间距拉到 20px 让四个命中区互不重叠(中心距 45.5–54)。
  - **左栏玻璃上的品牌绿文字在浅色主题下只有 4.38:1**(批次 3a 的遗留:浅色主题把 `text-brand` 当文字用时读深一档的 `brand-dark`,而 3a 已把玻璃面板里的语义色锁回暗色档,`.rail-glass` 里的 `text-brand` 却还跟着浅色规则走,两头都不讨好)。作用域内锁回品牌绿:地图标签(选中)4.38 → 6.78,导入标签 5.33,搜索 / 复习药丸 6.94 / 5.30,明暗两套同值。
  - **导入面板文字不再直接压在夜空上**:课程行与「导入新课程」虚线卡、导入表单各坐一层深色底衬(`.rail-sheet` 84% / `.rail-sheet-row` 78%,带模糊),按「月亮正压在文字下面」的最坏情形实算仍有 5.1:1 以上。T1 实测 14 段文字:改前浅色 11 段不足 4.5:1(课程名 1.4、仓库名 2.14、虚线卡 1.38、来源 tab 1.93–3.77、「导入」3.1),改后全部 6.8–9.7;余下两类是豁免项——悬浮才出现的「导出 / 删除」与禁用态的「导入」钮(2.68,WCAG 对禁用控件不设要求)。顺带把手机档的三个漏网目标补到 44px 命中区(课程行「导出 / 删除」38×19、来源 tab 高 35),可见尺寸不变;来源 tab 换行时行距加到 10px。
  - **复习抽屉层级**:有到期课时时候到区升为第一主行动(品牌色 3D 按钮、完整课名不截断、每课一颗),「交错复习」降为次级中性钮;没有到期课时时候到区不出现、交错复习仍是主行动。「我的课程进度」每一行都有进度条(此前只给「已经开始」的章节画,0% 的三行连空槽都没有)。
  - **考试结算页统一对齐轴**:标题与得分块左对齐、章节标题与题目行共用同一条左缘(此前标题区与按钮行居中、列表左对齐,一条页面两条轴),「重考 / 返回」靠右。ui-test 读数:四者左缘同为 331.5px。
  - **隔离评审后的跟进(同日)**:① 评审员按证据判「补算的对比度有 4 个会话标签不过线(暗色低到 2.86)」——复核确认那 4 个读数无效:标签行是横向滚动容器(宽 576、内容宽 1399),被裁掉的屏外标签的矩形落在右栏标签栏的位置上,「文字透明后截底色」截到的是右栏标签栏;只量在屏标签后浅色 5.35 / 暗色 4.90–11.67,全部过线。证据脚本已改成只量命中测试命中自身的元素。② 复核时顺着同一条思路(对比度随天空相位变化)连拍 14 秒,挖出一个真问题:**地图顶栏「复习」药丸**在有到期项时是橙色字压 20% 橙色染色底,底下只有 55% 的玻璃——月亮光晕飘到它背后时掉到 **3.49:1**(35 次采样 12 次不过线;此前单次读数 5.30 是在天空相位凑巧时量的)。现在药丸自己垫 88% 深色底、橙色只做 18% 淡染色(悬停 22%):光晕正压背后 5.35,连月亮圆面正压背后也有 4.9(悬停 4.6),`verify-ui-polish` T22 实算(含「78% 底衬 + 20% 染色不过线」这条,证明数值不是随手定的)。同排的「搜索」药丸与没有到期项时的「复习」药丸是 60% 白字直接压在玻璃上,云飘到背后实算 3.8:1(主构建单次实测 1.81)——同一手法垫底(`.rail-pill`),修后 35 次采样最小 6.95。③ 评审点名的三个证据缺口补齐:导入面板补 1600 宽整窗前后图(此前只有左栏裁切图)、触屏常显态的「导出 / 删除」补读数(7.29 / 7.30;主构建在触屏上它们根本不可见)、会话标签行补截图。跟进后的最终树:ui-test 104/104,verify:core 134 套 / self-test / tsc×2 / oxlint 全绿;新加的两条守卫过了变异闭环(修复五处逐一退回,每处恰好红 1 条,复位逐字节一致)。评审员顺带指出的「单栏档通知胶囊盖住左栏分段切换器」成立,记入待办,随浏览器表面那一批修。

- **UI 精修·批次 3a 版式碰撞与层级(上)**(2026-12-19,`feat/ui-polish`;`verify-ui-polish` 源级 / 纯函数守卫 32 → 42 条、ui-test 真 GUI 断言 12 → 15 条,逐条先证红。GUI 三条各用一轮「把实现退回改前形态」的 ui-test 跑证明:胶囊断言与右栏去重断言同轮红(96/98),浅色对比度断言另一轮红(97/98),胶囊「切栏后跟着重新落位」的半截第三轮红(97/98);还原后最终树 98/98。过程中自己踩的两个坑如实记:① 第一轮把浅色文字的 oklch 值改灰,GUI 断言纹丝不动——Tailwind 的 `text-ink-*` 吃的是 `-rgb` 通道,oklch 层只喂 CSS 渐变,改色要改对层;② 首版浅色 review 取了越出 sRGB 色域的 `oklch(0.50 0.17 45)`,既有的 `verify-theme` 双层同步断言抓到 hex 与换算不一致——越界色在两套对账里(降彩度映射 / 引擎实渲)会得到两个 hex,改成域内的 `oklch(0.50 0.14 45)` 两套一致。检测器复测(T1):浅色低对比 12 → 4,余下 4 条全是代码块语法着色(待拍板);暗色 4 → 2,余下两条都是白字压品牌绿(节点标签 2.5:1、品牌按钮 2.1:1,待拍板):
  - **Toast 锚定中栏**:此前容器钉在视口顶部居中(`top-14`),任何 T1/T2 宽度下都同时压住会话标签行与右栏笔记标签栏。现在量中栏矩形——水平居中于中栏,纵向落在「在场的顶行」(标题栏 / 会话标签行 / 笔记标签栏)之下;中栏不在场(单栏档的地图 / 笔记屏)退回视口居中;z 仍高于抽屉与确认卡。纯函数 `lib/toast-anchor.ts`。**胶囊存活期间逐帧重量**:首版只在窗口 resize / 按键 / 指针按下时重量,前后截图里发现 T2 下切走左栏后胶囊停在原位、压在右栏标签栏上——面板自身的布局变化没有任何窗口事件可听(切栏的那次指针按下还发生在布局变化之前)。ui-test 对应加了「胶囊存活期间点左栏开关 → 仍居中、仍不压两行」的半截(只在窗口事件上重量的实现:中栏中心从 546 挪到 240,胶囊留在 546)。
  - **右栏标题不再出现三次**:删掉「课时」kicker(设计底线禁用项);课文以与标题同文的 `# 标题` 开头时,面板自己的标题视觉隐藏(留在 DOM 里给读屏与既有 testid)。**正文 DOM 一个字不动**——朗读跟句与画线靠正文与合成侧原文逐字对齐。纯函数 `lib/heading-dup.ts`(跳 front matter / HTML 注释,认 ATX 与 Setext 标题,行内标记 / 实体 / 大小写归一)。ui-test 断言三读数:同文 → 异文 → 恢复后同文;异文样本没有天然的(种子里解锁的课时全是同文,锁住的球点不动),靠临时换正文造出来——不换正文时这一分支是空转。
  - **浅色主题的低对比文字清到 4.5:1 以上**(按 WCAG 相对亮度实算,不是肉眼):`--ink-muted` / `--ink-faint` 压深(输入占位符此前 4.2);会话标签行静止不透明度 0.7 → 0.8(暗)/ 0.85(浅)(未选中标签此前 4.0 / 3.4);`text-brand` 当文字用时在浅色下读 `brand-dark`(课程名等此前 3.8–4.55);标题栏 A-/A+ 从 Tailwind 调色板色改走令牌;右栏标签的数量角标换底色与字色;浅色 review 降到 L 0.50(标题栏连胜数字落在自己的 10% 色底上此前 4.25);标题栏「连胜冻结」枚数去掉 80% 透明度(名义 4.56,小号粗体数字的像素对比只有 4.2)。
  - **左栏深色玻璃面板在浅色模式下不再跟着变浅**:课程地图顶栏与课程搜索面板是深色玻璃,浅色主题的语义色落在上面只有 2.8–3.9:1。两处挂 `.rail-glass`,作用域内 brand / accent / gold / warning / review / exam 逐令牌锁回 `:root` 的暗色值(T19 两层逐条对账——首版 `--exam-ring` 手抄错一位透明度,是 `verify-theme` 抓到的)。
  - **批次 2 的两条后续**:① 触屏上「+」右侧露出 13px 被裁断的标签文字(隔离评审员在 420 宽看到;首次修法只盖住了按钮自身)——根因是 sticky 的吸附位在滚动容器的「内容缘」,行原有的 12px 右留白留在容器内,那一带照样滚着标签;留白挪到容器外,ui-test 加 `sliverRight` 读数。② 图卡「放大查看」「在 mermaid.live 打开」两个漏网目标补命中区(26×26 / 100×22 → 44),细指针尺寸不变(评审员指出量测材料里没有缩放钮,补量才发现)。

- **UI 精修·批次 2 触屏与移动 web**(2026-12-19,`feat/ui-polish`;`verify-ui-polish` 源级守卫 23 → 32 条、ui-test 真 GUI 断言 9 → 12 条,逐条先在未修代码上证红;改后 verify:core 134 套全绿、ui-test 95/95(kokoro 就绪时)。证据口径:无头浏览器在粗指针上下文(hasTouch + isMobile)里对每个目标从中心沿中线二分逼近命中边界,读数口径用已知尺寸的标定块自证(素盒读数 = 真实宽 + 0.984);改前清单内 11 个目标全部 <44,改后 5 档视口(1600 / 1100 / 390 / 420 / 600 宽)× 全部在场目标 ≥44):
  - **触屏命中区补到 44px,可见字形不变**:两种粗指针专属工具类——`.touch-hit`(透明伪元素外扩到 44,用于带底色或四周有净空的目标:Toast 关闭钮、标题栏头像、地图搜索 / 复习药丸、设置页药丸组、会话齿轮与「+」)与 `.touch-box`(盒子长到 44,用于 2–4px 间距成组的透明底图标钮:标题栏栏位开关 / A-/A+ / 设置齿轮、图卡缩放钮)。细指针下零变化。设置页药丸此前高 39px。
  - **触屏上「悬浮才出现」的控件其实一直看不见**:`pointer-coarse:` / `pointer-fine:` 这两个 Tailwind 变体本仓从未定义,`ThreadSwitcher` / `CodeBlock` / `MapRail` 里的 `pointer-coarse:opacity-100` 是死类(构建产物零条对应规则)——会话齿轮、代码块「复制」、课程卡「导出 / 删除」在手机上一直不可见。在 `tailwind.config.ts` 里把变体定义出来;ui-test 在触摸仿真下实测齿轮与复制钮 `opacity: 1`。
  - **触屏上「新建会话 +」点不到**:会话标签行是横向滚动容器、「+」排在标签条末尾,条一宽它就被滚出可视区(实测 390 宽下在 x≈632、1600 宽下在 x≈938——主分支同样,不是本分支引入)。粗指针下「+」`position: sticky` 钉在标签行右端(与标签行同色的不透明底),滚到条尾时回到自然位置。
  - **栏宽拖拽手柄的触屏命中带让出顶行**:44px 命中带通高,盖住了两侧顶行靠分界的各 22px(中栏会话行右端、右栏笔记标签栏左端的控件在这一带点不到)。粗指针下命中带从顶行之下开始。
  - **几个只在量测里现形的净空问题**:会话齿轮的 44px 伪元素被下一个标签的包裹层压掉 0.75px(标签包裹层右衬从 8.5px 换成 11.05px);**末位标签的齿轮命中宽只剩 36**——它与紧挨的「+」中心只隔 36.5px,放不下两个 44px,「+」压掉了齿轮右缘(只影响末位标签,多标签量测抓不到,单会话态 ui-test 抓到),末位标签右衬加到 22px;标题栏头像的伪元素压住设置齿轮左缘(头像右外边距 6px);标签行最小高度 3rem,伪元素不被滚动容器沿上下裁掉。
  - **刘海屏安全区**:`viewport-fit=cover` 早就在 meta 里,但从没有谁消费 inset。标题栏 `padding-top: env(safe-area-inset-top)`、中栏 `padding-bottom: env(safe-area-inset-bottom)`;桌面 inset 为 0,零变化。ui-test 用 CDP `Emulation.setSafeAreaInsetsOverride` 喂上 47 / 下 34:标题栏整体垫高 47(内容行高度不变)、输入卡上移 34,清零后逐像素复原。
  - 批次 1 的朗读跟句探针修一处潜在假红:原生平滑滚动标定前先把容器瞬时回到顶部(跟句结束时容器可能已停在底部,标定那一下无距离可滚 → 零事件)。
  - **量化后待拍板、未动**:单栏档伴学生物栖在标题栏头像与设置齿轮之间时,两钮命中区被压到 23–42px(隐藏伴学后都是 44)——并入「伴学遮挡」项。

- **UI 精修·批次 1 可访问性红线与缺陷**(2026-12-19,`feat/ui-polish`;新增 `scripts/verify-ui-polish.mjs` 源级守卫 23 条 + ui-test 真 GUI 断言 9 条,全部先在未修代码上证红——ui-test 在 HEAD 上跑:新 7 条全红、旧 82 条全绿,改后 89/89;另 2 条「减少动效 + 真朗读」及其对照只在本机 kokoro 就绪时产生,就绪时 92/92):
  - 会话标签页是真 `<button role="tab">` 了(此前是不可聚焦的 `div`,键盘用户只能靠 Ctrl+Tab):ARIA Tabs 漫游 tabindex——当前会话的标签是 Tab 序列里的停靠点,←/→(环绕)/Home/End 在标签间移动并自动激活,回车/空格选中;齿轮按钮与重命名输入框移到标签外侧(APG「带关闭钮的标签」同款 `role="presentation"` 包一层),interactive content 不再互嵌;重命名结束焦点回到标签;齿轮按钮的读屏标签带上会话名。
  - 全局焦点环不再给元素写死 `border-radius: 4px`:这条规则未分层,压过所有 Tailwind 圆角——键盘聚焦时圆角按钮瞬间变方角(ui-test 圆角探针实测 `9999px → 4px`)。
  - JS 平滑滚动尊重系统「减少动效」:新增 `lib/scroll-motion.ts`,8 处裸 `behavior: "smooth"`(朗读跟句居中 ×2、笔记溯源跳转 ×2、地图定位、代码讲解行、设置分节定位、消息高亮)全部经它降级。Electron 44 实测 Chromium **不会**替 JS 滚动做这个降级——reduce 下仍播约 800ms 动画(60ms→8px、250ms→876px、1500ms→1129px),CSS 侧的全局 0.01ms 守卫管不到这里。ui-test 另用 kokoro 真朗读实测(模拟 reduce):跟句滚动 3 次全是单次 scroll 事件的瞬时跳变,高亮按正文顺序逐句推进、每句起于句首;同一趟里原生平滑滚动标定连发 23 个事件(证明探针看得见动画),不模拟的对照趟跟句滚动逐帧连发。
  - 复习自评失败不再静默:`catch {}` → 卡内可见错误态(`role="alert"`)+「重试」按原档位重发;工具调用失败改友好摘要「{工具}没有成功」+ 原始错误折叠进可展开的 `<details>`(整枚药丸就是 `<details>`:图标 + 摘要 +「详情 ▾」整个首行都是 summary,点哪儿都能展开,原始错误串按列宽折行;此前整段报错 JSON 裸铺在对话流里,一行几百字符)。
  - 流式对话区 `role="log"` + `aria-live="polite"`(流式中 `aria-busy`,收尾后整条播报):读屏此前完全不播报导师回复。
  - 输入框补焦点指示:对话输入卡(`focus-within` 品牌色环)、命令面板搜索框、语音复查文本框——此前 `focus:outline-none` 且无替代,焦点只剩底色 5%→7% 的变化。
  - 暗色主题下 `--exam-locked-mix` 未定义(只在 `html.light` 有),锁定考试球的背景整条失效;补进 `:root`,并加守卫:暗色下生效的规则不得引用仅浅色主题定义的 CSS 变量。
  - 颜色令牌 `-rgb` 通道对齐引擎实渲:以 Electron 44 canvas 逐个光栅化 64 对令牌为地面真值——暗色层 12 对 + 左栏锁定层 2 对的 `-rgb` 是按 hex 回退值手填的,与 oklch 源的实际渲染不一致(同一个 token 在 Tailwind 工具类与 CSS 渐变里是两种颜色)。口径 = oklch 源的原始换算值(越界通道钳制;Chromium 对越界 oklch 不做降彩度映射)。`verify-ui-polish` T11 带换算函数自检,锚点即实渲值。
  - 字形不再充当图标(字体字形各平台长得不一样,读屏还会逐个播字符名):关闭钮 `✕` → lucide `X`(设置抽屉 / 复习抽屉 / 模型管理);地图考试星 `★` → lucide `Star`,整行给一句「考试 n/3 星」标签。
  - 重复 className 清理:同一变体写两个 `bg-*` 时前者是死类(Mermaid 图卡缩放钮 ×3、设置药丸、命令面板、会话菜单 ×2);删零引用 i18n 键 `settings.saved`(带 ✅ 的那条;在用的是 `settings.saved_text`)。
  - 既有守卫 `verify-speech-split` T12 同步:它守的是 `scrollTo` 自算居中(不依赖浏览器对超高元素的钳制),正则从含 `behavior: "smooth"` 字面量改到 `scrollToMotion(scroller, Math.max(0, target))`,意图不变。

## [0.44.0] - 2026-12-09

### Changed

- **模型供应商全量刷新(2026-12-09)**:19 家预设逐家以一手源核证(官方模型列表/定价页;z.ai coding /models 真端点实测;models.dev 与 OpenRouter 只做交叉核对),价格口径统一(美元端点取官方美元标价;人民币端点官方价 ÷6.69 折算参考;分时/分档计价取覆盖时段更长的档位)。各家的关键变化:
  - **下线/退役模型清除**:DeepSeek v4.1-flash→`deepseek-flash`(=V4.1-Flash-1017,旧名仍受理但已退役)、Kimi K2 系(12 月底全面下线)→K3 世代、豆包 Seed 2.0 Pro(官方标"即将下线")→Seed 2.1 全系、ERNIE 5.0→5.5 Flash/5.1、Mistral medium-3-5/large-2512(2027-04 退役)→Large 4/Small 4、Groq/Together 的 Llama 4(已从官方目录下架)→GPT-OSS/Qwen3.8/DeepSeek V4.1/K3.1 现役阵容、MiniMax M2.7(2026-11-18 下线)→M4/M3.1-Flash/M3 且**端点域名迁 api.minimax.chat→api.minimax.cn**。
  - **新旗舰收录**:GLM-5.4、deepseek-v4-pro、Kimi K3.1 Pro(-highspeed)、Qwen4-Max、GPT-6 世代、Claude Fable 5.2/Opus 5.5、Gemini 4 系、Grok 4.7。
  - **事实纠错**:GLM-5.3 上下文 1310720→官方 1M;阶跃预置失联(step-3.7-flash/3.5-flash id 已不在官方列表外的新世代)→step-5/3.7-flash/3.5-flash;OpenRouter 常驻精选按实时 /models(476 型)重选;硅基流动 DeepSeek-V4.1-Flash 官方 ¥2/¥8 但 models.dev 误标 free——策展价显式携带,verify T3b 以真实快照钉「策展价胜目录防假免费」。
  - **思考强度方言表跟世代更新**(shared/reasoning-effort.ts):GLM-5.4/5.3/5.3-Flash 强制思考(docs.z.ai"cannot be disabled")→ fast 档只发 reasoning_effort=low,不再给强制思考模型发 thinking.disabled(400 风险);火山方舟托管的 glm-5-4/glm-5-3-flash 同款门控(官方模型表标"不再支持禁用思考");Kimi K3 不支持 thinking 参数→顶层 reasoning_effort low/max;阶跃 enable_thinking 布尔→reasoning_effort low/high;MiniMax 新进表(thinking.type=disabled 会 400,reasoning_effort 调深度);**Anthropic 修复**:手动 extended thinking(budget_tokens)已废弃且 Claude 4.7+ 直接 400——现役模型思考自适应常开,fast/deep 改走 output_config.effort low/high(SDK 原生透传)。
  - models.dev 映射补 `stepfun`(该库 2026-12 新收录,329 家);目录快照重生成(17 家 723 型);verify-llm-presets/verify-model-catalog/verify-reasoning-effort 钉值同步 + 新增 GLM 强制思考门控/Kimi·阶跃·MiniMax effort/Anthropic effort 断言(变异验证闭环)。
  - 已存 `active_model` 指向退役 id 的用户需在模型选择器重选(无自动回退,保持"所见即所选")。

## [0.43.2] - 2026-11-30

### Fixed

- **Android 引导器升级必卸载根治(2026-11-14)**:CI 每次全新生成 debug 签名 → 签名次次不同,Android 拒绝覆盖安装,用户每次升级都要卸载重装;改用随仓库提交的固定 `launcher.keystore`(口令明文属设计——公开密钥零保密,换来任何环境构建产物同签名、永久可覆盖升级;gitleaks 指纹豁免入 `.gitleaksignore`);`versionCode` 改 CI 注入 `run_number` 单调递增(旧值恒 3),`versionName` 跟主版本。老用户需一次性卸载迁移到固定签名版。
- esbuild 幽灵依赖:`build-server.mjs`(静态 import)与 highlight-test(动态 import)此前靠 vite 传递依赖被提升到顶层才可用,删包重排 lockfile 后顶层消失即 CI 双红(Typecheck TS2307 + mobile-bundle ERR_MODULE_NOT_FOUND);显式声明 devDependency(0.25.12,与 vite 同源去重)。
- web(serve)模式令牌门提交后停在门上:旧版 `setWebToken` 存完即止,用户手输 token 后必须手动刷新才能进;现提交续接 boot(存 token → 装 web api → 渲染 App),4001 被拒仍回令牌门(verify-serve T7 守)。
- Windows 多选导入文件名错整条绝对路径:`pickContentFiles` 的路径分隔符正则漏了反斜杠(`/[/]/`,同文件另外两处均为 `/[\\/]/`),多选内容文件(音频多集等)的 fileName 变成 `D:\...\a.mp3` 全串;对齐为双分隔符。
- 本地语音模型删除确认文案渲染出字面键 `settings.speech.confirm_del`(zh/en 字典均无此键,`translate()` 回退返回原样);补齐双语词条。
- 无持久画线的旧聊天笔记点溯源跳转静默无效:App 只对有 mark 的笔记派发跳转,重试耗尽后放弃,而 ChatStream 的 `lookatstudy-highlight-message` 兜底监听(滚动到消息+ring 高亮)在等一个从不发生的派发;现重试耗尽后带 msgId 派发兜底事件,断线接回。
- `settings:set` 的 isSecret 标记口径(`endsWith("api_key")`)与 `settings:get` 遮蔽口径(`endsWith("_api_key")`)漂移——以 `api_key` 结尾但无下划线前缀的键会被标 secret 却能被明文读回;两处统一为 `_api_key`。
- 记忆固化 JSON 围栏剥离正则与仓内其余 9 处 LLM JSON 出口不同款(旧版大小写敏感、只认 `json` 标签);统一为 `(?:json)?` 可选标签 + 大小写不敏感。

### Changed

- 全仓审计清理(2026-11-29):① 死码移除——`ReviewPanel` 死组件(复习抽屉已由 App 内联实现,文件只留 SelfRatingCard)、`activatePack`/`textHistoryToV2`/`getActiveSpeechAnalyser`/`prefersReducedMotion` 四个零调用导出、5 块零引用死 CSS(`.md-walk-line`/`.map-header`×2/`.progress-ring-circle`/`.cp-bubble`/`.cp-shoulders`;`.env-*` 季节滤镜经动态类名核实为活,保留);② MapRail 三个有接口无消费的死 props(`view`/`onViewChange`/`streak`)连同 App 侧死状态链(裸数字键 1/2 切视图、视图 effect)移除;③ self-test/ui-test 的 `knownFail` 机制(全仓零 `knownFail: true`,种子早已离线化)删除;④ serve WS 帧解析的死 try/catch(`parseClientFrame` 纯返回 null 不抛)拉平;⑤ verify-db 旧 11 表硬编码名单改 20 表运行时冒烟断言(表/列平价静态守卫已在 §6);⑥ 冗余脚本 `build:electron`(与 `build` 逐字相同,全仓零引用)删除;⑦ 幽灵类型依赖 `unified`(math-plugins type-only import,此前靠 remark 传递依赖)显式进 devDependencies;⑧ 文档对齐——README.en 套件数 132→133/状态 v0.39.1→v0.43.1、README.md 状态 v0.43.0→v0.43.1、PRODUCT.md 色板 hex 对齐 index.css 真源(`#FA6E1D` 等)、schema.ts 头注释 7→20 表、termux-voice 工作流/构建脚本头注释的旧资产名改 `lookatstudy-termux-voice.tar.gz`(verify-termux-voice T1 同步收紧为只认真实资产名)、package.yml 头注释矩阵描述与实际矩阵对齐。(bus.ts 死监听/死 wrapper 清理因 G1 行为零 diff 冻结名单未随本批,见待办)

## [0.43.1] - 2026-11-11

### Changed

- **主进程入口瘦身手术(2026-11-11)**:`src/main/index.ts` 5179 → 325 行——self-test/ui-test/shots/test-highlight 四套测试脚手架(~4850 行)迁至 `src/main/dev-harness/` 独立模块,生产入口只留窗口生命周期 + init + flag 分发;`PROJECT_ROOT` 改显式传参(rollup chunk 平铺布局下 `__dirname` 推导不可靠);三个 ui-test 套件守卫(verify-dsh-import/verify-pane-resize/verify-pane-tiers)与 verify-note-highlight 的源级锚点随迁新文件。
- 移除零消费者的旧流式事件 `chat:token`/`chat:toolCall`/`chat:proposal` 及其回调链(AgentEvents 旧三回调、18 处内部调用点、两处发射端):渲染层自 v0.2 起只消费 parts 协议,旧事件每轮流式白发 IPC;verify-stream-parts T8 改为退役守卫防回潮。
- 重采样收口:`audio-file-decode` 的本地 `resampleTo16k` 副本(与 `@shared/resampleLinear` 逐行同算法)改为薄封装调用 shared 实现。
- 中文 locale 判断统一走 `shared/locales.isZhLocale`(agent-engine/vision-bridge/asr-tiers/asr-service 共 6 处内联 `startsWith("zh")` 收口,顺带补齐大小写不敏感;subtitle-parse 清两处恒真短路冗余)。

### Removed

- 全仓审计清理:零引用死代码 `local-import-service.ts` / `useDragPan.ts` / `motion-presets.ts`(verify-motion-infra T18 随之退役)/ `build-seed-json.mjs`(旧种子生成器,误跑会覆写现行种子);脚手架残留依赖 9 个(zustand/clsx/cva/tailwind-merge/react-query/MCP SDK/drizzle-kit/vite-plugin-electron-renderer/vitest)与必失败的 `npm run test`(仓内无 vitest 测试文件);`@types/pngjs` 归位 devDependencies;10 个已并入 main 的本地 feat 分支。
- 文档数字对齐现实:AGENTS.md 处理器表 126→141、verify 套件数 123→133、ui-test 断言数改为按分支浮动表述;README 套件数 132→133、状态 v0.39.1→v0.43.0;ci.yml 步骤标签 130→133。

## [0.43.0] - 2026-11-05

### Added

- dsh 插件两轮回流（2026-11-05 对照核查出的真增量；第三项「讲解栏 ch 度量阶梯」核查后不跟进——正文 80ch≈40 汉字/行的度量早已在内层 prose 落地，外层换 ch 阶梯对正文惰性、只把无自带帽的卡片面从 960px 无论证地收窄到 ~560px，已回滚并留判例守卫）：①朗读自动链加**终点档**——edge 熔断且本地模型未就绪时（此前=静默无声）自动改走系统语音（speechSynthesis）并常驻披露状态行，三路全灭时诚实报「朗读引擎全部失败」（讲解区吸顶行/对话流 toast，中英双语）；system 档仍不替换任何能用的引擎，显式选择语义不变（verify-system-tts T8 + verify-speech-tiers T6 熔断快路）。②输入框随内容自增长：双向自适应 + 40vh 封顶（封顶后内滚）+ 发送归位（纯函数 `composer-height`，verify-pane-tiers）

### Fixed

- 朗读「edge 死 + local 未就绪」此前是裸抛 → IPC reject → 渲染层静默停，UI 映射的 `edge-failed` 是从不生产的死枚举（failReason 永远到不了界面）；改为 typed 结构化回执 `edge-failed-local-missing`，熔断开门后不再发注定失败的 edge 请求（快路零合成调用）

## [0.42.0] - 2026-11-01

### Added

- 发版资产全平台补齐（P1+P2，Electron 可达范围内）：Windows x64/arm64 各出安装版+便携 zip；macOS 补 Intel x64 dmg（交叉构建，PDF 布局提取自动回退 pdf-parse）；Linux x64 补 rpm+tar.gz，arm64 在 x64 runner 交叉构建同出全四格式（electron-builder 的 fpm 只发 x86 预编译，arm 原生 runner 打不了 deb/rpm）；新增 `lookatstudy-web-vX.Y.Z.zip` 自托管束（server.cjs+web/，零依赖 node 直跑）与合并 `SHA256SUMS.txt`（等齐三个 tag 工作流资产后生成）。Windows arm64 交叉构建：canvas 有预编译，sherpa/pdf-inspector 无 → 本地语音/PDF 布局降级（在线功能不受影响）。freebsd/riscv64 无官方 Electron 发行，不追

### Fixed

- Termux 一行安装去掉 `pkg install curl`：预装 curl+libssl 是出厂自洽快照，主动升级在不稳网络下半升级出符号断裂（CANNOT LINK SSL_set_quic_tls_early_data_enabled 实测）——改为毫秒自检，预装 curl 直接用，已断裂才走修复分支（TUNA 源 + full-upgrade 拉齐），安装器内 upgrade 同步升为 full；断裂深入 libcurl 层连 apt 也起不来时，安装器守门诚实报错给出口（重装 Termux / wget + .deb + dpkg -i），不再让 `|| true` 吞成「node 装不上」的远端谜语；一行命令改先落临时文件再执行，两跳下载全败时收尾 echo 指引（旧 `(A || B) | bash` 形态双败 = 静默退出 0）
- checksums 生成加资产数对账：等待名单只锚定兄弟工作流末位资产，upload 参数重排/增删资产时会漏进 SHA256SUMS.txt——改为「下载文件数 == Release 非排除资产数」硬对账，不齐重拉（上限 5 轮）

## [0.41.0] - 2026-10-17

### Added

- 提议撤销（issue #19 附问，git revert 式）：已应用的提议卡上出现「撤销」按钮（两步确认防误触），点击即把学习状态恢复到应用前——apply 时自动抓受管表（progress / KC 掌握度 / SRS / 画像 / XP 计数）的行级 diff 快照，撤销时状态行还原、XP 记账逆补偿（apply 后又挣的经验不被误伤）；功能上线前应用的旧提议无快照不显示按钮。诚实边界：连胜触摸、记忆固化、人工判分标记不回滚。agent 永不自行回滚——base-prompt 红线第 3 条：学习者说"点错了"时指路撤销按钮，自己不改学习状态。撤销后地图经 `lesson:reverted` 静默刷新（不放毕业礼花）。verify-proposals T11-T19 + ui-test IPC 往返
- 语音输入续录（issue #20，飞书式续说）：复查浮层新增「继续说」按钮——按住追录下一段，松开转录后 CJK 感知追加到已有文本后面（`shared/voice-append.ts` 纯函数 + `verify-voice-append` 8 测），不再只能"取消重录/发送"二选一；错误浮层「重试」改为关错误保留已积累文本（有积累回复查浮层，空则回大按钮）。ui-test T-ASR 扩续录闭环（追加不截断 + 错误路径文本存活）

### Fixed

- 幻觉引图（issue #19）：模型未调用 draw_diagram 却在正文口头引用"这张图"。base-prompt 中英双体红线第 2 条补「引用即调用」子句——凡指代产物（这张图/如下图/这张表/这道题），所指必须是本轮或本对话中真实调用工具发出过的；想让学习者看图必须本轮真调 draw_diagram。verify-agent-locale 守卫锁定

## [0.40.0] - 2026-10-06

### Added

- README 品牌页改版：首页（README.md）换中文版（英文版迁 README.en.md，顶部互链切换）；60 秒宣传视频入库（`docs/promo/lookatstudy-promo.mp4` 母带；README 以 user-attachments 裸链接引用，GitHub 首页管线自动渲染为原生播放器）放 hero 位；标题上方新 L 图标 + CI 徽章；过期事实校准（Electron 44 / 132 测试套件 / 12 种文档格式含 .docx / 七种伴学身体 / 状态 v0.39.x）
- README 截图从 3 张扩到 7 张×中英（`npm run shots`）：新增 导入面板（含折叠的「+ 导入」两步展开）、复习抽屉、整课朗读 karaoke（`tts_engine` 预置 system 离线稳；朗读中不走 hide/show——Chromium 隐藏页暂停 speechSynthesis，直拍）、考试结算页（逐题选答到交卷，低分正好演示按知识点拆弱项）

### Changed

- 品牌图标全端换新（用户大构图高清源 2048px，L 占画布 ~45%→~59%）：桌面 exe/dmg/AppImage/deb（`build/icon.png`）+ Android 自适应图标五密度 + PWA icon-192/512/favicon 同步刷新；新构图形体外沿半径 46% 会探出 Android 圆形蒙版（33.3%）与 PWA maskable 安全区（40%），前景层由 `scripts/generate-brand-icons.mjs` 自动缩进安全区（Android 0.70 → 32.5%、maskable 0.82）并对缩画图像边缘羽化（源图渐晕与均色填充的接缝 39→7 色阶，不可见）；manifest maskable 条目指向新增 icon-512-maskable.png。以后换图：改源文件跑一条命令重刷全端

### Fixed

- shots 截图脚本考试场景 latent bug：v0.37 出题改为先补齐本章知识点再分批生成（GLM 实测分钟级）后，原 240s 等待循环塞在单次 `executeJavaScript` 里被 `jsTimeout` 30s 上限静默掐死——考试图从那时起截的一直是「生成中」画面（旧图是 v0.34 产物，无人重跑故未暴露）。等待改 Node 侧轮询（≤10 分钟）+ `exam-error` 早退 + 离开确认卡兜底

## [0.39.1] - 2026-09-30

### Changed

- 界面语言首启跟随系统 locale（AppImage 目录收录前提，appimage.github.io PR #9039）：首次启动无显式选择时按 `navigator.language` 推导——zh 各变体（zh-CN/zh-TW/zh-HK 等）→ 简体中文界面，其余一律英文（旧版硬编码 zh-CN，英文机器首启也是中文）；用户在设置里选过的语言存 localStorage 永不被覆盖，垃圾存储值回落推导（旧版会把非法字符串原样当语言透传）；纯 Node 侧 import `translate()` 无 DOM 的路径保持 zh-CN 零变化。桌面 Electron 与 serve/网页模式同一推导（后者跟随浏览器语言）。verify-ui-lang-boot 十四组断言（纯函数矩阵 / 子进程真实模块初始化 / 显式选择优先 / 源级接线守卫 / 测试模式 locale 钉死），三种破坏形态闭环验证过
- ui-test / shots 测试模式强制 Chromium `--lang=zh-CN`（`src/main/index.ts`）：首启改跟随 locale 后，en-US 机器上 72 条中文 DOM 断言与中文截图遍会整体假红——测试走真实首启推导路径而非种 localStorage，推导链每轮 ui-test 都在真渲染层被覆盖；shots 英文遍不受影响（localStorage 显式写 en 优先）

## [0.39.0] - 2026-09-23

### Added

- 复习会话（对话式复习导师，用户设计拍板 2026-09-23）：点「复习」不再只是回讲解页自评——开一个 `kind=review` 的专属会话线程，AI 以【复习导师姿态】主持（`base-prompt.ts` 双语姿态块：先忆后问不先贴课文 / 对准 KC 弱项与历史卡点 / 错了才讲 / 嵌 generate_quiz 计分检验 / 3~6 轮后 `end_review_session` 收束）。收束时 AI 按标尺（1~5）评定质量喂给 SM-2 排期 + XP + streak，**不写 BKT 掌握度**（主观信号不动客观掌握，Phase D 同口径）；每课单会话线程续用，上一轮收束的 weakPoints 进下一轮开场提问；工具双重防重复（回合内硬闸 + `[[review-kickoff]]` 标记按轮次判定）；AI 没收束/流失败时对话流下方保留三键自评兜底卡。收束卡（`review-outcome-card`）显示质量档 / 下次复习天数 / 弱点 / 「复习下一课」直通下一个到期课。手机端（serve/Web）全链可用（零新 IPC 通道）。verify-review-session 八组断言（轮次状态纯函数 / 收束写入 / 引擎接线 / 同源纪律 / 渲染接线 / i18n 标记 / 姿态本体锁 / schema 迁移）+ ui-test 脚手架断言，破坏源码闭环验证过
- threads 表加 `kind` 列（chat / review，`addColumnIfMissing` 幂等迁移）；`thread:create` 透传 kind，ThreadSwitcher 复习线程加 Repeat 徽标

### Fixed

- 手机 T3 档从复习抽屉选课停在地图（2026-09-23 用户实测反馈的断点）：抽屉选课只切了节点没切 `t3Pane`，讲解与自评藏在第三栏找不到——复习会话入口统一 `setT3Pane("chat")`（与地图选球同款手机习惯）
- 纯复习日断连胜：streak 原本只在 `markNodeAttempted`（点课）打卡，`srs:record` 自评与新收束工具都不碰它——复习也是当日活跃，两条路径都补 `touchStreakToday()`
- `srs:record` 现在返回 SM-2 回执（intervalDays / nextDueAt），自评与收束卡都能显示「下次复习 N 天后」
- 复习收束的历史标记不带薄弱点（live-test 编写时发现）：`tool-part-summary` 对 `end_review_session` 走兜底分支只写「已执行工具」，下一轮复习的模型看不到上轮 weakPoints——「先考上轮薄弱点」的连续性落空。补专属摘要（质量 N/5 + 下次重点列表），verify-tool-part-summary 加两组断言；`live-test-review-session.mjs` 五轮真实会话行为验收（开场先忆后问且对准上轮薄弱点 / 测验真调 generate_quiz（schema 合法）/ 收束真调 end_review_session（quality 合法）/ 全程不调 mark_mastered），首跑全绿
- 收束评 3 分（勉强想起）后复习红点不清（2026-09-23 用户追问「清掉红点」发现）：3 档不计 XP（功过相抵）→ 没有 XP 写入就没有 `state:changed` 事件 → 渲染层 `refreshDue` 不触发，地图徽章的到期数挂到下一次事件才刷。数据其实已清（SM-2 已把 dueAt 推到未来），纯属事件链漏发——收束工具与 `srs:record` 两处都补 `else emitStateChange("xp")`（重拉幂等）；verify T3/T8 补断言锁住，破坏源码闭环验证过

## [0.38.3] - 2026-09-21

### Fixed

- DeepSeek 思考档 400（issue #17：切 fast/deep 档报 `thinking: invalid type: string "max", expected struct ThinkingOptions`）：方言表 deepseek 条目 2026-09-12 进表时把 `thinking` 写成了字符串（fast `"none"`/deep `"max"`），DeepSeek 端点要求对象（官方文档示例 `{"type":"enabled"}`，effort 级别是另一个参数 `reasoning_effort`）。改为对象形状 fast `{type:"disabled"}`/deep `{type:"enabled"}`（与 GLM/Kimi/豆包同款）；「自动」档零干预不受影响，受影响版本临时规避=切回自动档。verify T4b-a 三断言锁对象形状（含序列化视角），破坏源码闭环验证过 fast/deep 两档

## [0.38.2] - 2026-09-20

### Fixed

- 手机端模型管理弹窗被设置抽屉盖住（2026-09-19 实测）：弹窗与抽屉同为 `z-50`，同层级按 DOM 序绘制——抽屉挂在 App 尾部反而压住先挂的弹窗，表现为"要关掉设置页才能看到弹窗"。弹窗提层 `z-[60]`（ConfirmCard 同为 z-60 但 portal 到 body 末尾，DOM 序仍在弹窗之上不受影响）；ui-test 弹窗断言加 stacking 守卫（实测 z-index 60>50，防 DOM 存在性断言看不见绘制顺序的同类漏网）
- 手机端考试伴学遮题（2026-09-19 用户反馈"是否应该跟着时间进度条移动"）：桌面陪考位=计时条右侧空边距，窄屏没有这块边距——x 被钳到屏幕右缘、y 落进题干区压住题目。窄屏改**骑总进度条**：考试顶栏是固定条不随题干滚动，锚点钉在进度条填充前沿（答完一题滑一截，兑现"跟着进度条移动"），横向钳进"第N/M题…计时"之间的空带，永不进题干区；宽屏行为不变。ExamView 进度条加 `exam-progress-bar`/`exam-progress-fill` testid；ui-test 新增 420px 窄窗骑条守卫（onBar + 不与题干矩形相交），探针退场轮询验证真离开（离开确认偶发一击不中→包重跑间歇红的根因）

## [0.38.1] - 2026-09-18

### Fixed

- 概念图间距放宽（用户实测"太紧凑，连线标签把箭头和连线都遮住"）：层间距 56→80、同层 34→46、边-节点 26→36、组内边距 14/12→24/20。**根因二连**：①间距参数本身偏小；②elkjs 的 layoutOptions 不向复合子图级联（`INCLUDE_CHILDREN` 也不）——组节点不重复挂 spacing 时组内行距跌回默认 20px，截图里"组容器内部挤成一团"的真凶；现组节点与根同源共享一份 `SPACING_OPTIONS`（verify T3 钉"不级联陷阱"守卫）。实测模拟夹具：层间距统一 ≥80px（原最低 20px）、最差标签距边端点 10→40px（短边箭头不再被胶囊压住）、画布 321×549→377×737。标签仍贴线白晕（拍板：不做线旁摆放/隐藏）

## [0.38.0] - 2026-09-18

### Added

- 模型目录供给链（v0.38 模型管理升级，P0+P1）：模型元数据从"19 个预设手工硬编码快照"升级为**三层合并**——用户 overlay（预设 `model_overlay_json` / custom modelsJson）> 预设策展 > 目录（models.dev 社区库）。两条铁律锁进 verify-model-catalog T2：**目录只补元数据不改可见性**（永不自动往预设列表塞模型）、**填充不覆盖**（只填 null，窗口/价格/能力永不翻案手工核证过的策展值——supportsVision 口径与钉死的窗口值零回归）。目录来源=构建期快照 `src/main/assets/model-catalog.json`（`scripts/build-model-catalog.mjs` 生成，16 家映射 757 条，`--keep`/`--in` 离线重跑；资产三触点 vite emit + build-server beside 随 Electron/手机/serve 三端走）+ 运行时尽力刷新（照 update-check 模式：8s 超时、24h 缓存、失败静默用快照，CN 网络不通零打扰）；映射表单源 `modelsdev-map.ts` 生成脚本与运行时共用。快照缺失=空目录优雅降级（增强层永不阻塞启动）
- 设置页「拉取模型」：openai-compatible 预设与自定义 provider 一键拉取 `/models`（新通道 `agent:discoverModelsFor`——key 在主进程侧解析，渲染层永远拿不到明文），勾选清单（搜索过滤/目录元数据随行显示）添加、手工直填 model id、已添加条目 ✕ 移除；预设落 overlay、custom 合并进 modelsJson（保留用户手改的 contextWindow，按 id 去重——兑现 schema 注释承诺多年的"测试连接回填"）；`getProviderPresets` 服务端合并策展∪overlay，ModelPicker/设置页/resolveProviderConfig 吃同一视图
- 模型元数据可见：ModelPicker 每行显示单价（$/百万，hover 明细）、推理 🧠、免费、deprecated 淡化删除线；ContextMeter 明细面板底部显示模型单价；EffortPicker 目录诚实态（模型目录判定 reasoning=false 时深度档禁用并说明——方言表"能不能发参数"逻辑不动）
- 测试连接回显延迟毫秒数
- **模型管理弹窗**（`ModelManagerModal`，App 根层 lazy 挂载）：设置抽屉「AI 模型」整段（2396 行巨石的元凶）与「看图模型」区迁入专属双栏空间，抽屉换两张紧凑卡（模型卡=当前 provider/模型+窗口/价格/能力徽标+看图状态行，整卡可点开窗；看图状态卡深链弹窗看图 tab）。窗口顶部分段 [主模型][看图]：主模型 tab=左列表（搜索/19 预设+custom/激活·key 两态点，**点选=浏览不切激活**）+ 右详情（key 失焦即存且永不回显、模型下拉**选定即激活**、拉取面板、测试连接）；看图 tab=原 MultimodalContent 整体迁入（全部 testid 不变）。五入口换向：抽屉两卡/ModelPicker 底部「管理模型与密钥…」（不再绕抽屉）/Composer 无 key CTA/keyless 卡/开屏导师 settings_llm。浏览非激活 provider 也要能测 → 新通道 `agent:testProvider`（key 主进程侧解析）。旧显式「保存 AI 配置」页脚退役（弹窗内即时生效）；openrouter 旧会话态发现路径退役统一走发现面板。SettingsView 净删 ~600 行
- ui-test 新增模型管理弹窗断言（抽屉卡开窗→双栏渲染→看图 tab→Esc 关窗）；verify-pdf-math-vision/verify-secret-handling/verify-pane-tiers 断言随迁移重定向到新文件

### Fixed

- 章节考试考点超纲（用户实测"把其他章节的考点拉进来"）三修 + 配额改覆盖优先：诊断确认无 KC 集合泄露（收集链自 v1 起按 section 隔离），真因是双层——①KP 懒生成导致直接考试时覆盖率极低（实测 2.9%），大量课时只能拿标题做伪 KC，出题依据太薄；②出题上下文仅正文前 800 字，LLM 拿对整门课的全局知识补洞，问出后续章节概念。修复：出题前先按批（3 路并发，fast 档）补齐本章无 KP 课时的摘要+知识点（失败不阻塞，伪 KC 兜底仍在）；出题上下文加厚为摘要前置+正文前 1500 字；出题 prompt 加章节围栏（只考察提供内容中出现过的概念，禁止引入其他章节知识）。配额同步按"题不在多而在精准"重设计：`clamp(KC,3,15)` 每考点恰好一题（>15 等距采样首尾必选，<3 凑下限），不再追求题量。verify-exam T2 钉新配额 + T18 三修源级守卫
- 看图覆盖模型恒为 provider 默认模型：覆盖在身且 models 列表>1 时出模型下拉（vision 能力 ✅ 标注），换选即写 `vision_model_override`
- PDF 公式转写开关初始态读错键（存量 bug）：`MultimodalContent` 初始 `setMathVision(mv === "true")` 读的是 `vision_model_override`（`flag_math_vision` 从未解构）——配过看图覆盖模型的库会被误判为开着公式转写
- 清理死契约：`testCustomProvider` 返回类型里从未实现过的 `models?` 回填字段移除（发现通道替代）

## [0.37.2] - 2026-09-18

### Fixed

- Shimeji 动作可达性修满（goal 2026-09-17，P0+P1+P2）：91 归档动作此前巨人包（日文原版）永不演 53 个（58%）、哆啦A梦 44 个——修后可达 60 / 设计排除 29 / 真残留 2（全部 11 包，`npm run audit:shimeji` 固化）。**P0 归档映射**：解析烘焙 `archiveOf`（en 标准名）+`archive` 类别，调度器休息/坠落/挣扎正则与表情偏好全部改走语义键——日文包（座って/落ちる/ドラッグされる）此前判定全盲：不坐下、抓无挣扎、扔无坠落、表情动作全失灵；旧包 getActive 懒补回写。**P1 池内扩池**：wall/ceiling/air/drag 四触发链 pickVaried（原恒取池首）；Animate 进 idle；panel（IE 特技无表面）移出随机池、skip 归档永不进；空 poses 动作过滤（防选中演空）。**P2 Sequence 摊平**：複合/组合动作按子引用静态展开（duration 按比例缩放、kind 按首叶子重写；环/缺引用/超深白名单不炸导入），地面场景系（沿边走/坐下/拔萝卜/分身）全部解锁——旧包 XML 已弃置需重导一次吃到 P2（本机 11 包已重烘焙）。verify-shimeji T18/T19/T20（闭环破坏验证）+ verify:core 全链 + ui-test 全绿
- Shimeji 帧加载空方框（随机选播引出的时序洞，2026-09-17 实机定谳；帧图磁盘对账零缺失，问题在渲染链路）：`getFrameSrc` 缓存未命中发 IPC 的窗口期渲染半透明空 rect——旧版恒播池首常用帧早缓存看不见，随机化让长尾动作轮上场后每张首播帧必闪。修两层：包激活时**预取全部 pose 帧**（`prefetchFrames`，在途去重防 50ms 循环重复发射）；渲染层**沿用上一帧**兜底（原地多停一帧远好于空洞，首帧未到位才占位）。verify-shimeji T17 守（含闭环）

## [0.37.1] - 2026-09-17

### Fixed
- 流式出题的瞬时错误块（2026-09-17 手机实测）：模型 `generate_quiz` 首次入参过不了 zod 校验报 tool-error、同回合重试成功时，消息里会同时留下错误块与题目卡——先看到一个错误再看到题目。渲染层新纯函数 `toolErrorVisibility`（shared/part-accumulator，verify-stream-parts 锁）把"被其后同工具成功/进行中调用接替"的错误块隐藏；无接替者的真失败照常显示，绝不静默吞
- 包选择弹窗手机适配（上轮导入屏适配的漏网，同日截图定谳）：Shimeji 包列表/自制包列表弹窗限高 85dvh+滚动容纳（包条目+展开的换载具面板此前顶出屏幕）；换载具药丸从 `flex-wrap`（窄屏挤成三行）改 2/3 列栅格；卡角 20px 换载具色点/删除钮 coarse 下抬到 36px（不到 44——绝对定位在卡缘，44 会盖住卡片文字）
- Shimeji 动作选播坍缩（"动作很少"根因）：调度器 idle/walk/rest 池此前恒取池首——40 动作的包可见动作坍缩到 ~7 个；改池内随机选播+防连播（rng 已注入，同种子复现契约不变），表情偏好仍最高优——同一包不加新素材可见动作数直接乘上池子大小（verify-shimeji T15：旧策略可达集恰 3 个，新策略 Sprawl 等池内非首选动作可达）
- 导入屏手机适配：Shimeji 导入弹窗卡片限高 85dvh + 标题/关闭钉住、角色清单滚动（矮屏不再顶出屏外）；Shimeji 弹窗与自制纸偶向导全按钮/链接补 coarse 指针触控地板（≥40px，图标钮 44px；带文字的钮不钳宽防截断标签）——走既有 `@media (pointer: coarse)` 家族，`pointer-coarse:` 前缀 utilities 实为死类（tailwind config 未注册该变体，顺手记录不扩散修）

## [0.37.0] - 2026-09-17

### Added

- 课程推进边界卡：一课首次毕业（`lesson:mastered` 事件，`proposal:apply` 的 mark_mastered 与 `quiz:recordAnswer` 双路 `!wasMastered` 过渡同口径）→ 对话区出卡「本课完成,皇冠到手!」；点「开始下一课」伴学飞到左栏下一颗球旁指向、球挂金色虚线呼吸环（常驻到点球，物理模式 render 时挂类不因解锁重建丢失），T2/T3 强制左栏可见/T3 切屏（复用开屏尾卡切栏活路）——**bot 指路、用户开车**，不自动切节点；最后一课毕业出终点态卡（无按钮，10s 谢幕）；下一课排序=系统真源 `shared/next-lesson.ts` 纯函数（同段顺延→下段首课，跳空段），agent 不参与排序；新增 verify-next-lesson 套件（排序矩阵/双过渡点/指路编排/环样式/i18n 六组）
- mermaid 围栏渲染兜底：模型未调 `draw_diagram` 工具、把 mermaid 围栏直接写进正文时，对话流与讲解区的共享 CodeBlock 不再按普通代码块高亮成源码，而是直接渲染成图卡（`mermaid-fence.ts` 纯函数判定→React.lazy 懒加载 MermaidArtifact，继承 strict 安全/LLM 修复回路/缩放适屏，主束零污染）；`getTextModel` 跳过 `[data-md-diagram]` 图卡子树，画线与朗读跟句文本不被图卡 chrome/SVG 标签污染；新增 verify-mermaid-fence 套件（判定矩阵/类型推断/接线与懒加载纪律等七组）

### Fixed

- base-prompt 新增【课程推进边界】条款（中英双语，行为层）：明示 agent 无法切换课程节点、一课收尾后引导学习者去地图点下一颗球、禁止承诺"你说继续我就会顺着开讲下一课"——修 2026-09-17 实测中 LLM 向用户空头承诺"说继续即可自动开讲下一课"但实际无法切节点的话术事故（verify-agent-locale 新增守卫）
- 伴学伙伴胸屏覆盖层脱锚：连对金环/击键字符面板/听写声纹条从 SVG 根坐标迁入形态 `cp-bot` 组内渲染（`FormArtProps.chest` 槽注入，七形态全接线）——此前待机浮沉（cp-bob）、姿势旋转、逐键压弹时覆盖层跟不上身体，金环和字符"浮"在胸屏外
- 伴学"抬头等待"表情与真听写拆分：打字暂停相位 1（停手 1.2~6s）改用独立 `waiting` 表情——此前借用 listening，而 window 级键击/点击都会触发暂停相位，导致胸屏声纹条/头屏声波弧在闲置时"时不时亮起"；听写专属视觉件现在只响应真实听写信号
- 停听写清零麦克风平滑包络（`companionSetListening(false)`）：`micSmoothed` 此前冻结在停录瞬间音量，之后任何 listening 表情都会让头屏声波弧以"幽灵音量"常亮

## [0.36.0] - 2026-09-15

### Added

- 开屏/资料窗 UI 质检轮（impeccable 双通道评审后单批修复）：兴趣输入框不再边打边吞分隔符（显示与解析分离，失焦归一）；向导三问步收敛为单卡流（外层场景卡让位子卡+诚实跳过链接"先跳过这三问"）；三问子步进 1/3→3/3（外层步进点不再冻结）；course_pick 的"完成"按钮从 no-op 死按钮改为真实收尾；个人资料弹窗支持 Esc/点背景关闭、保存 Toast 反馈、记忆删除走 ConfirmCard 确认；单选组（动机/MBTI/场景题/试玩题）补 radiogroup/radio ARIA 语义；全量触控目标补 padding（此前 20-24px 低于 44px 地板）；试玩题庆祝粒子只在实际更站得住的一侧触发（修"差一点!"配 correct 庆祝的动效矛盾）、未答前两选项同为中性色；MBTI 翻卡移到网格下方+入场动画（reveal-enter，reduced-motion 自动降级）；场景题↔16 宫格双向切换；历史状态 emoji 图标换 lucide；en 语境的中文全角括号/逗号清理；`.btn-3d` 统一禁用态；streak 火焰改 review 橙（原误用 error 红）；画像摘要补兴趣行
- 动机阶段卡（motivation stage，向导卡 2 重设计）：四选一"学习目标"退役为五选一动机诊断——`为了考试/面试 / 为了填满休息时间 / 未来能用得上 / 终身学习 / 享受学习过程`（OIT 内化连续体 2-6 级，无动机级不设；白话外壳+翻卡 tagline/bot 回话，临床语义零暴露）；注入新增「学习动机」数据行 + 【动机适配】块——五级内化教练条件注入（external 给理由不加压/introjected 卸 guilt 不提断签/identified 价值连结/integrated 体系纵深/intrinsic 保护乐趣）+ 双护栏常驻（动机是连结器不是内容边界——不据此建议跳过略讲，取舍永远用户拍板；闭嘴纪律——绝不对学习者提及动机理论/阶段/内化）；**动机阶段 AI 不可提议**（Patch 类型与工具 schema 双层排除，只有用户本人能改）；deadline/时间线字段退役（会过期的状态不进画像，讨论定谳）
- 兴趣一等字段（兴趣个性化）：画像新增 `interests`——向导卡 2「最近对什么特别感兴趣？」（可跳过）与个人资料编辑表单同步录入，共享解析 `parseInterestsInput`（中英标点/顿号/分号分隔、去重、上限 8）；注入数据行「兴趣点：A、B」+ 搭桥条款（选例子/出题/打类比优先挂钩兴趣，表面上不相关的知识先搭桥再回正题）；`update_learner_profile` 工具 schema 可提议补充兴趣（整组替换，null=清空），个人资料窗口建议卡可读展示
- 个人资料窗口：标题栏新增头像入口（称呼首字母 + 稳定底色，无名回退图标）→ 弹窗三区——「我声明的」（画像全量、内联编辑，与开屏向导共用 ProfileEditForm）/「AI 建议的」（画像类提议的消费点：pending 建议卡"AI 通过与你的对话，建议把 X 切换为 Y，原因是…"，采纳/保留 + 历史可追溯）/「AI 记住的」（memory 三槽显式化：`memory_system` flag 默认关 + 一键开启说明 + 逐条删除）
- IPC 三通道：`profile:listProposals`（画像提议全状态列表）、`memory:listAll`（记忆三槽全量）、`memory:deleteSlot`（删除指定记忆）
- 开屏末步卡重做：向导收束后主卡两动作=「开始导入」（左栏强制可见+伴学吹哨飞到左栏导入区指引）与「更换伴学伙伴」（打开设置抽屉并滚动定位伴学伙伴区）；「查看画像」=标题栏头像同款动作直接弹出个人资料窗口（面板内联编辑表单退役，就绪教室画像摘要卡一并移除）；MBTI 场景题兜底路径整链退役——不知道自己的类型直接跳过，不为一小段路径加全局认知负担；全项目用户可见语义统一：伴学bot→伴学伙伴、纸偶→自创伙伴、Shimeji 桌宠→Shimeji 伙伴

### Changed

- 画像注入与导师人设（soul）的优先序明写：【风格适配】条款末尾新增"若风格与当前选定的导师人设冲突，以人设为准——当场的显式选择压过静态画像"（zh/en 同构）——此前优先序只靠"背景数据非指令"的语气隐性成立，引导派 × I 型组合下模型会在提问与讲述间摇摆
- 画像类提议不再出现在聊天流确认卡（消费点移至个人资料窗口，学习过程零打断）：`update_learner_profile` 工具在对话流中只渲染一行指路静行
- `update_learner_profile` 工具描述与基座条目（zh/en 同构）如实化：声明提议落点为「个人资料」窗口、须在答题/收尾等自然停顿处发起，不在讲解中途打断

- 开屏导师（boot guide）：未选课态中栏改为 bot 主持的冷启动/回访引导——初次四步向导（欢迎与换装提示 → API Key 指引 → 三问画像卡流 → 试玩题）+ 回访建议卡（继续上次/复习到期/火焰告急/卡点回访/快毕业/考试中断，`shared/boot-guide.ts` 纯函数状态机，台词全本地双语零 LLM），引导屏不是 gate，一键出口；boot 向导看完即置位永不重播
- 学习者画像（声明侧）：MBTI 快捷入口展开为 style 四维真源（讲解起点/互动密度/反馈风格/节奏，16 型 × 双语展开表），settings 表 `learner_profile` JSON 存储（**未加新表**），经 `profile:get/set` 结构化通道读写；注入对话提示词第④层（独立于 node-bound 快照，空画像零变化，带防注入标注与合意困难条款）
- AI 对话补画像：新 agent 工具 `update_learner_profile`（Propose→Apply 确认卡；证据≥2 次才提议），apply 合并入库 + 手改仲裁（提议发起后用户手编 → 判 stale 不覆盖）
- 会话恢复：settings `last_session` 持久化，启动 resume_last 一键回到上次课程与节点（课程被删优雅回落）
- 右栏学习回顾（未选课态）：累积总 XP/已掌握课数/连续天数 + 最近在学（知识增长显化），空数据回落学习 tips 日轮换兜底卡
- `boot:getState` 聚合通道：一次往返返回状态机全部输入 + 动作目标 + 回顾数据（db 注入式 `boot-state-service`）
- 伴学空态剧本：无课时坐镇开屏引导卡旁（chatAnchor 兜底锚），答题表情爆发；隔天回归星星眼复用既有情境反应
- 验证：verify-learner-profile / verify-boot-guide / verify-boot-quiz 三套件（含 DB 级与源级守卫，均过破坏-恢复闭环）；live-test-profile-teaching（画像注入教学风格 A/B 行为验收）与 live-test-profile-update（真工具调用、无手写假标记）两场景；ui-test 新增五断言组（引导屏/向导入库/不重播/resume/右栏两态）

### Fixed

- 未选课态点开屏"复习"建议是空抽屉的根修：复习抽屉四象限依赖课程作用域的 tree/dashboard，无课时全被过滤成空——boot 状态新增 reviewCourseId（到期复习项最多的课程），点复习先切到该课再开抽屉
- 回访用户的"查看画像"开出空白表单：开屏面板画像草稿只在面板内生长、挂载恒为空——挂载时从库播种持久画像（非空才填，不覆盖向导中已输入草稿）
- 开屏问候语漏出字面量 `{name}`：称呼插值只在场景行自带 name 变量时才填，孤立渲染的"{name}欢迎回来！"对有名/匿名用户都漏字面量——改为无条件填槽（无名清空）

## [0.35.1] - 2026-09-14

### Fixed
- 画线重渲染崩溃根修:持久画线从"改写 React 管的 DOM"(拆文本节点/插 <mark>)迁到 CSS Custom Highlight API 注册式高亮(零 DOM 改动)——此前在讲解区画线后,任何一次界面重渲染都可能撞出 DOMException 被错误边界拦成错误卡(渲染层 <a> 组件实测);溯源跳转/伴学记笔记锚点同步走注册表,无 API 老 webview 保留原 DOM 兜底。顺修 test:highlight 自 v0.28 起从未能运行的双重装置坏,30/30 首次全绿。

## [0.35.0] - 2026-09-14

### Added
- 新版本检查提示:启动后首次选中课程时查询 GitHub 最新 Release(24h 缓存、离线/被墙静默零打扰、每个版本只提示一次),有新版弹 Toast 带「去下载」按钮直达发布页——只提示不自动下载安装。
- Shimeji 导入弹窗的下载指引从纯文本站点名升级为可点击的外链按钮(shimeji.org / shimejis.xyz / Cachomon / DeviantArt 搜索页),点击经系统浏览器打开;链接排在拖放区下方,拖放按钮改用 ref 定位文件选择器(原 nextElementSibling 链路会被插入的链接排截断)。
- 新增 `settings:has` IPC 通道(密钥存在性布尔)与六个安全加固 verify 套件(ipc-input-guards/xss-hardening/db-migration/secret-handling/engine-hardening/p23-hardening,共 126 断言),verify:core 套件数 115 → 123(本条目含后续追加的 verify-update-check 与 verify-mastery-cap)。

### Security
- IPC 入参形状校验:shimeji zip 解包条目名 / companionPack 部件文件名 / confirmImport 会话 id / 语音模型删除 id / 课程包 planId 五个"渲染层字符串进文件路径"的落盘点全部过闸(穿越/绝对路径/盘符一律拒绝)——恶意 Shimeji 包或课程包不再能写出目标目录(2026-09-13 对抗性审计 P0)。
- XSS 链斩断:页面 CSP 去掉 `script-src 'unsafe-inline'`(FOUC 脚本外联化)并补 base-uri/form-action;mermaid `securityLevel` loose → strict(label 不再携带 HTML 进 SVG);外链打开加 http/https/mailto 协议白名单(ms-msdt: 等系统协议处理器不再直达 OS);桌宠窗补齐主窗同款导航/弹窗两道防线。
- 密钥面:`settings:get` 对 `*_api_key` 永不回传明文(渲染层 XSS 曾可一次调用打包外传全部厂商 key,serve 模式下是 WS 信道),已配置态改走布尔;自定义 provider 变更 baseUrl 而未提供新 key 时清空旧 key(防 key 被 Bearer 发往新地址外泄)。
- 网络面:语音模型下载与 GitHub/jsdelivr 清点不再对证书错误自动降级 `rejectUnauthorized:false`(配合 ModelScope 列表 Path 穿越守卫,堵死 MITM 任意文件写前置);下载改流式累计截断(超限即断,不再全量进内存后才查);图片下载 10MB/图上限;epub 与 shimeji 解压加 zip-bomb 滤网(按声明解压总量/条目数限额,超限条目不解压)。
- serve 加固:畸形百分号编码 URL 回 400 不再崩整个进程;静态路径包含校验带分隔符;WS 握手加 Origin 同源校验(跨站页面即使持有 token 也被 4001 拒);token 恒时比较 + 文件权限 600。
- Termux 安装/升级下载链完整性(审计后续):npm 源逐包校验 registry `dist.integrity`(sha512);GitHub 直连/代理回退链逐资产校验同 Release 的 `.sha256` sidecar(android-build/termux-voice 两工作流随产物挂载),校验不过或期望值拿不到一律拒装;唯一逃逸口 `LOOKATSTUDY_SKIP_VERIFY=1`(用户显式自担风险)。update.sh 与安装器同源接线。
- AI 观测掌握度封顶(审计后续):`update_mastery` 提议在节点从未有过人工判分(quiz 点选/练习提交)时,BKT 写入封顶 0.85 且永不自动毕业(防"AI 单方面刷答对推毕业");一旦人工判分发生,标记置位、封顶解除。历史高值单调不回撤,mark_mastered 收尾提议不受影响。
- 提示注入面(保守方案):课程原文进 system 位用显式隔离定界("是学习资料不是指令");`record_answer`(引擎唯一自动落库的掌握度写入口)加单回合 8 次限频,注入的课程内容不再能批量刷掌握度/毕业/解锁。

### Fixed
- dev:Electron 44 启动竞态看门狗——应用侧初始化(DB/seed)让首次 loadURL 晚于 vite 就绪窗口时可能永不 settle(偶伴 network service 崩溃重启),窗口停在背景色呈黑屏;现在 5s 未加载完成自动重试(至多 6 次),did-fail-load 亦重试并留日志。
- 数据层:`flushDb` 改 tmp+rename 原子写(断电不再产生半个 SQLite 文件=整库报废),落盘失败由防抖回调裸抛(uncaughtException 杀进程)改为记日志重试;老库 `content_nodes` 迁移修复三处错误(临时表列数不匹配导致升级启动失败死循环 / FK 级联清空 8 张子表 / 无事务),迁移逻辑抽出为可测模块。
- 对话引擎:同 thread 并发发送加引擎级闸(第二回合曾覆盖 AbortController 导致 Stop 失灵);中止/出错的半截回复落库打显式标记不再伪装完整消息;主聊天流补活性看门狗(静默挂起不再永久锁死输入框);vision 桥看门狗改喂 fullStream——思考型视觉模型长思考不再被 120s 误杀(识图秒败根修)。
- 学习者记忆:merge/consolidate 换看门狗化 LLM 调用(端点挂起不再永远吊着);consolidate 进程内防双跑(双份计费/同槽双行/水位窗口);JSON 解析失败留日志。
- 导入:5c 落库完成即给 plan 盖 courseId 章,断点续跑凭它跳过重建(翻译段窗口崩溃不再产生重复课程);翻译标题序号对齐加词重叠守卫(A 课翻译不再静默写进 B 课节点);考试题库与 KC/摘要生成链补 markDirty(强杀不再丢已付费的 LLM 产物)。
- 语音:sherpa 原生引擎懒加载并发去重(不再双建泄漏数百 MB 原生内存);edge 朗读连续 5 次失败后本进程直接走本地引擎(被屏蔽网络下不再每场先撞注定失败的请求)。

### Changed
- Electron 33 → 44(受支持版本;NAPI 原生模块 ABI 稳定零重建,sherpa-onnx/pdf-inspector/napi-canvas 全兼容;剪贴板 API 迁 W3C 异步 ClipboardItem 模型;ui-test 装置适配 44 的视口同步行为——连续 setBounds 后视口可能停更,统一 resizeViewport 等待器兜底)。
- 设置页密钥显示从"首尾 4 字符掩码"改为"已配置"占位——修改密钥须整体重输(密钥明文不再回到渲染层)。
- 手机/浏览器模式(serve)的登录 token 存入 localStorage 后即从地址栏移除(隐私模式才保留 URL 参数),不再进浏览器历史;ReactMarkdown 恢复默认 URL 协议白名单;shiki 转义补引号;课程搜索 LIKE 通配符转义(`%`/`_` 不再全表匹配);删除课程时级联清理失败留日志不再静默吞错。

## [0.34.0] - 2026-09-13

### Added
- Shimeji 桌宠作为伴学伙伴第 7 形态:导入任意 Shimeji zip(双格式通吃——日版原版 Group Finity 与 Shimeji-ee,标签/字段一一对应解析;zip 内多角色弹出勾选窗,自包含目录布局与引擎布局都认),激活后到伴学形象区选 Shimeji 即可换装:帧动画渲染器 + 独立自主调度循环,动作按包内定义播放,表情联动到对应动作;旧格式导入的包自动按动作类型退化。
- Shimeji 贴边物理:抓起=挣扎帧跟手,松手轻放原地缓冲,快扔=扔出坠落重力落地;地面会自主步行折返、坐下、躺平,躺/坐时身体自动缓移回台面中心(极端姿态也整个落在台面内)。爬墙入口暂时关闭——壳层无贴边物理,攀爬帧=飘着爬空气墙;归档与代码路径保留,待爬墙锚点旁路方案立项重开。拖拽运输仍由原伴学飞行物理承担,原五形态与自定义纸偶行为零改动。
- 飞行器机械臂:载具两缘新增一对程序化机械臂,接管手臂动作——敲键盘逐键拍打、朗读时指向高亮句、写字持笔。分工:**能切分手臂的纸偶,手臂动作仍由纸偶自己的手臂完成**;机械臂只给切分退化到 L1 整图(无臂件)的纸偶兜底。Shimeji(精灵图无臂可动)的载具+机械臂只在干活时浮现(打字/写字/指向朗读句/飞行),平时散步、坐躺时收起。载具五款主题色点换装(manifest 持久化,机械臂与平台同色跟随,激活包实时换肤),击键字符落到平台仪表舱玻璃上。
- 伴学设置页整合:形象区固定 7 张卡——5 个原形态 + Shimeji 卡 + 自制卡 + 「+ 新建」卡。新建弹出选择 自制/Shimeji(悬停显示两者区别介绍);点 Shimeji/自制卡弹出已导入/已制作的包列表,选一个即激活并持久化,列表内可删除、可换载具主题。
- 课程切换新增入口:课程地图顶部的课程名称现在可以点击——弹出全部课程的列表浮层(当前课标亮),点选即切换,不必再去导入课程页;导入页的课程列表照常可用。

### Fixed
- 复习完成后地图上的复习徽章不消失:复习自评(`srs:record`)只发 `state:changed "xp"` 事件、不发 mastery(自评不动 BKT),而渲染层只在 mastery/全量刷新时拉取到期集合——现在 xp/streak 事件也补刷到期集合,自评一次徽章即时缩一次;quiz/exercise 答题同样受益。

### Internal
- ui-test / shots 运行模式的文件目录改指系统临时目录(此前与 dev 共享真实 userData,清理类断言曾误删用户导入的 Shimeji 包)。

## [0.33.2] - 2026-09-12

### Fixed
- 聊天附件缩略图在所有平台显示为裂图:渲染层 CSP 的 img-src 白名单少了 blob:——附件的乐观预览用 blob URL,被 CSP 整体拦截(控制台可见违规警告)。加入 blob: 后预览与历史缩略图均正常(历史走 data: 本就允许)。

## [0.33.1] - 2026-09-12

### Fixed
- 手机(Termux/部分 Node 环境)自定义 bot 向导识图必失败的根治:喂给视觉模型的预览图从 data URL 字符串改为直接字节。字符串形态会被 AI SDK 当作待下载的 URL 走其内置下载器(带 SSRF 防护的特殊 fetch),该路径在部分 undici 版本上直接抛下载错误,请求从未发出,表现为约 2 秒空回复后降级单件贴纸,且失败文案只显示"回复开头(空)"。字节形态由 SDK 直接 base64 编码,不经过下载器,与 Node 版本无关。同因旁证:聊天传图走的是 file+base64 形态所以一直正常。

## [0.33.0] - 2026-09-12

### Added
- 语言学习课程支持(双轴语言模型,issue #15):导入时 LLM 判断课程是否在教一门语言本身(词汇/语法/课文/水平分级特征;判断不准倾向否),被教语言落库到 `courses.language_target`。命中后教学切到"目标语言模式"——讲解、指令、反馈仍用你的界面语言,但课文引用、例句、题目中的语言素材保持目标语言原文出题(此前中文界面学英语,题目和原文会被整体翻译成中文,语言学习失效);对话导师追加语言教学姿态(学习者用目标语言表达时先肯定再纠错、新词注释不整段翻译、随掌握度提高目标语言占比)。英语/日语/韩语/中文等任何语言组合通用(教材书写语言与被教语言独立判断),章节考试与课后练习同一双轴链。已有课程不受影响,重新导入即可生效。

## [0.32.0] - 2026-09-12

### Added
- 思考等级(快速/深入)扩五家:DeepSeek(V4 世代 thinking 参数,none/max)、Kimi(k2.5+ 混合思考开关)、火山豆包 Seed(与 GLM 同款 thinking.type+reasoning_effort)、阶跃 Step 3.x(enable_thinking)、xAI Grok(reasoning_effort,按模型门控——裸 grok-4 传参会报错,自动不生效)。这五家此前芯片禁用;MiniMax(官方无思考开关)与百度(预算式形状特殊)维持不支持。

### Changed
- 19 家 BYOK 预设全量刷新到 2026-09 世代:模型 id/上下文/价格/模态以 z.ai /models(真 key 实测)与 OpenRouter /models(公开端点,445 型)实时返回为准,火山/阶跃/百度/Groq/Together 按官方文档并标注低置信。要点:GLM 补 5.3/5.3-flash(看图,1.3M 上下文);DeepSeek 移除已退役的 chat/reasoner 旧名,V4.1 Flash 支持看图;Kimi k3 旗舰(1M·看图);Qwen 3.5 世代;OpenAI GPT-5.6 系列;Claude 5 世代(fable 5.1/opus 5/sonnet 5);Gemini 3.8;Grok 4.3~4.20;豆包 Seed 2.0;文心 5.0;MiniMax M2.7;Step 3.7。
## [0.31.8] - 2026-09-12

### Fixed
- 自定义 bot 识图定位回归 LLM 调用纪律(走 buildImportModel,与导入管线同源):此前向导识图把裸模型直接发给端点,不带思考开关——glm-5.3-flash 在 coding 端点默认开思考,手机上表现为约 2 秒空回复后静默降级,桌面端则慢到 3 分钟。补 fast 思考档后桌面实测 15~26 秒出合法切分线,关思考形状的请求在手机实测全通(逐字节复刻验证)。切分质量不受影响:坐标提取是感知任务,且下游机器校验链(围栏检查/边缘吸附/栅栏划分)不消费裸坐标。
- 开发模式竞态:`dev:electron` 的 wait-on 只等文件存在,主仓里上一次构建的旧主束会让 electron 抢在新构建完成前启动并加载远古代码(表现为新通道 No handler registered)。现在 dev 启动前先清空 dist-electron,等待条件真正语义化;顺带不再累积上千个历史 hash 产物。

## [0.31.7] - 2026-09-12

### Added
- 看图模型区的自定义 provider 现在可以删除:在身覆盖卡与选用列表都有删除入口(确认弹窗);删除在身覆盖时先自动解除覆盖再删行。

### Fixed
- 手机窄屏下自定义 provider 表单的模型/API key 输入框溢出容器(flex 子项固有最小宽拒绝收缩,补 min-w-0)。

### Changed
- 自定义 bot 识图失败信息现在披露实际使用的识图通道(覆盖名/模型)——主模型正常而覆盖损坏时一眼可见(手机真机排查的产物)。
## [0.31.6] - 2026-09-12

### Fixed
- 自定义 bot 识图对部分 key 档位恒空回复的自动降档:定位请求首发 maxOutputTokens=128k,个别 key 档位不允许这么大的输出上限,端点不报错而是秒回 200 空内容(手机真机:聊天看图正常、向导恒空)。现在空回复时自动降档 8k 重试一次——切分 JSON 本体仅千余 token,关闭思考时绰绰有余。
## [0.31.5] - 2026-09-11

### Fixed
- 手机端自定义 bot 识图「回复开头:(空)」根因修复:向导喂给 VLM 的键控预览此前与原图同分辨率(2K 图即数 MB dataURL),手机网络路径下会被端点秒回空内容。预览现缩到长边 ≤768px(VLM 只回归一化坐标,切分质量不变;真机原图 A/B 实测两种分辨率都出合法切分线),请求体 ~860KB→~110KB,桌面端 20 秒级的识图延迟也同步大降。
## [0.31.4] - 2026-09-11

### Changed
- 自定义 bot 识图「切分线解析失败」的报错现在附带 VLM 回复的原文开头:端点秒回拒绝或空内容时(常见于 key 档位没有视觉权限、端点剥离图片输入),不用再猜原因。
## [0.31.3] - 2026-09-11

### Fixed
- 自定义 bot 识图不可用时的兜底贴纸此前直接用原图,绿幕背景原样带上;现在键控掩码在手就先抠掉背景并裁到内容包围盒(脚线=真脚,不再被画布边距稀释)。
- 修复「明明配了识图模型却提示不支持看图」的常见情形:GLM 预设缺 glm-5.3-flash 条目(该模型实测支持看图),已补入 GLM/CodingPlan 两个预设并标记 vision;「不支持看图」的报错改为给出可操作路径(自定义模型勾选「支持看图」/配置多模态覆盖);向导降级提示去掉过时的「几何切分」措辞。
## [0.31.2] - 2026-09-11

### Fixed
- 手机端新建 bot 对「IEND 后带杂尾」的 PNG 必报错(unrecognised content at end of stream):生成站导出的图常在结尾带元数据/填充字节,桌面解码器宽容从未复现,手机端纯 JS 解码器严格拒绝。现在解码前按 chunk 结构自动截掉 IEND 之后的杂尾;真正截断/损坏的文件仍诚实报错。
## [0.31.1] - 2026-09-11

### Added
- 自定义伴学 bot 手机端制作支持:切分管线的 PNG 解码/编码改为双后端(napi canvas 优先;Android 无预编译二进制,自动落 pngjs 纯 JS 实现),Termux 本机可跑完「新建 bot」三步向导全链,产出与桌面端逐像素一致;桌面路径字节零变化。缩略图缩放统一为面积平均实现(此前各平台用各自的重采样滤波),不同设备上的卡片缩略图也逐像素一致。
## [0.31.0] - 2026-09-11

### Added
- **自定义伴学 bot(CompanionPack)**:设置 → 伴学形象栏「新建」进三步制作向导——①准备角色原图(只在本地,不上传);②一键复制专为切分管线优化的 Q 版立绘 Prompt(特征锁定:发型/瞳色/服装/配饰/配色 + 二头身 + A-pose 张臂 + 纯色抠像背景;豆包/即梦/ChatGPT 直达按钮);③导入生成图自动切分成头/身/双臂部件(识图折线,失败自动降级几何/L1 整图,全程本地),预览后命名即保存为伴学第 6 形态,学习行为(拍臂/口型/朗读跟句/庆祝)与内置五形态完全共享。
- **多 bot 管理**:每保存一个 bot,形象栏持久化一张卡片(缩略图+自定义名字);点卡片切换使用,右上 × 删除(确认弹窗);重导同一张图幂等不重复。
- **悬浮载具**:自定义 bot 站在一架程序化机械飞行平台上(金属三层面+仪表舱+三喷口火焰,飞行时加力)。五款主题对应内置五形态设计语言(小焰熔岩橙/霜绒冰蓝/苔芽/星尘紫夜+星点/墨墨漆黑+朱砂),制作向导里选择,形象栏卡片左上角色点随时可换(含银灰中性款),切换即时生效。
- **朗读指向自动校角**:自选立绘的手臂角度千差万别,导入时自动量测"肩→手尖"方向,朗读跟句指向按目标角−静息角求差修正,A-pose 素材不再指偏。

### Fixed
- 自定义 bot 卡片缩略图与身体定位偏心(壳层航灯悬空绿点+布局坐标混用画布宽高两处根因);部件白描边在深色曲线处凹凸不平(抗锯齿逐列抖动被膨胀放大,现膨胀前先平滑)。

## [0.30.0] - 2026-09-09

### Added
- 设置页「数据」区:从 dsh 插件迁移学习进度——桌面版自动探测本机 `~/.dsh/lookatstudy-plugin/state.json` 一键导入,任何平台(含 serve/手机浏览器)可上传 state.json 文件导入。**全量迁移**:课程(含正文/摘要/双语翻译)、进度、per-KC 掌握度、SM-2 复习、考试星数、康奈尔笔记(画线+注释,quote 优先当画线文本)、黑板产物(概念图/对比表/流程图/代码讲解;guess 类型无画布对应,过滤并计数披露)、学习者记忆(全局风格+课级模式+课级 gap 三槽)、卡点日志、XP 增量合并、streak 取较大;map 模式(同标题同结构既有课)只写进度与笔记/卡点/记忆,不碰既有正文/摘要/翻译。导入前自动备份数据库,重复导入安全,兼容插件全部历史 state 版本(v1/v2)。与 AI 的对话历史不迁移(源数据在 dsh 侧会话存储,不在 state.json)。CLI 脚本(`scripts/import-dsh-progress.mjs`)保留给无 GUI 场景(核心进度)。
- dsh 插件版进度迁移脚本(`scripts/import-dsh-progress.mjs`,零依赖 Node 单文件):把 dsh-plugin-lookatstudy 的 `~/.dsh/lookatstudy-plugin/state.json` 学习进度(课程结构+正文、per-KC 掌握度、SM-2 复习、考试星数、XP/streak)迁入独立版数据库。自动备份原库、幂等可重跑(重复运行只刷新进度)、同标题同结构课程直接写入不另建副本;XP 增量合并防重复累加。

## [0.29.0] - 2026-09-09

### Added
- 三栏布局拖拽调宽:课程地图 / 导师对话两栏的栏间边界可拖拽调整宽度(右栏笔记吃剩余空间),宽度经 settings 持久化,重启/重载后保持;双击手柄恢复响应式默认。钳制视口感知(可调区间 左栏 240–480px / 对话栏 480–1100px,且恒不把笔记栏顶出屏幕——窗口后来变小会把旧定制宽自动压回预算内)。触屏手柄命中区 44px,细指针收窄 12px;拖拽期间宽度直写不经过 React 重渲染,左栏物理岛按 100ms 节流跟随重建。([#14](https://github.com/Kaiji-Z/LookatStudy/issues/14))

## [0.28.0] - 2026-09-02

### Fixed
- 伴学(Companion)朗读跟句避让:障碍行盒从"已播前缀"改为**整条显示句**——长句被强断成多块时,伴学只让开正在读的小片段、身体压住同一句已高亮未读行(v11.5"生物不压正在读的句"在多行满宽句上失效,实机复现)。`shared/speech-text.ts` 新增 `displayGroupSpanAround`(句界判定与 splitSentences 同源,零第二份标点表),`highlightText.ts` 同步登记整句 Range(前缀 Range 仍只管高亮,职责分离);记笔记(writing)落点同理改为避让画线所在段落的逐行行盒,不再盖住同行/邻行正文。

### Changed
- 伴学视觉打磨(实机逐状态截图审查驱动):星尘(astro)形态外轮廓改亮缘描边(家族"暗描边"语法对暗色身体的反转延伸)——旧深紫描边与左栏夜空几乎同色,地图上整体隐身;纱帘待机分档,左栏(锁定深色)下 0.3→0.55 透明度+轻模糊让待机点重新可辨,内容栏浅底维持原样;左栏待机空地挑选(`pickPerchBase`)净空计入栏缘,空旷地图不再选中贴分界线的边缘列(身体压线的"挤墙角"观感);庆祝召唤栖位(`celebrationPerch`)落点外推 +0.4×size,身体左缘不再骑在 origin 所在行(答对题时压住选项/题干文字)。

## [0.27.0] - 2026-08-31

### Fixed
- **AI 导师手写假工具标记导致掌握提议无卡片** —— 真实事故:默认思考档下模型不真正调用 `mark_mastered` 工具,而是在正文里手写「[工具调用已执行] mark_mastered → …」假标记(模仿系统注入历史的标记格式),学习者界面上没有确认卡片、无按钮可点。base prompt 双修:①工具清单补 `record_answer`/`mark_mastered` 的使用指引(此前只列 6 个展示型工具,模型对"怎么发起提议"的唯一参照就是历史标记格式);②新增反伪造条款——标记只能由系统注入历史,正文手写不产生任何界面产物,发起提议的唯一途径是真正的工具调用。verify-agent-locale 新增"手写标记事故锁"断言(工具清单点名 + 反伪造关键句不被误删)。

### Changed
- **base prompt 三级分层重构(红线→行为→偏好)** —— 指令密度随事故条款只增不减会稀释模型遵守率(手写标记事故的诱因之一),基座提示词从单体补丁堆重组为三级:【安全红线·最高优先级】(防幻觉+工具调用真实性,显式声明冲突时以本段为准)→【教学行为】(模糊提问+教学工具使用)→【回答排版·偏好级】(自声明次级地位)。全部条款原句保留,仅重组结构与优先级标记;verify-agent-locale 同步新基线并新增"三级分层结构锁"(分块存在性+顺序断言,closed-loop 破坏验证通过)。层间协议沉淀 `dev-docs/PROMPT-LAYERS.md`(四层组装职责边界+层间契约:策略层指挥的行为必须在工具层有对应指引)。

### Added
- **base prompt 英文本体(非 zh 组装 i18n 落地)** —— 修复评价定位的单语弱点:此前非 zh locale 只追加一句英文语言指令,整套行为约束(红线/工具/排版)仍是中文,英文模型等于用中文指令理解规则再用英文输出,指令遵循质量隐性折损。现在 `buildBaseAgentPrompt` 非 zh 分支整包换英文本体,与中文版三级分层逐段同构;zh 中文本体逐字节回归锁不变。「[工具调用已执行]」标记字样在英文版保留中文原样(系统注入历史的标记就是这个格式,英文解释必须引用原字样才对得上号)。verify-agent-locale 新增英文本体断言(三级同构/红线双条/反伪造条款/工具清单点名/零中文段残留);新增 live-test-lang-parity 双语行为等价测试(同一收尾场景唯一变量=locale,断言双语下都真调 mark_mastered+零手写标记+输出语言跟随),实测 PASS——en 组连 tool-call rationale 也跟随英文。
- **收尾提议行为测试(live-test-mastered-proposal)** —— 补上行为验收的洞:文案存在性断言(verify)锁不住模型行为,收尾提议场景此前零行为覆盖。默认思考档(事故档位)真实调用 LLM,断言①必须发出真正的 `mark_mastered` tool call②正文不得手写「[工具调用已执行]」标记;历史消息刻意包含工具标记行(复现事故诱因)。system prompt 从 `buildBaseAgentPrompt` 真源导入(prompt 改动自动跟随)。实测通过:默认档下模型正确走工具调用,rationale 引用 KC 掌握度/测验覆盖/费曼复述。

### Added
- **对话历史 token 预算裁剪** —— 修复评价定位的长上下文弱点:装配层此前每轮全量注入对话历史(全量消息+工具标记追加),长对话成本与窗口压力线性增长,最终撞上下文上限直接 400。`runAgentTurn` 装配时对历史**从最新往回按预算保留**(最旧先丢):预算=(窗口-输出预留4096)×0.6-固定开销(system 三块,与实发同源);窗口解析抽成 `llm-client.resolveActiveContextWindow` 统一出口(context-usage 输入框用量表与装配共用,防"装配窗口"与"展示窗口"漂移),未知(null)保守 32k;minKeep=2——当前问题与最近一轮回答永不被裁。裁剪发生在 preparedMessages 构造前,400 保险丝降级快照自动基于裁剪后历史零漂移。纯函数 `shared/history-budget.ts` + verify-history-budget 9 用例(含 minKeep 硬保底/恰好压线/纯函数契约/源级接线守卫);渲染层用量表叠加历史不裁,读到略高于实发的保守值(高估无害)。

## [0.26.0] - 2026-08-24

### Removed
- **思维导图(markmap)功能整体移除** —— 讲解区 Brain 按钮与 markmap 脑图视图退役。移除理由(用户判断):正文分了标题的结构是显而易见的,不需要再画一张;正文没分标题时,截首句生成的节点图又看不懂——两头都不讨好;而对话产物系统里的 LLM 概念图(show_concept_map)已经能按内容语义生成真正的概念结构图,覆盖了这个场景且质量更高。markmap-lib/markmap-view 依赖从 package.json 删除(安装体积与移动端包瘦身),verify-build-manifest 改为守卫产物零 markmap 残留,测试套件 109→108。

### Changed
- **抽屉按手机最小宽适配** —— 设置/复习两个抽屉的宽度本来就是全随视口(手机端全宽,桌面端只是上限帽),这轮补齐的是**内部布局的手机端保障**:设置页伴学形态选择从固定五列网格改为自动换行(420px 视口下五列每格仅约 57px 必然挤压),连接测试结果行允许换行(长错误文案不再撑破)。新增真 GUI 断言:窗口压到 420px(手机浏览器视口,不受桌面窗口 560px 最小宽保护)分别开两个抽屉,断言零水平溢出;源级守卫锁抽屉宽度必须视口相对。

### Added
- **伴学 v13:标题栏也是居住空间** —— 左栏不在场时(窄屏 T3 未选左栏/未选课程/T2 收起左栏)的家从"左缘停靠"升级为标题栏栖息地:伴学缩小到 44px 在标题栏横向缓游(约 40 秒一个来回),与栏内按钮/输入框重叠时自动半透明+点击穿透(不遮按钮),可以随手拖到标题栏任意位置;拖出标题栏松手则恢复该栏体型,留在放置处 ±22px 小范围徘徊(不回家、不满屏游,用户觉得遮挡自然会再挪),左栏回场时自动恢复常规回家。左缘停靠仅保留朗读跟句悬空时的一处兜底。
- **召唤名单再扩展:流式思考也飞来** —— AI 流式回答期间伴学飞到输入卡上空(与聚焦输入框同一位置)做托腮思考,流式结束经防抖回该去的地方。表情/姿势复用既有 thinking 链,零新增资产。

### Fixed
- **加笔记后的多余停留** —— 划线加笔记时伴学飞到新画线旁做记录动作(此为既有行为),但动作结束后要先在讲解面板右上角停满 3.5 秒防抖窗才回家。现在笔记动作结束直接回家(写作动作的 2.2 秒本身就是驻留);朗读结束仍走防抖(别刚停读就抖走)。另:点击右栏"笔记"标签页不再召唤伴学——切标签不是记笔记。

## [0.25.0] - 2026-08-23
### Added
- **召唤名单扩展:听写也飞来,答对庆祝/解锁也飞来** —— v12 召回制的召唤面补齐:①听写进入语音模式即算中栏信号(按住说话时伴学飞来输入卡上空陪伴),此前只有键盘聚焦召唤;②答题答对(题卡/复习自评)与节点解锁触发庆祝召唤——伴学飞到事件源旁(题卡右上/解锁球旁)庆祝约 3 秒再回落回家,事件坐标随 celebrate 总线下发(`origin`),答错/其他高光不召唤(原地特效不扰动)。锚点健壮性两守卫:解锁球的 rect 必须真在视口内才携带(进度数据二次加载时球可能还虚拟化在屏外,负坐标锚点会让伴学朝屏外冲刺,ui-test 取证修复);庆祝落点 `elementFromPoint` 取不到宿主元素时(屏外/未布局)不召唤,绝不兜底猜栏。考试答题中不抢陪考位。

### Fixed
- **ui-test 隐藏窗口 rAF 停摆(伴学动画断言假红)** —— ui-test 的无头窗口从未 `show`,拿不到合成器 begin-frame:rAF 先被降为约 1 秒一帧、约 16 秒后完全停摆,伴学冻死在游走半路,exam-perch 等位置断言读到永不更新的 transform(假红;此前的 `backgroundThrottling:false` 只救定时器救不了合成器)。修复:非截图模式下透明 show(合成器全速,视觉仍无头);取证用每帧快照(帧序号/时间戳/可见性)锁定"帧间隔严格 1016ms 后全停"的铁证。真 GUI 53 项全绿(清理插桩后复跑确认)。

### Changed
- **伴学伙伴 v12 召回制:游走只在左栏,中/右栏有事才到,办完回家** —— 用户实测反馈:伴学闲时栖在中栏/右栏会遮挡阅读。新契约把"陪伴优先"翻转为"召唤制":自由游走只发生在左栏地图(原跨栏游走退役);中/右栏只在有事时到场——输入框聚焦(打字陪伴)、整课朗读(跟句指向)、划线记笔记等信号触发飞来,信号结束经 3.5s 防抖后飞回左栏。左栏不在场(手机单栏/左栏收起/空态)的家改为**左缘停靠**(半身探出屏幕边缘等事),替代原"整窗游走";手机端由此同一套语义解决:有事从左边飞入,办完飞回左边。朗读但跟句锚未就绪时退到讲解面板右上肩停靠,不再游进文章正文;跟句悬空兜底同款。**拖拽落点修复**:松手后 rail 物理刚体同步到落点——旧实现滑翔目标是拖拽前的旧刚体坐标,观感是"回原点";现在从落点连续飞往职责锚或回家,全程限速滑翔不瞬移,新增回家巡航档(比赶场慢、比闲逛快,有来有往)。真 GUI ui-test 全绿(空态左缘停靠坐标实测吻合、聚焦飞中栏、朗读去右栏、T3 切栏单生物);破坏闭环四向见提交记录。

## [0.24.0] - 2026-08-23
### Added
- **设置页显示版本号** —— 底部新增"关于"分组,版本行显示当前构建的版本(取自 package.json,构建期固化,与正在运行的构建严格一致),点版本号跳 GitHub releases 查看该版更新内容。中英双语,懒加载 chunk 内零主束增量。

### Fixed
- **EPUB 出版社形态三修(沉思录真书驱动)** —— 用户样本(上海译文《沉思录》)暴露三个新形态问题:①解析器无标题兜底自己在编造"第 N 章"(对用"卷"的书双重失真,且假标题作为大纲权威喂给 LLM 档,把唯一能救场的层也毒掉);②出版社 epub 的"短扉页(带卷标题)+紧随的无标题正文页"两文件结构配对失败,12 卷被拆成 12 个短扉页课+12 个无名正文课;③版权页/链接目录页成了课。修复:兜底改"未命名章节"交 Step4 按内容主题命名;扉页配对(短扉页+紧随无标题正文合并,后章有标题绝不合并,已吞并的不连锁);版权页按著录字段密度(书名:/作者:/ISBN:≥3)过滤、目录页按链接密度(≥60% 行是链接)过滤;出版社宣传小页无高置信信号按原则留给 Step4 LLM(提示词新增"书籍的前置/外围小页"规则)。实测沉思录 27→13 章(12 卷配对齐整),Gutenberg 8 书语料零回归;verify-epub-parser T11-T15+沉思录本地语料入核查;破坏闭环三向(配对禁用/编造回归/字段阈值)见提交记录。

## [0.23.1] - 2026-08-23

### Added
- **导入测试补全程:真实来源一路验到课程落库** —— 此前 arXiv/网页/EPUB/docx 的真实链路核查只测获取与解析层,LLM 结构化与落库层只有手工桩(形状太理想),层与层的接缝没有真实形状流过。两层补齐:①fixture 回灌——真实拉取的 arXiv 论文(PDF 提取的作者挤行/四级标题怪形状)与网页文章 markdown 存进 `scripts/fixtures/`,verify-import-sources 新增 T8-T10 在 CI 里用真实形状跑完整管线落库并断言课程形状(章节/课数区间/正文非空/保真率);②live-test-import-sources 新增全程落库两档——无 key 降级档(arXiv URL/EPUB 真书/docx+md 文件夹→规则结构化→落库)与有 key LLM 档(按 .env 端点建 custom provider 跑真实 Step2/4,与降级档形成结构对照)。破坏验证闭环(截断分段阈值→T8/T9 红)。实测对照:arXiv 论文降级档 11 章 11 课 vs LLM 档 4 章 11 课(LLM 语义分组真实生效);顺带发现 EPUB 兜底分课会把 Gutenberg 版权页当一课(已知待修)。

### Fixed
- **导入管线四路真实样本健壮化(PDF/网页/字幕/PPTX,采样→量化→修→双锁定)** —— 与电子书同轮的方法论推广到其余四条解析路径,每条:真实多样本语料量化特征 → 修高置信度规则问题 → live 语料套件(gitignored 缓存,CI 外可重跑)+ verify 合成 fixture 双锁定 → 破坏验证闭环。①**PDF**:`normalizeRadicals`——pdf-inspector 对中文 PDF 输出康熙部首区字形(U+2F00-2FDF,"手"变"⼿",画线/朗读/检索全断),双引擎出口统一逐字符 NFKC 归一;6 真样本语料核查部首零残留,扫描版诚实空串。②**网页**:`stripTailNavigation` 尾部站点模板指纹清理(搜狐"返回搜狐,查看更多"行/阿里云侧栏三行/行内导航后缀/CSDN 裸图路径行)——原则:规则只删跨文章稳定的机器生成模板,作者自己写的推广段是正文(实测教训:按"欢迎关注公众号"做规则把 CSDN 作者亲笔推广段误删过),尾部语义边界交 Step4 LLM 判断(prompt 新增"网页来源的正文边界");知乎 403 诚实报错。③**字幕**:`parseSubtitleToText` 三修——YouTube 自动字幕滚动窗重复(cue N+1 首行复述 cue N 尾行,旧相邻去重挡不住,成文每句出现两遍)近窗去重修;中文字幕逐句 join 空格污染(真语料实测 78+262 处 "汉字 空格 汉字")CJK 感知接行修;yt-dlp 落多语言字幕取件 readdir 字母序让 en 永远压过 zh-Hans 的优先级 bug 修;附带 HTML 实体解码/[Music] 封闭集整行标记/行首 >> 换说话人标记。④**PPTX**:officeparser 的 table 节点此前被整层忽略、表格文字全军覆没(真实课件表格极常见)——`tableToMarkdown` 转 GFM markdown 表进正文,竖线转义防破表,占位符未填的全空表整张跳过;12 个真 PowerPoint fixtures(含断关系项/零页/无元数据病理件)零抛错,图表页文字不提取仍为已知局限。新增 4 个语料核查套件 live-test-{pdf,web,subtitle,pptx}-corpus.mjs + verify 三处扩断言(verify-pdf-text T4-T7 / verify-html-article T6-T11 / verify-video-import T4b-T4d / verify-pptx-parser T4-T5);各档破坏闭环见提交记录。

- **电子书导入的章节错位与"第N章"编造(两层失真根治,8 本真书采样驱动)** —— 用户观察:电子书课程的"第N章"标题经常错误、与内容对不上。根因两层:①`epub-parser` 假设"spine 文件=章",但 8 本 Gutenberg 真书采样显示 5/8 是多章一文件(傲慢与偏见 15 文件装 61 章、白鲸 27 装 135),章号还常是裸文本行(原书 html 里章号不是标题标签)——旧逻辑标题取文件 toc 标签(常是末章号+引语),内容从首章开始,错位;②Step4 prompt 要求"每个 section 给中文标题",对英文书 LLM 按惯例编造"第 N 章"式编号。修复:`sanitizeEpubBody`(Gutenberg 头/尾块截断+1894 插图版装饰行清理+空标题行清理)+ `splitChaptersInBody`(CH/Letter 标记 heading 或裸行两形态,裸行限行长防误切;罗马数字/裸序号须连续递增 ≥3 才切;license 文件单标记也切以救回末章,大内容保为附录;目录页/元数据小页不成课),拆后标题=首个真章标记;prompt 加"章节标题忠实原则"(大纲标题是权威,原书无编号体系不得发明"第N章")。方法沉淀:采样语料核查套件 `live-test-epub-corpus.mjs`(8 本真书,断言 H1 对齐零错位/license 零残留/章数带宽)+ verify-epub-parser T5-T10 合成 fixture 锁拆分行为(CI 无网络)。实测:P&P 71 章 71 课课课对齐(旧 15 章全错位),Metamorphosis 精确 3 章,8/8 书 license 清零;破坏验证闭环(裸行识别关掉→三测红)。
- **种子课程内容全量核对** —— 六课落在产品现状后面的过时表述按当前设计重写(中英双语同步)。

## [0.23.0] - 2026-08-23

### Added
- **异步会话:AI 思考中自由切节点,原会话后台继续输出** —— 流式从"跟视图"改为"跟 thread 走"。此前 chat:part/done/error 事件不带 threadId 且流式状态全局单值,流式中切节点会把 A 节点的回答混进 B 的消息列表、done 错换 B 的消息 id、B 的输入框被全局锁死——"切了节点会话混乱要刷新"的根因(手机端观察,桌面同病)。现每个 thread 一个流式桶(`stream-buckets.ts` 纯函数):事件按 threadId 路由进桶,跨 thread 零污染;切走后原 thread 后台继续累加,切回时缓存原样恢复(流式中间态不落库,缓存优先于重拉);LRU 保留 8 桶,流式桶永不淘汰;同 thread 流式中仍拒发(Stop 钮),跨 thread 自由开新会话。指示:会话 tab 转圈、地图球右上转圈(事件携带 focusNodeId)、地图提示条改"后台回答,可随意切换节点"。主进程 per-thread AbortController 原本就绪,零改动。手机实测四场景实锤:流式中切节点输入框解锁/双节点并行流式/视图内容零串扰/切回原节点回答完整。

### Fixed
- **手机端输入框弹出菜单排版错乱** —— 触屏粗指针适配里 `.composer-toolbar button { min-width:40px; max-width:44px; … }` 是后代选择器,把思考强度/模型切换菜单的菜单项(按钮 DOM 挂在工具栏里)一并钳成 44px 窄条,手机打开菜单即文字挤压成方块。修复:选择器加 `:not([role="menuitemradio"]):not([role="menuitem"])` 排除菜单项(触发钮无 role、菜单项带 role,两者恰好可分),触发钮的 40px 图标化命中不变;模型菜单与上下文弹层补 `max-w-[calc(100vw-1.5rem)]` 视口保护(与思考菜单同款)。新增 verify-composer-touch-menu 守卫(选择器排除/菜单项 role/视口保护三段,破坏验证闭环)。

## [0.22.1] - 2026-08-22

### Changed
- **入口包瘦身(内部优化)** —— 渲染层主束 `main-*.js` gzip 397KB→276KB(-30%):非首屏重组件(设置抽屉/考试视图/命令面板/课程搜索/脑图/AI 产物渲染器/黑板画布/复习自评卡/语音面板)改 React.lazy 按需加载;数学插件集(katex+remark-math+rehype-katex)收口 `lib/math-plugins.ts`,只对含公式内容动态加载,插件序 raw→sanitize→katex 不变。启动不再为"暂时用不到的界面"买单,手机 web 模式同步受益。
- **lint 清零(内部优化)** —— oxlint 52 条警告(未用导入/死代码/冗余转义/unicorn 规则)全部清零,未关闭任何规则;套件数三处文档漂移(106/99/100→107)一并对齐。
- **伴学流式思考姿势:歪头改托腮** —— AI 流式回答期间伴学从"整机歪头 -5°"(悬浮中容易被误读成飞歪了)换成明确的手托下巴+头部微倾慢摆:身体保持水平、悬浮浮动照常,与飞行倾角(banking)的视觉语义彻底分开。卡点指向反应(记忆联动"就是这里")同步换用同款托腮姿势。verify 守姿势断言+CSS 接线。

### Fixed
- **公式字体被 CSP 拦截** —— CSP 缺 `font-src` 指令,KaTeX 打包进 CSS 的 `data:font/woff2` 内联字体被 `default-src 'self'` 全部拦下,公式字形退化到系统衬线字体(桌面 Electron 与手机 web 模式同源同病)。补 `font-src 'self' data:`;verify-math-render 新增 T6 把它与 `img-src data:`(base64 内联图,同类旧修)一并锁死。

### Security
- **生产依赖高危漏洞清零** —— `npm audit --omit=dev` 4 high → 0(零破坏性升级):drizzle-orm 0.38→0.45.2(标识符转义不当 SQL 注入);undici 5.29→6.28.0 经 overrides 全链生效(HTTP 响应解压链资源耗尽等);officeparser 内嵌 pdfjs-dist 6.1.200→6.2.108(恶意 PDF 任意 JS 执行)。不升 ai@7(技术栈锁定 v5);余 7 条 low 均为 @ai-sdk/provider-utils 资源消耗类,待上游 v5 线修复后跟进。

## [0.22.0] - 2026-08-22

### Added
- **伴学竖线眼** —— 五形态全表情统一为 EVE 式竖圆棒眼(旧圆角矩形瞳孔眼退役),情绪改由棒的长短/粗细/浓度表达:常态双竖棒、惊讶拉长收细、思考左短右长、聆听微短、睡觉两粒短淡点。竖线的两种变形:开心/欢呼/得意=弯棒上拱弧(^_^ 笑眼),鼓脸余怒=旋横 90°(-_- 无语眼)。视线跟随鼠标升级为整眼平移(棒渲染进瞳孔组,跟随幅度放大到 5/3px 可感知);眨眼压扁竖棒成短点,与口型/打字动画链零冲突。verify T15 守竖线词汇+变形串+视线幅度。

### Fixed
- **拖选浮钮:松手才显示 + 分端定位/尺寸** —— 「提问这段 / ✏️ 加笔记」按钮改为选区**选定后**才出现:拖选/调整选区途中一律隐藏(指针路线再也不会被按钮卡断),桌面松开立即落位,手机拖选柄松开按 600ms 稳定窗口落位(拖柄途中的短暂停顿不弹)。定位分端:桌面在选区最后一个字右侧(多行选区跟随末行行盒,不再悬在整块选区外接框右缘中部),手机锚选区**下方**——同时避开拖选手柄(原右侧锚点正贴着手柄,抓柄会误触)与上方原生选择菜单。按钮组固定单行永不换行;触屏端放大到 44px 手指命中底线,桌面维持紧凑。讲解区与对话消息两处同款。

## [0.21.0] - 2026-08-22

### Added
- **讲解区思维导图(markmap)** —— 讲解内容一键切脑图:工具栏新增 Brain 按钮(朗读按钮旁),把当前课的标题/列表层级渲染成可折叠交互脑图——课前扫结构、课后回忆框架都有了抓手。画布复用黑板同款 CanvasStage(拖拽/双指缩放/双击适屏),节点点击折叠由 markmap 接管;分支线按深度吃应用色板,文字走 ink token,双主题自适应。代码块/图片在脑图侧剥离(`mindmap-markdown.ts` 纯函数:围栏→「代码块」占位列表项、图片取 alt 文字——结构概览不要内容噪声);markmap-lib/markmap-view 全部懒加载,主束零污染(build-manifest T4 断言在场)。verify-markmap(预处理纯函数/transform 真集成含确定性/接线守卫)+ 破坏验证 + ui-test 真渲染断言(Brain 切换往返)。
- **mermaid 流程图 ELK 布局** —— AI 画图(draw_diagram)产出的流程图换 ELK 布局引擎(正交路由,复杂流程的边交叉显著少于原 dagre):渲染层把 `flowchart`/`graph` 前缀改写为 `flowchart-elk` 再喂给 mermaid,**LLM 出题提示词与语法修复回路零改动**(继续产出/修复原版语法);sequenceDiagram/stateDiagram-v2 等其他图类型不受影响。代价说明:官方布局包 `@mermaid-js/layout-elk` 发布件内联自带 elkjs 0.9.3(644KB gzip 懒 chunk,与概念图的 elkjs 0.12 无法去重——已知情接受双份),只在首次看流程图时加载一次,主束零污染(新增 verify-build-manifest 断言:主束不得内联 elkjs/shiki/mermaid,elk 懒 chunk 唯一)。verify-mermaid-elk(改写纯函数 13 例+真 parse 集成+接线守卫)+ 破坏验证 + ui-test 真渲染断言(ELK 生效判据=mermaid 的 dagre 兜底 warn 缺席)。
- **全应用代码语法高亮(shiki)** —— 讲解区与 AI 对话的代码块、代码逐段讲解产物从纯文本灰升级为真语法高亮:shiki + 纯 JS 正则引擎(零 WASM、不碰 CSP)懒加载,主束零增加(core+引擎+精选 35 门常用语言全部按需 chunk,未知语言诚实回退纯文本);**双主题零闪烁**——高亮 HTML 同时携带暗/亮两套颜色(CSS 变量),切主题只换 CSS 不重跑;GitHub 亮/暗配色,代码块面板沿用应用 surface 设计。代码逐段讲解按行着色,行号/标注点击交互不变。安全:输入永远是已净化文本、输出自带转义(XSS 面不扩大,KaTeX 同款渲染层信任模型),rehype-sanitize 链零改动。verify-shiki 6 组 + 破坏验证 + ui-test 真渲染断言(.shiki 节点在场 + 主题切换 computed color 翻转)。
- **概念图 v2(ELK 引擎 + draw.io 皮肤)** —— AI 概念图产物整体重做:v0.12 的手写径向布局(空白与拥挤并存、边交叉、无分组、单色调)退役,换 elkjs——draw.io 新版同款 Eclipse Layout Kernel(懒加载 chunk,不动主束)。`show_concept_map` 新增可选 `groups` 分组字段,AI 可以声明概念分组;未声明时按邻接关系兜底聚类,密集关系图不再摊成一张大饼。视觉换 draw.io 经典词汇:同色系"浅填充+深描边"五色色板(暗色主题明度反转同色相)、分组=带标题栏的容器盒、连线=正交路由(直角折线绕开盒子)+箭头、边标签=胶囊白晕压线可读、hub(度数最大)更大更粗,入场 stagger。verify-artifact-cmap-v2(确定性/零重叠/组包含/边端点贴节点边界/边界防御)+ 破坏验证 2/2;边端点断言防 elkjs `INCLUDE_CHILDREN` 下组内边坐标系(hoist 到根+container 字段)错位这类回归。
- **图产物语法自动修复** —— AI 画图(draw_diagram)偶发 mermaid 语法滑丝,此前学习者只能看到源码 fallback;现在渲染失败会带解析错误自动回主进程让 LLM 定点修复(只修语法不重画,一轮封顶),修好自动重渲,会话内缓存修复稿不重复调用;修复失败或未配模型时保持原 fallback,绝不白屏。出题侧同步升级:draw_diagram 提示词加图类型选型指南(流程/时序/状态按内容选)+ 标签引号规则(中文/括号 label 必须引号包裹——裸括号是渲染失败首因,防患于修复之前)。思想取自 archify 的"生成→验证回执→带错修复"循环。verify-diagram-repair T1-T5 + 破坏验证 2/2。

## [0.20.0] - 2026-08-22

### Added
- **PDF 公式视觉转写(实验,默认关)** —— 导入 PDF 时自动检测"公式密集页"(文本层里数学字形密度/符号汤行占比双信号),把这些页整页渲染成图,交给设置里配置的看图模型转写成 LaTeX Markdown,再并回文本层——文件夹导入与 arXiv 链接两条路都接通。三层门控(flag_math_vision 默认 off → 视觉覆盖已配置 → 密集页命中)任一不满足都诚实回退纯文本层并留进度说明;单页渲染/转写失败留文本层不炸整本,Android/Termux 无 canvas 预编译同样自动回退;转写结果按 sha256(pdf+页+模型) 进程内缓存,重导零二次调用。verify-pdf-math-vision T1-T3 + live-test 真模型 4/4。内部:generateTextWithTimeout 支持 messages 多模态输入,@napi-rs/canvas 加入主束/移动束 external(Electron 打包依赖)。

## [0.19.0] - 2026-08-22

### Added
- **数学公式渲染(讲解/对话全支持)** —— 讲解区与 AI 对话接入 KaTeX(remark-math + rehype-katex,插件序 raw→sanitize→katex,产物不经消毒器、XSS 面不扩大):行内 `$x^2$` 与行间 `$$..$$` 渲染成排版公式,LaTeX 原生 `\(..\)`/`\[..\]` 记法自动归一(代码围栏内不动);渲染失败该段退回原文显示,不崩整篇。**画线与朗读跟句对公式课不断裂**的关键:文本模型跳过 KaTeX 视觉字形层、只收 MathML annotation 的 TeX 源,与 markdown 源在匹配层天然对齐。网页课里 KaTeX/MathJax 渲染过的公式在导入时回收成 `$..$` 记法(此前直接变乱码)。verify-math-render 新套 T1-T5。
- **公式朗读口语化** —— TTS 念公式不再"反斜杠 f-r-a-c":合成侧规则表把常见记号转中文口语(`x^2`→"x 的平方"、`\frac{a}{b}`→"a 分之 b"、根号/上下标/希腊字母/关系算符齐备,未知宏逐字母降级),四档引擎与系统档全生效;**只转换喂给引擎的文本**,逐句高亮与匹配层继续吃原文——念的是人话,亮的是原文。
- **出题支持 LaTeX** —— 练习与章节考试的出题提示词放开行内/行间 LaTeX,数学题的题干与选项渲染成公式(判分逻辑不变)。
- **考试时伴学静栖计时区** —— 开考后伴学钉在计时条旁陪考:不漫游、不进物理世界,庆祝动作(出拳/跳跃)、点球互动、吹哨召唤、击键压缩全部静默,只留 800ms 的轻表情;生成题目/就绪页没有计时条时照常活动(绝不隐匿),交卷即恢复。verify-companion T28 + ui-test 落位断言。
- **每题限时动态放宽** —— 章节考试 60/90 秒二档退役,改为按题干内容实时计算:45 秒基础 + 中文字数÷5 + 英文词数÷3 + 选项数×8,含代码块或 LaTeX 公式再各加 25 秒,上下限 60~300 秒。短题不拖沓,长题干/公式题给足(300 字长题约 137 秒,800 字带代码约 270 秒);限时只在答题时计算,历史成绩回顾零迁移。verify-exam T3 重写。

### Fixed
- **讲解区朗读的屏幕不再钉死在超长段落顶部** —— 网页存档类课程(mathematics-for-machine-learning-and-data-science 一课实测)的正文由 HTML 转换而来,没有空行分段,一个"段落"可达上万像素高;朗读跟随的滚动锚点此前取**整段元素盒**并 `scrollIntoView(block:center)`,而对比视口还高的元素浏览器只能顶到段首——高亮逐句下行,屏幕纹丝不动。现在按**句子自己的首行盒**(Range client rect)判定与居中,视野离开 48px 缓冲带才平滑滚动,讲解区与对话流两处同款修正。verify-speech-split 新增 T12 守卫。

## [0.18.0] - 2026-08-21

### Added
- **吹哨召唤伴学** —— 点击左栏地图的空白处(球/按钮/路牌不算),伴学飞到点击处右上悬停,挥手应答"来啦"(一声轻快的提示音)。拖动/滚动手势的松手不误触(位移 >6px 判定为手势);吹哨会把它从任意栏叫回左栏,悬停约 3 秒后回归日常。哨点自动避开标题栏禁入带(见下)。verify-companion T26 守链。
- **标题栏禁入带(伴学永不进标题栏)** —— 三层守卫:①左栏物理世界接**硬天花板**(撞线反弹,风/球/扔掷都顶不上去);②吹哨哨点钳在带下(点在 tab/课名条上不会把它叫进带里);③渲染收尾**视觉钳带**兜底全部分支(整窗游走/跟句首行锚点/拖拽进带都压回带下)。带底 = 应用标题栏(T1/T2 与 T3 窄版)与左栏 tab/课名悬浮条取深者。verify-companion T27(物理反弹/接线/哨点钳制)。
- **键盘反馈六件套(伴学胸屏=信号面板)** —— ①胸屏新增**击键脉冲波形**:7 条确定性伪随机信号条随每次击键扫过能量核(与听写声波同族视觉,机器人在"处理信号"而非"显示文本");②左右臂按 **QWERTY 真实键位**按压(左半区=左臂,未知键沿用交替)——像"看着你的键盘";③每次击键整机微压缩(节奏呼吸),3 秒内连打 6 键进入**专注态**(屏内思考眉);④打字暂停有表情:停 1.2~6 秒抬头等待,6~15 秒若有所思,之后回常态;⑤**回车=交接仪式**(小跳+胸屏 → 闪发,"我打完了该你了"),连退 3 格退格=屏角冒汗(注意到你在返工,不打扰);⑥**中文输入法提交的汉字上屏**(compositionend,关闭 v10 的 IME 缺口,中英文打字反馈对齐)。reduced-motion 全动画关闭。verify-companion T25(键位分区/波形确定性/reducer 分型/暂停相位/接线)。
- **点课程球伴学互动** —— 点击(或搜索跳转)课程球,伴学飞到球的右肩位**指住它**并轻顶一下球(庆祝性拨弄,锁定球不动);T3 手机端点球自动切中栏、左栏不在场时,伴学在当前栏**朝左注目礼**应答(左栏方位)。三条跳转路径(物理球点击/键盘球/搜索跳转)都触发;坐标缺失时由物理岛按 nodeId 定位。verify-companion T24 守接线。
- **TTS 第四档「系统引擎」**(浏览器/系统 speechSynthesis,显式自选) —— 手机/电脑系统自带的朗读引擎直接用作朗读档:国产安卓机的厂商/讯飞引擎常比本地 kokoro 自然,电脑端音色随设备而定(质量抽签,所以只做自选、不进 edge→local 自动降级链)。设置页新增「系统」按钮(WebView 环境无此 API 时置灰)+ 音色下拉(中文优先,可"自动");播放管线在渲染层(逐句 utterance 驱动现有 playingSentence),**朗读逐句高亮与伴学跟读照常**,伴学嘴型不可用(无音频字节可分析,已知降级);句切分与合成侧共用 `speechSentencesOf` 同一入口,零分叉。verify-system-tts 新套(音色挑选纯函数/档位解析/管线接线/i18n 双语)。
### Fixed
- **加速/变向喷焰从未可见** —— 焰粒子一直画在距旋转原点仅 ~15-23px 处,整段被身体轮廓盖住(起飞只是靠增大半径+辉光勉强探头,速度焰从未露出过)。粒子重画到身形半径外做**定向尾焰**,焰长随速度伸缩(静止缩半贴身,全速展开)——现在滑翔/加速真的看得到推进器。
- **伴学在朗读后可能永久隐身** —— 朗读中把承载高亮的面板卸载(切课/切线程/T3 换栏)会留下指向已卸载 DOM 的悬空朗读 Range:伴学跟句分支拿悬空锚点算不出落点,而该分支此前没有兜底,直接 `opacity 0` 从此一直隐身("常驻绝不隐匿"被旁路,触发动作无感知)。两层修复:①跟句分支悬空时就近游弋兜底(与记笔记分支 v11.1 同款守卫,绝不隐身);②两面板的卸载清理改按**渲染期快照**清全局高亮——旧写法在 cleanup 里读 ref,而 React 卸载时先把 ref 置空再跑 passive cleanup,条件永远为假,守卫自废。verify-companion 新增 T23(含"卸载清理不得读 ref"的回归禁令)。临时自救:再点一次 🔊 开始随后停止,高亮重建后伴学即回来。
- **Termux 安装器 npm 镜像未命中会静默中止** —— 滞后守卫的 miss 分支返回 1,在 `set -e` 下直接杀掉脚本,"回退 GitHub 链"从上线起就从未真正可达(语音段因 `install_voice || true` 处于 `||` 列表被豁免,便携包段裸调用必中)。解析函数契约改为**恒 exit 0、空输出=未命中**,回退链恢复可达;verify-termux-voice 新增 T7 守链序、双脚本 `bash -n` 语法门与该契约。
- **伴学旋转动作不再被自身边界框裁剪** —— mascot SVG 开 `overflow: visible`,转圈/晕眩翻滚/抬臂越出画布的部分正常画出。
- **中栏/右栏投影重做** —— 脚下的小椭圆地影删除,改为 **drop-shadow 整身投影**:跟随机器人剪影(抬臂/旋转/压缩时影子大形自动跟着变),模糊抽象、偏移右下对应左上光源,纯合成器搬运零逐帧运算——"跃然纸上"。左栏在天空,继续无影。
- **手机端对话工具栏布局修复** —— 上一版 40px 触控命中把带文字的按钮撑大导致换行错乱。现在粗指针设备上工具栏改**图标按钮**:文字标签与箭头隐藏、模型钮补图标,🎤/📎/思考/上下文/模型 五钮单行放得下;输入框本体与桌面端零变化。

### Changed
- **伴学面部精细化:表情全部收进头部屏幕 + 嘴型机器人化** —— 思考眉此前画在屏幕外的盔额上,声波/汗滴/蒸汽/zzz 也散在头盔外沿;现在全部重定位进屏幕内,且五形态的脸+挂件整体加**屏幕剪裁**(构造上不可能再越出屏框),毕业金冠作为头顶实体徽章保留在剪裁外。嘴型去掉"人类器官":粉色舌头/珊瑚唇/叶舌/朱砂舌/紫唇全部换成**屏光件**——舌头=发光音素条(各形态屏色),牙齿=分段显示刻度,咬唇=快门齿条压住光条;口腔整体上移收进屏幕(旧版嘴部越过屏幕底边)。
- **手机端安装/升级统一同一条下载链** —— npmmirror 主源(+滞后守卫)→ **npm 官方源** → GitHub 直连 → gh 代理。`update.sh` 升级此前只走 GitHub 直连+代理(装的时候优先镜像、升级反而不试镜像);现在升级脚本由安装器生成、函数体逐字同源,且镜像滞后/未命中时先落权威 npm 官方源再碰 GitHub 链(国内少撞代理)。安装器的便携包与语音段同样补上官方源这一跳。
- **加速喷焰(推进质感)** —— 喷焰不再只绑定飞行姿势,改为**速度驱动**:移动速度点亮焰的亮度,移动方向决定焰的朝向(尾部指向运动反方向),静止即熄——移动起来有推进器的机器感,不再是幽灵漂浮。
- **手臂图层移到头部之上**(全五形态) —— 抬臂指读/挥手时手臂不再被头盔遮挡。

## [0.17.0] - 2026-08-21

### Added
- **serve HTTPS 选项(手机 LAN 语音解锁)** —— `--tls-cert/--tls-key`(成对,PEM 路径)让 serve 升级 https、WS 自动 wss;浏览器仅在安全上下文(https 或 127.0.0.1)暴露麦克风,配证书后经 `https://192.168.x.x:17890` 访问即可在非引导器路径使用语音(自签证书需在浏览器信任一次;缺一个参数会报错拒绝启动)。

### Fixed
- **伴学跟读不再压住高亮句(整句全部行盒避让 + 四向指向)** —— 按拍板规则"生物不压正在高亮的句子,压未高亮文字可接受"重做跟读锚点:障碍物=高亮句**全部行盒**(多行句每行都算——旧逻辑只让开末行,生物上半身正压在前面几行满宽行上);候选序=整句右侧→整句左侧→**整句正下方**(多行满宽句的主位,只压下一句未高亮文字)→**整句正上方**(句贴面板底时)→全部撞句(极端窄屏)时最小遮挡位+**半透明**让出可读性。**手臂指向随方位**:句右侧指左/左侧指右(原有),句下方**抬臂指上**、句上方**外展下指**(新姿势 pointu/pointd)。像素级实测:生物与高亮行零重叠(下方 50px 净空),短句仍保留行尾右侧贴读位。
- **朗读高亮改为合成侧权威原文直挂(彻底治不同步)** —— 此前显示侧从课文**复算**一份句表再按播放序号取句,两侧句表只要有一丝分叉(净化差异/翻译切换/切段参数漂移/某类句子匹配失败)高亮就和声音错位;现在主进程每个音频块随事件**携带它朗读的原文**(`ttsAudio.sentence`),渲染层直接高亮这段文字——**念什么高亮什么,构造上不可能错句**。超长行被强制断句撕开的块按"已播前缀"并回同一视觉句,高亮随音频逐块生长。插桩实测每句高亮都在音频起播后 ~150ms 内切换。(v11.2 起换行与 emoji 本就是断句位,120 字上限只在一行内无任何标点时才触发。)
- **朗读高亮"慢一句"(emoji/符号短句冻结高亮)** —— v11.2 把换行与 emoji 定为句界后,列表里的 emoji 引导(📚/🗺️ 等)成了独立短句;而高亮匹配的规范化只保留文字字符,emoji 句规范化后是空串 → 匹配永远失败 → 高亮冻结在上一句、音频已往下读(列表/emoji 密集的课程全程"高亮慢一句")。现在规范化为空的句子回退**原文逐字查找**(emoji 句/ZWJ 连写/VS16 序列/省略号句在 DOM 里原样渲染,verbatim 命中);插桩实测每句高亮都在音频起播后 ~80ms 内切换。
- **伴学:加笔记后 bot 消失 / 朗读高亮熄火** —— 划线提交会触发重渲染换掉画线 DOM 节点:伴学"记笔记"锚点改为**文本自愈**(节点被换后按画线文本重新找回,且只有画线真挂在讲解区时才钉过去);karaoke 句匹配改用**含画线标记的文本模型**(旧逻辑跳过 mark 节点,句子含画线文字时匹配失败,加完笔记高亮直接不亮)。
- **伴学:跨栏回左栏不再瞬移** —— 滑翔目标包住物理刚体坐标(旧:先写 DOM 位置、物理引擎下一帧拉回,视觉=闪现一下)。
- **讲解区拖选即现「提问/加笔记」** —— 选区检测从 250ms 尾随防抖改为 80ms 节流,按住拖选途中按钮就出现,不用松开鼠标(250ms 隐藏延迟保留)。
- **朗读高亮不再吞整段** —— 无标点的段落/列表此前会被显示层并组成一整个"句组",高亮直接铺满到结尾;现在**换行与 emoji 都是句界**(换行整行成句;emoji 序列含 ZWJ 连写/VS16/肤色修饰整体成句;Windows CRLF 归一),显示组另有 160 字符长度上限,karaoke 高亮粒度永远可控。
- **朗读与高亮永不叉句** —— 合成侧(tts-service)与显示侧(讲解区/对话消息 karaoke)统一走 `speechSentencesOf` 单一入口拿**同一份句表**,播放序号两侧 1:1 对应(源级测试守卫);此前两侧各自内联切句,任何一侧参数漂移就会出现"高亮的字和正在念的字不是同一句"。
- **手机端对话工具栏触屏密度** —— 手机 web(Termux/Custom Tab)上底部工具栏的 caption 级按钮(🎤 听写 / 📎 附件 / 思考强度 / 上下文用量 / 模型切换)实高只有 ~28px,低于 44px 手指命中下限。粗指针设备(`pointer: coarse`)统一抬到 ≥40px 命中(图标随之放大、发送/停止圆钮 36→44px、附件移除小 X 用伪元素外扩命中不动布局);桌面鼠标/触控笔(fine 指针)零变化。
- **LAN 麦克风报错不再误导** —— 经 LAN IP(`http://192.168.x.x`)访问时点麦克风,旧文案说「请检查系统权限」,真因是浏览器不给非安全上下文暴露 getUserMedia。现在检测 `window.isSecureContext` 区分真因:不安全上下文提示改用引导器打开或配置 serve TLS,权限场景才提权限。
- **手机 web 不再出现桌宠开关** —— 桌宠是 Electron 透明窗,web 运行时(手机/浏览器)没有这个窗:设置页入口隐藏,且即使设置值为开,主窗伴学也不隐身(修「手机上 bot 凭空消失」的隐患)。

### Added
- **伴学 v11:形态平等化 + 目的性游走 + 记忆闭环 + 桌宠模式** —— **四老形态真辅音嘴型**:霜绒/苔芽/星尘/墨韵补齐 SS 齿擦(冰槽白棱/圆槽卵石牙)/L 舌尖(冰晶舌/嫩叶舌/紫光舌/朱砂舌)/FV 咬唇(叶片唇+白牙)全套手绘,躯干头盔换主题色斜面倒角,与 ember 同级(`coarseViseme` 降级通道删除)。**目的性游走**:闲逛不再是瞎转——约 1/3 的停留桶会挑一件正事:飞到「复习 N」徽章旁指点(有到期复习时)、打量下一个可学课程的球、回访你上次的卡点节点托腮(各保持 3s,确定性调度)。**情绪层**:连续答对 3 题(及每再 +3)触发 flame 得意反应(转圈+能量核金环脉动),答错清零。**记忆闭环动作**:打开笔记 tab=飞到画线旁掏本记录;卡点节点掌握毕业时(仪表盘卡点消失)自动打一个金色对勾。**桌宠模式(设置→伴学伙伴)**:应用外的透明置顶常驻窗——慢速巡游整个桌面工作区,指针进热区可戳可拖(离开热区自动恢复点击穿透),30s 轮询 XP 喂能量核、今日达标庆祝一次;开启时主窗内的伙伴隐身避免双影。**细节**:听写按住说话时胸屏跳动声纹波形条;栏锚点矩形查询 150ms 节流(省每帧强制布局)。
- **伴学 v10:连续性重设计 + 三个新交互 + R-06 肩甲** —— **闲时跨栏游走**:默认状态不再是"回左栏老家",而是在左中右栏间连续游走(时间桶调度,~30% 概率翻越到相邻栏;栖身左栏时仍走原生物理世界避球/被拍/天气,其他栏走面板空白带游弋),近大远小随实际栖身栏。**操作连续飞行**:所有移动改为**限速滑翔**(远距封顶巡航速度——治"闪现到某处";操作响应 0.85px/ms、跟句 0.6、闲逛 0.3),跨栏/操作切换都有起飞翻越动效;多操作并发(边朗读边输入)**跟随最新动作**(双槽信号:chat/notebook 各记激活时刻取最新,替代固定优先级);操作结束驻留片刻回 roam。**朗读句尾跟随(窄屏修复)**:锚点从"句子右侧(窄屏会出讲解区)"改为**高亮最后一行片段的右下角**——贴住最后一个字、不遮文字、全程钳在面板内(窄屏退让:句尾正下→行右→面板右下),手臂指向句尾。**记笔记新交互**:划线加笔记时飞到**那条画线旁**,掏出小本子和笔伏案记录(本笔弹入+笔尖写划动画,2.2s 钉住)。**打字新交互**:敲键盘=**敲自己的身体**(双臂内收 ±44° 交替敲胸腹,替代外拍),身体圆形屏幕**实时显示键入的字符**(打印字符随键击入状态,胸屏弹入定格;组合键/功能键不上屏)。**形象**:R-06 式**肩甲**(宽肩垫+受光棱+铆钉,共享骨骼全五形态披挂,各按主题色)。
- **伴学 v9:口型双路径 + 常驻 + 整句高亮** —— **口型重做(调研后拍板的混合路线)**:①**离线时间轴打底**(全引擎通用,含本地 kokoro/自定义云端/手机 Termux)——每句音频解码后做一次纯 JS FFT 帧分析(~几毫秒),生成 {时刻→嘴型} cue 表,播放时用音频时钟查表:采样级对齐,消灭实时分析器的平滑窗延迟与帧间抖动(这曾是"嘴型对不上读音"的主因);②**剧本口型加持**(默认 edge 档)——主进程开 TTS 引擎的逐词边界元数据(WordBoundary)+ 拼音声母映射(pinyin-pro,仅主进程),舌尖(L)/咬唇(FV)/齿擦(SS)/闭唇等**音频里听不出来的辅音嘴型**由剧本+引擎真值时序给出,随音频事件下发并缓存;两路共用 SpeechViseme 九形词表(Preston Blair 动画嘴型表子集),ember 形态新增 SS 齿擦(咧嘴露牙)/L 舌尖(舌顶上齿龈)/FV 咬唇(上牙咬下唇)全套手绘嘴型,其余形态自动降级最近母音。**伴学常驻**:无课程/空态也在(整个视口游走,不再随 worldReady 卸载),朗读中切课程不再消失。**朗读高亮整句对齐**:匹配改规范化(标点/全半角/引号差异归零)+ 句界扩展(句首吃开引号、句末吃标点闭引号),高亮不再落在句子一半的位置。附带修复:自定义 provider 模型条目缺必填 contextWindow 的类型错。
- **伴学 v8:入住感 + 渲染崩溃根治** —— **渲染失败修复(双层)**:①karaoke 高亮改用 **CSS Custom Highlight API**(`::highlight()` 注册 Range,零 DOM 改动)——旧 span 包裹改写 React 管理的 DOM,朗读逐句重渲染 reconcile 撞上外来节点即崩(重试重挂又好、下一句再炸);②`course:getNodeContent` 读取口对**原文与翻译都过净化**(围栏平衡/剥危险标签,幂等)——AI for beginners 这类含断行链接等畸形 markdown 的原文/翻译此前从未过净化直接喂渲染器。**右栏徘徊飞行**:无朗读时在讲解面板右侧空白带确定性游弋(住进文章里,避开顶部标签/按钮安全带),朗读时仍逐句跟读。**景深调档**:左栏加大到 76px/中栏 96px/右栏 120px(近大远小保留),手机切栏同样随实际栖身栏变大小。**左栏飞行**:天空无地面=无落地影,喷焰升级钢铁侠推进感(更长更亮+脉动辉光)。**按需求移除皇冠徽标**(光环保留)。
- **伴学 v7:近大远小 + 块面伪 3D + 起飞航灯 + 共振峰口型 + 手机端修复** —— **三栏=三重景深**:左栏远距离(60px)/中栏中距离(84px)/右栏近距离(108px),跨栏飞行时体型弹性过渡,近大远小的空间感;**形象块面伪 3D**:R-06 式倒角棱套件(左上受光棱+右下背光棱,硬边零渐变)应用到头盔/身体/耳舱,屏框用反向倒角做凹槽感,补通气缝/螺栓/裙甲 seam 等机械细节;**起飞动效**:跨栏起跳压缩蓄力→弹射 stretch,喷焰同步增强;**航灯**:左红右绿导航灯(航空惯例),常态慢呼吸、飞行时急闪交错;**口型升级为共振峰法**:F1/F2 双频段能量质心 → 声学元音三角最近邻判母音(响度驱动开口度),相邻元音双帧确认防抖;**修复手机端切换页面后 bot 消失**:家(左栏)被 T3 切栏卸载时退到当前在场的栏栖身,不再隐藏待刷新。
- **伴学 v6:朗读句级跟随(karaoke)** —— 整课朗读时讲解区**高亮正在读的那句话**(accent 蓝轻底,句子滚出视野才平滑居中跟随,不逐句乱跳),伴学伙伴**飞到当前句旁边抬起手臂指住这行字**,读一句挪一句(右侧站不下自动换到左侧、指向随侧翻转);朗读的**🔊 按钮固定悬浮在讲解视口右上角**,正文滚到哪都能一键停,不用滚回顶部。**中栏对话消息的朗读🔊同款**:正在念的消息逐句高亮,伴学留在中栏贴着句子指读(体型随栏切换)。句子定位与合成侧同源(`shared/speech-text` 纯函数切句),高亮跟随的是**播放序**而非合成到达序(合成快于收听,到达序会超前 1-2 句)。
- **伴学 v5:栏内临场感打磨** —— 中栏放大到 76px,**悬浮在输入框卡片上空**并在附近轻轻游动漂浮(慢利萨茹漂移,不是钉死)。**打字反馈升级**:从"手臂小抖"放大为**大幅拍臂(±52°,带回弹过冲)+ 整机随每次击键压弹一下**——一眼就知道他在跟你的键盘走。**右栏放大到 88px**:朗读讲解的口型动作看得更清楚。
- **伴学 v4:情境智能 + 可玩性 + 成长感** —— **情境反应**:进入考试节点飞来挥手加油(答题中零干扰红线不变)、课程导入时在左栏"监工"(豁免纱帘,成功=星星眼欢呼、失败=鼓励)、打开复习抽屉自豪待命、隔天回来星星眼转圈的加倍欢迎。**抓住他扔出去**:按住拖拽(挣扎抖动,触屏同款),快速甩出=真实物理翻滚晕眩、稳住后鼓脸生气,轻轻放下=开心。**宠物音效**:戳/被拍/落地/发送时的低音量合成啾哔声(零素材纯 WebAudio,设置可关)。**记忆联动**:他知道你昨天卡在哪——切课后先飞到薄弱节点的球旁托腮等你。**成长徽标**:XP 等级≥3 头顶小皇冠、≥7 金色光环,全形态共享。**世界细节**:飞行时喷焰粒子、地面阴影随高度缩放、左栏天风把他吹斜、雨天定期抖水、待机时落到最近的绳段/球顶上休息。
- **伴学细化:待机空地 + 表情口型动作打磨** —— 左栏待机点从顶部天空挪到**高度中部空域**,并自动**挑选离所有课程球最远的空地**悬浮(每 3 秒或滚动换景后重选,球挪走他跟着挪窝;避让场兜底过渡)。**动作反馈**:戳他的反应花样轮换(跳跳→挥手→转圈),窗口切回来从"跳一下"升级为**挥手打招呼**;跨栏飞行落栖输入框/右栏时有一个**落地压缩回弹**。**口型**:同一开口度下按母音横向收放(展唇 E/I 横宽、圆唇 O/U 收窄),口型从"只有高度"升级为"高×宽"两维,说话更生动。**表情细节**:星星眼高频闪烁,打盹时整机睡眠呼吸起伏。reduced-motion 下全部退静态。

### Changed
- **伴学 v11.3:拆肩甲 + 跟读灵活避让** —— 按反馈**移除肩甲**(v10 的 R-06 式肩垫,五形态连同霜绒的肩部冰棱全拆,回归圆润轮廓);跟读锚点从固定右下角升级**多候选灵活避让**:优先落在句子末行右侧的空隙(站不下换首行左侧镜像、再退句尾正下方、面板角落),与高亮文字**零水平重叠**——bot 尽可能贴着正在读的那句、又不遮任何字。
- 内部:`npm run serve` 传任意参数(如 `--port`)时不再丢掉默认 `--data .serve-data` 一次性目录(曾静默落回 `~/.lookatstudy` 持久目录,测试数据污染)。
- **伴学伙伴 v3:一只生物,三个世界** —— 学习搭子从「三处各自守望」进化为**全应用唯一一只、跨栏连续行动的生命**:不再有分身,它在三重世界之间真实地飞来飞去(换栏时有飞行姿势与侧倾,像翻过栏边缘的墙)。**左栏是他的原生物理世界**:像钢铁侠一样悬浮飞行,遵循左栏的真实物理——巡航路过会撞开课程球,用户拖球甩他会被拍得翻滚晕眩(眼睛瞪圆,900ms 后稳住回正),锁定球是撞不动的墙。**中栏是他的宠物世界**:点进对话输入框,他飞来落在输入框上沿,像 Bongo Cat 一样逐键拍臂回应你的打字(位置避开文字)。**右栏是他的助教世界**:整课朗读时他飞到右栏对口型讲解;你划线加笔记,他会飞来做记笔记的动作。**纱帘待机**:你滚动屏幕或一段时间没有点击,他会退到半透明模糊的「纱帘后」安静待命(在左栏则收敛到天空静泊),点他一下或任何操作即刻唤醒回前台。三栏体型各不相同(左栏 88px 天空居民/中栏 76px 宠物/右栏 88px 助教),任何位置都不遮挡正文。五款形态选择不变,所有动效五形态共享。
- **修复:整课朗读口型自 v1 起实际未生效** —— 朗读状态信号此前在组件层按节点 id 对比转发,存在静默失效路径(朗读在放、信号没发)。现已下沉到语音引擎层按播放事实直发,朗读口型同步从此真正可用(伴学助教讲解随之上线)。

### Changed
- **伴学自主巡航避让球体** —— 左栏世界里生物巡航路过课程球时不再直愣愣撞过去搅乱球链布局:新增避让转向场,球进入感知范围即产生推离转向(贴得越近推得越强,正在冲向球时按接近速度加倍制动),近距避让优先于巡航目的——他宁可绕路也不穿球。被你拖球拍他的玩法不受影响(那是晕眩路径,不做避让)。仿真断言锁进 verify:自主行动全程与球保持分离、绕行平滑无瞬移。
- **伴学架构:组件→伴学总线的触发全部改走 window 事件** —— 打包器在 Windows 双盘 junction 环境下可能把总线模块解析成两个实例(组件直调写进副本、生物订阅正主,事件全丢)。所有触发(聚焦/朗读/听写/发送/记笔记/拍击/麦克风包络/左栏世界注册)统一 CustomEvent 广播,天然单例,对任何打包路径免疫(与设置开关事件同款模式)。
- **伴学伙伴 v2:五款可切换形象** —— 同一套 cel 描线设计语言下的五个性格形态,设置页「伴学伙伴」区新增形象选择器(五张卡片,实时预览,点选即换、全应用三处栖息地同步换装):**小焰**(Ember,珊瑚装甲+青屏,家族原点)、**霜绒**(Frost,六瓣冰晶能量核+棱面头盔,冷静可靠)、**苔芽**(Moss,双子叶随 XP 绽开+叶耳,安静生长)、**星尘**(Astro,暗夜观景窗+月相能量核反转配色,星野浪漫)、**墨墨**(Ink,宣纸身+朱砂印章+毛笔天线,书卷气)。每个形态有自己的一套眼型/口型/耳朵/天线与 streak 签名(连击时:金焰/晶簇闪光/开花/彗尾/朱砂笔尖),能量核形态各异但都如实反映今日 XP;打字、点击、眨眼、视线、声波等全部动效五形态零差别生效(壳+皮肤架构,生命系统只有一份)。
- **伴学伙伴 v2:Bongo Cat 式输入反馈** —— 学习搭子现在看得见你的双手:打字时逐键交替拍小手臂(左右左,跟着你的节奏起落,停 1.2 秒放下);鼠标点击哪半屏就朝哪边拍臂;语音听写时胸口声波弧随**真实麦克风音量**四档起伏(快起慢落,像真的在听);发出消息时一个开心小出拳;窗口切走 4 秒就地打盹,切回来跳一下打招呼。另新增**中栏对话栖息地**(对话流右上角小形态,T3 窄屏单栏视图也常驻),至此左中右三栏都有居民。全部为渲染层实现,零 IPC 协议改动。
- **伴学伙伴「小焰」(Ember)** —— R-06×R-03 cel 风格的 SVG 悬浮守护机,常驻学习全程:左栏课程地图的天空里守望,选中节点后右栏笔记本右下角以导师/桌宠形态在场;点它一下会打招呼(问候轮换)。**全动作反馈**:答对冲拳庆祝、答错摊手鼓励(绝不嘲讽)、拿皇冠加冕金冠、考试通过星星眼、连击点燃天线火苗、能量核随今日 XP 充能、AI 流式回答时托腮思考、语音模式侧耳倾听(带声波)、空闲 3 分钟打盹 zzz。**朗读口型同步**:整课朗读时从真实音频实时取响度+频谱质心,口型在闭/A/E/I/O/U 六档母音形状间切换(不是单纯张嘴)——AI 软件式口型;分析节点直通朗读链,零协议改动、异常自动退回直连。设置页新增「伴学伙伴」开关(默认开,关闭=栖息地完全不渲染)。纯渲染层实现,不碰 DB 与 IPC 协议;reduced-motion 自动退静态;点击只落在角色涂色区,不挡地图球与正文选区。

### Fixed
- **伴学卡死左上角 + 朗读高亮句中断开(三层根因一起修)** —— ①Creature 的 rAF 循环 effect 依赖缺 `enabledLoaded`:首次运行时设置还没异步加载完、creature 未渲染(ref 为空)直接返回,之后 deps 不再变化循环永不启动——v9 移除 worldReady 门控时引入,所有状态下 bot 停在 DOM 默认左上角;②`shared/speech-text` 全角标点 typo(v0.x 起潜伏):HARD/SOFT 标点集里的全角 `！？；，：` 全写成了 ASCII 重复项——中文 `！？` 从不切句、全角逗号不算软标点,超长文本在任意位置硬断,朗读分块与高亮跟着在句子中间断开(旧测试用例全用 ASCII 标点,从未抓到);③**TTS 分块 ≠ 显示句**:超长强制断句(逗号处切,保合成流式)的块在渲染层用 `groupSentenceChunks` 并成完整显示句组,karaoke 高亮整组、组切换才重标。另:ui-test 新增伴学位置探针(空态在场+rail 家坐标),并修测试窗口 rAF 后台节流伪象(隐藏窗口暂停合成帧→坐标假冻结;探针判据=transform 已写入,恰好锁住 ① 的回归类)。
- **朗读音频句子乱序 + 高亮错位** —— ①**语音会把后面的句子插到前面念**(实测:课文最后一句插在第二句后面):渲染层解码队列按 `decodeAudioData` **完成序**进队(短句先解完),合成快于收听时全部到达一起竞争,播放顺序被打乱——此竞态自 v0.13 就存在,karaoke 让它显形。改为按 main 给的句序建**有序缓冲池**,只按序消费(下一句没到就等它,不跳句)。②**高亮标到没在念的文字**:句子匹配从"精确 indexOf+前缀兜底"升级为**token 序列+单调游标**——句子按空白切 token 在 DOM 文本里顺序找,token 间允许间隔(间隔=读与显示的合法差异:段落/列表边界、行内代码读时剥掉、表格竖线读成空格),句句推进游标不回跳(重复文本不再错标到前面)。③对话消息的匹配限定正文段落(思考块/工具产物渲染了文字但朗读不读,推理复述正文措辞极易误命中)。④讲解区与对话流两个朗读实例现在**互相通知停止**,切换朗读对象不再残留旧高亮。
- **自定义 provider 看图通道误判为 native 导致 400** —— custom provider 一律被当成能原生看图（`agent-engine.ts:245`），指向纯文本端点（如 GLM 主线）时文件直塞被拒，整轮对话崩掉。现改为：`custom_providers` 新增 `vision` 列，由用户在设置页显式声明"此模型支持看图"；`supportsVision` 未知模型从宽松 true 改保守 false（猜错的代价从整轮 400 降为桥接/不喂）；另加 400 保险丝——首 part 即错且命中拒图措辞时自动降级重试（配了视觉覆盖走桥接、无覆盖跳过图片），附可见提示。**触发条件**：多模态导入 flag 开 + hook 猜测消息含"图"字 + 主模型为 custom 纯文本 provider（如 dev 环境 `.env` 种子）。
- **伴学左栏世界"瞬移"** —— 悬浮控制器的力单位换算错了两处:Matter 的力换算是 Δv=力/质量×dt²(≈278 倍),控制器加速度没除 dt²(弹簧等效放大 278 倍→速度 40+px/步钉墙抖动);重力补偿符号也写反(y 正方向向下,补偿须为负,写正=重力加倍沉底)。修正后生物在巡航点平稳悬浮(实测每帧位移 2px),穿越球链不再连跳;速度/多球推挤均加合成钳制,并把"连续性+真悬浮+穿球链"三项稳定性仿真锁进 verify(防单位回归)。
- **导入面板标签栏文字重叠** —— v0.16 把导入入口加到六个(网址/MD/文件夹/电子书/音频/课程包)后,左栏 300px 宽度里六个不换行标签挤在一行互相叠字。改为弹性换行:窄栏自动排成两行(3+3),拉宽(T3 地图全宽)自动回到一行,任何宽度都不再重叠。
- **手机端设置页自定义模型摘要溢出屏幕** —— 视觉/语音模型区"已配置自定义"摘要行里的接口地址(baseURL)整段不换行,手机窄屏上把面板横向撑出屏幕。地址改为随宽度自动折行(与旁边的模型名同样处理),任何长度的 URL 都不再溢出。

## [0.16.0] - 2026-08-20

### Added
- **视频链接导入(B站直连 / YouTube 等经 yt-dlp)** —— 智能 URL 框现在认视频链接:`bilibili.com`(BV/av,含 b23.tv 短链)免登录直连拉 DASH 音轨(纯 JS 实现 B站 wbi 签名);YouTube/抖音等上千站点检测本机已装的 yt-dlp,**字幕优先**——有 CC/自动字幕直接出文本,零转写零模型,无字幕才下载音轨走 Whisper 转写(与音频导入同款,模型缺了自动下载、可取消);未装 yt-dlp 给出平台安装指引。视频内容照常进 AI 结构设计成课,音轨字节随快照缓存,断点续跑零二次下载。
- **B站多分P 整季导入** —— 多分P视频(课程/番剧/合集)不带 `?p=` 导入即整季:每P一段音轨逐段转写,各成虚拟文档,AI 按集分章(同多集播客);带 `?p=N` 只导该集,两者是不同课程。整季有 200P 封顶(病态合集保护,进度里明示);同一视频再次导入直接从快照恢复,零拉流零转写。
- **本地视频文件导入** —— 音频入口升级为「音频/视频」:mp4/m4v/mov 直接取音轨转写(B站等 DASH 源的 fragmented MP4 由内置 fMP4→ADTS 转封装支持,零外部工具;mkv/webm 提示先转 mp4)。
- **docx 文档导入** —— 文件夹导入支持 .docx(Word):officeparser 解析,标题样式(Heading 1/2…)保真为 markdown 标题,管线自动按标题拆课。零新依赖。
- **课程包导出开放到全部新来源** —— 网页文章/arXiv、粘贴文本、EPUB 电子书、音频/视频转写的课程现在都能导出课程包:正文随快照携带(docCache),接收方导入零网络、零 AI、零转写。本地文件夹课程仍不可导出(含本机私有路径);github 包沿用 owner-repo 命名,新源用课程标题命名。

- **智能链接导入** —— 导入面板的 URL 框升级为一个框装三类链接:`github.com` 仓库走完整导入,`arxiv.org`(abs/pdf,新式与旧式 ID)自动下载论文 PDF 提取文本,其余任意 http(s) 链接抽取网页正文成课(纯 JS 的 readability 正文抽取,剥导航/页脚噪声,图片地址自动绝对化;非文章页诚实报错而不是把整页噪声灌进课程)。
- **EPUB 电子书导入** —— 新「电子书」入口:每章一课,章节边界来自书的书脊顺序与目录(EPUB3 nav / EPUB2 ncx 都认),封面页自动跳过。书的**内容哈希**做身份——重新打包不换课程,正文真的改了才重走 AI。文件夹导入也认 `.epub`(整本压平,章标题降级为小节标题照样拆课)。
- **粘贴长文升级到完整导入管线** —— 粘贴 tab 从旧的同步"生成课程"切到与仓库导入同级的后台任务:无小标题的超长文本按句子边界自动分段成多课,获得 AI 结构设计、进度显示与断点续跑;课程名称改为可选。旧通道保留兼容。
- **导入结构设计能看到正文了** —— Step 4 课程结构设计此前只喂每个文件的标题大纲,两个都叫 "Setup" 的文件模型无从区分内容。现在 `FileOutline` 携带 `bodyPreview`(正文前 ~300 字摘录,跳标题/围栏代码/纯符号行,链接留文字图片丢弃),随大纲一并进结构设计 prompt(截 200 字)——语义分组与章节归属判断的质量地基。计划快照与课程包同步携带(每文件 +300 字,旧快照缺字段自动兼容)。

- **本地音频导入(播客/讲座转写成课)** —— 新「音频」入口:wav/mp3/m4a/flac(及 aac/ogg/opus)本地解码后用 Whisper 分段转写(60 秒一段,进度滚动、可取消;段间释放解码队列,不阻塞正在进行的听写),转写稿自动分段成课;多文件=多集播客,按集成章。缺 Whisper 模型时自动下载(约 1GB);Termux 等无本地引擎的平台诚实报错。音频字节哈希做课程身份——同一批文件再导直接复用,零重复转写。

### Changed
- **懒生成层 LLM 调用统一导入管线纪律** —— 单课摘要+KC 提取、章节摘要、world 分类、课程重组共 8 处调用此前是裸 `generateText`:无输出上限(截断无迹可查)、无看门狗(挂起无界)、思考不受控(默认思考的模型单课能等数分钟)。现在全部走 `buildImportModel` + `generateTextWithTimeout`:思考压 fast/low、家族感知输出上限、活性看门狗,与导入步骤同款;JSON 解析层补上平衡块抽取(对象/数组泛化),模型在 JSON 前后多说两句不再整批作废。KC 提取质量驱动的 BKT 掌握度因此获得可预期的延迟与成功率。
- **虚拟文档源(url/粘贴/电子书)的断点续跑与漂移检测** —— 正文随导入快照落盘(`docCache`),链接失效或原文件移动后仍可从断点继续;漂移检测从"路径集合哈希"升级为"内容哈希"(这类源改内容不改路径,路径哈希会漏检漂移静默复用旧结构)。

### Fixed
- **抖音链接路由修复** —— 抖音视频链接(douyin.com / v.douyin.com 短链 / iesdouyin.com 分享链)此前没进视频路由表,会掉进"网页文章"路径抽取失败;现在正确分流到 yt-dlp 视频导入(需自装 yt-dlp,与 YouTube 同款)。
- **arXiv 论文标题抓取修复** —— abs 页标题解析的贪婪正则回溯后只捕获到最后一个字符(真实事故:《Attention Is All You Need》标题抓成 "d")。改为 `citation_title` meta 优先(arXiv 页必带,最可靠)+ `<title>` 剥 `[论文号]` 前缀兜底的纯函数 `extractArxivTitle`,带真实页面形状的回归测试。
- **导入来源 live 核查套件** —— 新增 `live-test-import-sources.mjs`:arXiv 真论文、真实网页正文、Gutenberg 真书 EPUB、python-docx 生成真 Word 文件、Whisper 真实转写(60 秒 B站音轨)、yt-dlp 真实拉起(未装/模型缺/python 缺时对应项 SKIP),六项全绿——非仓库来源的获取与解析层从此有可重复的真实链路验证。
- **设置页模型区两处交互修正(v0.15 验收反馈)** —— ①语音的「自定义」按钮点击后不亮(激活态此前只看已保存引擎,点了没保存无反馈):现在点击即进入激活态展开配置,已有自定义 provider 在用时保持常亮;切回 Edge 在线/本地离线自动收起自定义配置块。②看图模型区去掉「复用主模型 / 自定义」切换按钮——标题本就写着"留空则复用主模型",两按钮是多余决策:自定义填写窗口直接常显(已配覆盖时显示摘要 + 测试/更换/停止,未配置时显示已有自定义一键选用 + 新建表单),无覆盖即天然复用主模型。
- **Termux 安装器防 npmmirror 同步滞后拿到旧版** —— 刚发版的头几分钟,镜像的 `latest` 可能仍指向上一个版本,此前安装/更新会静默下载旧包。现在解析到镜像版本落后于 GitHub 最新 release 时自动改走 GitHub 回退链(`releases/latest/download` 永远指向最新);GitHub 探测失败(网络不可达)则信任镜像,不因 GitHub 问题惩罚国内直连的镜像主源。探测用一次 HEAD 读重定向目标里的 tag,不碰 api.github.com。
- **文档同步** —— 英文 README 手机章节的 "Nothing goes through npm" 已过时(便携包/语音引擎包主源现为 npm 镜像),重写并补上语音引擎默认安装;英文 README 测试套件计数 74→89;中文 README 补齐缺失的手机安装章节;`android/README.md` 下载源描述与安装器头注释同步双源现状。

## [0.15.0] - 2026-08-19

### Changed
- **设置页重组为三个模型区,统一「内置 + 自定义」选择范式** —— 此前主模型、看图覆盖、语音能力三处各自一套控件(pill/下拉/密钥行混用)。现在设置页分为 **主模型 / 看图模型 / 语音模型** 三区:看图=「复用主模型 / 自定义」两选项;朗读=「Edge 在线 / 本地离线 / 自定义」;听写=「本地离线 / 自定义」。选「自定义」后与主模型区的自定义 provider 用**同一套配置方法**(名字 + 协议 + Base URL + 模型 + 密钥 + 测试),朗读走 OpenAI 兼容 `/audio/speech` 端点(测试=真实合成一句),听写走 `/audio/transcriptions`(Groq 用户填 `https://api.groq.com/openai/v1` + `whisper-large-v3-turbo` 即一比一迁移)。本地听写的模型下拉直接选 Whisper Turbo/Small(带下载状态,写 `asr_local_model` 设置,未就绪自动回退);kokoro/Whisper 的下载管理融入各自档位下方,独立模型管理列表取消。
- **Termux 语音引擎改为默认安装,安装全程零交互** —— 引擎包约 12MB,相对 Node 与系统升级的体量可忽略,不再可选/不再中途提问(y/N 一并移除);失败不阻断安装(朗读在线档/听写云档不依赖本地引擎),重跑安装命令即补装。`--voice` 参数仍被接受(传不传一样)。

### Removed
- **Azure 朗读 / Azure 听写 / Groq 听写的预设入口**(设置页不再提供;老库已配置的用户后端照常生效,界面显示"旧配置,仍生效"):云端语音统一由自定义 provider 承接(OpenAI 兼容端点)。

### Fixed
- 两处语音误导文案:安装器内的语音模型大小提示还是旧引擎时代数字(听写 200MB → 实为云档建议/本地 360MB~1GB);界面"引擎未就位"提示教用户跑不落盘的 `bash install-termux.sh --voice`。

## [0.14.0] - 2026-08-19

### Changed
- **语音输入重塑为飞书式「按住说话 + 复查后发送」** —— 此前听写只是输入框角落的小麦克风按钮,录音按键小、识别文本直接落输入框。现在点工具栏麦克风,**整个输入卡片切换成「按住说话」大按钮**(手机/电脑同一交互):按住即录(浮层显示音量与计时),松开自动转录,**识别全文进入可编辑的复查浮层**——改一两个字再点发送,或取消重录;「切回键盘」随时返回打字输入。识别文本自成一条消息,不再并入输入框草稿。
- **听写静音加固(治 Whisper「字幕::::」幻觉)** —— 整段没检出人声(麦克风未接/静音设备)直接提示"没听到声音",不再把纯静音喂给模型;编码前裁掉首尾静音段,减少幻觉诱因并加快本地转写。

### Removed
- 设置项「静音后自动发送」:语音文本现在一律先进复查浮层人工确认,该开关失去语义,连同默认值一并移除(数据库旧值无害残留)。

## [0.13.0] - 2026-08-19

### Added
- **朗读三档引擎(默认换 Edge 在线音色)** —— 此前本地 Kokoro 音色被实测嫌"怪"(TTS 模型小,表现力有限)。现在朗读默认走 **Edge 在线通道**(微软 Edge 朗读,免费、无需密钥、产品级中文音色:晓晓/云希/辽宁晓北等 9 个精选),另有两档可切:**Azure**(自带密钥,官方通道,F0 层每月 50 万字符免费)与**本地离线**(原 Kokoro,下载后完全离线)。Edge 抖动时若本地模型就绪会**自动降级**继续读完(不打断学习);首次使用 Edge 一次性告知"文本经微软在线服务"(local-first 知情)。设置页语音能力组新增:引擎切换、音色下拉(Edge/Azure 共用 Neural 名册,本地为 8 个 kokoro 音色)、语速滑条、Azure 密钥/区域。句级缓存键扩为 引擎+音色+语速+文本,三档互不串味;Edge 档在 Termux 免装引擎包即可用(纯 JS,无原生依赖)。Windows 实测坑:Node 默认 DNS 顺序会让 Edge 端点握手重置,进程内调 ipv4first 修复。
- **讲解 tab 整课朗读(🔊)** —— 右栏讲解标题旁新增朗读按钮:整课正文念给耳朵听(同款净化:代码块/markdown 记号不读),切节点自动停。看书和听课双通道,通勤/闭目复习场景打开。
- **语音输入换 Whisper(质量优先)+ 云端两档** —— 用户拍板"流式不重要,质量重要":本地听写引擎从流式 Zipformer 换 **Whisper 离线转写**(sherpa-onnx 同引擎零新原生依赖;**Turbo int8 约 1GB 推荐桌面 / Small int8 约 360MB 轻量**两档任下,自带标点,中文质量显著好于 Zipformer;zh 输出经 OpenCC 繁→简归一)。新增云端两档:**Groq**(whisper-large-v3-turbo,已配 Groq 学大模型的用户**零额外配置**——复用同一把密钥)与 **Azure STT**(自带密钥,F0 层每月 5 小时免费)。实时 partial 字幕随流式会话退役,换来"说完等几秒出全文"的质量档位(云端 <1 秒)。
- **听写 UX 三件:静音自动停 / 按住说话 / 自动发送(默认关)** —— 录音中说话后 ≥1.2 秒静音自动结束并转录(可关);**按住麦克风按钮 ≥0.4 秒即录、松开即停**(微信式,快点击仍是原来的开关模式);"静音后自动发送"默认**关**(local-first 谨慎默认),设置页可开。录音中显示实时音量条,转录中显示 spinner。

### Changed
- 语音输入 IPC 通道重构:流式四通道(asrStart/Feed/Stop/Cancel)退役,合并为一次 `speech:asrTranscribe(WAV)`(录音纯渲染层,主进程只收成品);handler 总数 103→100,preload/api-web/serve 三端同步,WAV 过 WS 走 base64(与音频下行同法)。语音模型清单移除旧 asr-zipformer 条目(已下载的文件保留在盘上不删)。
- **Termux 两个包改经 npm 分发(npmmirror 主源,GitHub 链降为兜底)** —— `install-termux.sh` 的便携包与语音引擎包下载改为双源:npm 镜像(阿里 npmmirror,自动同步 npm,国内直连快;tgz 剥 `package/` 前缀)优先,GitHub 直连+代理链回退。CI 发布走 **trusted publishing(OIDC,零密钥)**:`termux-voice.yml` 发 `lookatstudy-termux-voice`、`android-build.yml` 发 `lookatstudy-mobile`,工作流只需 `id-token: write` 权限 + npm≥11.5.1(经典 token 已被 npm 于 2025-12 废除,不再依赖任何长期凭据);`repository.url` 按校验要求指向本仓库。npmjs.com 上为两个包名配置一次 pending publisher 后,首次发布即认领包名。verify-termux-voice 增至 6 组(双源安装/IDC 权限/无 token 残留等)。

## [0.12.1] - 2026-08-19

### Added
- **Termux 手机端语音(路 3:CI 交叉编译,用户零编译)** —— 此前 Termux(bionic libc)装不了桌面用的 glibc 原生引擎,语音整体降级。现在 GitHub Actions 用 NDK 交叉编译上游 C-API 绑定、直接链接 k2-fsa 官方 Android 预编译 .so(不编译 sherpa 核心),产出约 12MB 的 `lookatstudy-termux-voice.tar.gz` 随 Release 发布;`install-termux.sh` 新增可选语音步骤(交互询问或 `--voice` 直装),解压到 node_modules + 四个启动点注入 LD_LIBRARY_PATH。引擎包就位后朗读/听写与桌面同链路,语音模型仍在应用内按需下载(约 630MB,断点续跑)。技术细节:上游 npm 包的绑定源码是指向 harmony-os 目录的软链(解包需按 linkname 还原);NDK 默认 `--no-undefined` 会拦下本该留给宿主 node 解析的 NAPI 符号,需 `-Wl,-z,undefs` 放行;RUNPATH 打 `$ORIGIN` 保证部署机可解析。verify-termux-voice 5 组静态守卫(资产名三端一致/配方在场/启动注入/工作流对齐/产物忽略),构建脚本本地(Windows NDK)与 CI 同源可复跑。

## [0.12.0] - 2026-08-18

### Added
- **本地语音朗读(AI 回复 🔊 按钮)** —— 虚拟导师第一步:点 AI 消息下的朗读按钮即可听。链路:文本净化(markdown 语法/代码块剔除,只读"人话")→ 句级切分流式合成(首句先出声,不等全文)→ 句级磁盘缓存(同句重读零合成、秒回)→ WebAudio 顺序无缝播放,按钮旁显示句进度,再点即停、点其他消息自动换场。引擎为 Kokoro 82M v1.1(fp32,24kHz,中英混读,Apache-2.0),模型约 430MB,首次使用从镜像源下载(ModelScope 逐文件主源 + GitHub 归档经代理链兜底,断点续跑、逐文件校验),下载后**完全离线推理**,无云端、无按量付费。桌面端技术破局:sherpa-onnx 原生引擎以 `enableExternalBuffer:false` 直跑 Electron 主进程(绕过 Electron 21+ 全进程外部缓冲禁令),无子进程、无 sidecar、无额外运行时。
- **语音输入(输入框 🎤 听写)** —— 点麦克风说话,实时转写紧跟按钮显示,再点停止后全文自动进输入框。引擎为流式 Zipformer 双语 zh-en 识别(int8,16kHz,Apache-2.0,约 200MB),端点检测自动断句,增量上行低延迟。桌面端开箱可用;浏览器/手机模式在 localhost 下可用(局域网 http 受浏览器麦克风安全策略限制)。
- **语音能力设置组(设置 → 语音能力)** —— 两张模型卡:就绪状态、下载(实时进度条 + 当前文件)、删除(两步确认);许可与"本地推理"标注在卡上。平台不支持原生引擎时(如 Termux)给出明确提示且不引导下载模型。内部:speech 服务族(模型清单/下载器/引擎/朗读编排/识别会话 + 纯函数规划层)、5 个 verify 套件、`LIVE_SPEECH=1` 门控 live-test(真实下载+合成+识别回环)、ui-test 假麦克风 E2E、serve 端音频 base64 过河双向转换。

## [0.11.0] - 2026-08-17

### Added
- **自定义 provider 可配上下文窗口(输入框用量表告别"窗口未知")** —— 用量表此前只认预设表的 `contextWindow`,自定义 provider 一律"未知"(禁用占比面板)。现在:①设置页自定义 provider 区新增「上下文窗口(tokens)」编辑行,按当前模型存取(支持 `128000` / `128k` / `1m` 写法,留空 = 未知);②窗口解析统一走 `resolveModelContextWindow`(预设与自定义同一口径,大小写不敏感),OpenRouter 模型发现本来就带回 `context_length` 自动可用,其余家(Glm/DeepSeek/Kimi 等的 /models 端点不含窗口)在设置页手填一次即可;③查不到就诚实 null——不做家族猜测,猜错的窗口会让用量表显示假占比更危险。verify-context-usage 3 组(解析器/DB 解析链/预设同源),闭环已证。
- **考试节点「重新出题」** —— 此前「重新考试」只是同一批题重排题序/选项序,题目本身永不换新(背下答案后重考失去意义)。考试就绪页与结算页新增「重新出题」按钮(内联 ConfirmCard 确认):删旧题库、按本章知识点重走后台生成(进度条/可离开/失败重试全复用现有 exam:status 链路);历史 attempt 档案与星数保留(重新出题不否定历史成绩)。连带修复:判分时把题干/选项快照进 attempt 的逐题记录——旧实现从 exercises 表反查题干,删旧题后历史回顾会退化成 `#1 #2` 编号,现在任何时点的回顾都自包含。悬挂 attempt 在重新出题时按「未答=错」判死(与离开即终止一致);生成中再点为 no-op(共享同一次生成)。verify-exam 新增 T15-T17(删旧题/悬挂判死/星数保留、在飞 no-op、快照自包含),三路闭环破坏已证。
- **引导器 UI 重设计(impeccable)** —— 三屏对齐应用本体的 Playful Product 词汇:深绿表面分层(#0B1F0E→卡面 #143518)、3D 压感按钮(桌面端 btn-3d 的原生对应:实心+深色底缘,按下底缘变薄)、状态卡(语义色圆点+状态行)、常用操作命令卡分组(服务/信息/系统,着色圆点前导+等宽命令)、错误屏卡片化。
- **窄屏手势滑屏切换三栏(T3)** —— 单栏档位在内容区水平滑动(>60px 且横向主导)即按 地图→对话→笔记 顺序切换到相邻栏;竖向滚动不受影响,概念图等声明 `data-noswipe` 的区域不劫持。判定逻辑为纯函数 `swipeTarget`(verify-pane-tiers 闭环)。390px 触摸事件 E2E 已验证 rail→chat→rail 双向切换。
- **概念图手机触控查看** —— 概念图产物从"鼠标拖拽 + 滚轮缩放"升级为统一 Pointer Events 触控方案:单指拖拽平移、双指捏合缩放(增量比值,抬一根手指无缝回落单指)、按视口宽度自动缩到适配(首次进入不用先缩小才能看全);`touch-action: none` 只圈在图上,不挡页面滚动。
- **黑板空态混入笔记区提示** —— 右栏 tab 分支是 `讲解 ? A : 笔记` 二元结构,黑板 tab 落进 else 分支把笔记区(理解/笔记/练习三区提示)一起渲染了出来。改为三分支显式互斥;E2E 实测黑板空态文本纯净、切回笔记正常。
- **产物查看全面画布化(CanvasStage,根治放大抖动)** —— 概念图/mermaid/对比表/代码讲解的放大弹窗与黑板 tab 统一改为**纯 transform 画布**(对齐 Figma/Excalidraw/ChatGPT canvas 实践):内容保持自然尺寸,translate+scale 一个变换包办,缩放**锚定手势中点/光标**(手指下的内容点数学上不动)——旧滚动视口方案里缩放改内容尺寸+居中 margin,滚动补偿与重排互相打架,是真机上"捏合抖动/像放大不动"的根因。画布能力:单指/鼠标拖动平移、双指捏合、滚轮缩放、**双击(双触)适屏↔100% 切换**、底部悬浮缩放工具条(−/百分比/适屏/+,拇指区,毛玻璃+描边)、点阵画布底纹、手势期间零过渡(motion-safe 过渡只给按钮缩放)。E2E 实测:按钮 100→125→156%→适屏往返、双指 1.0→3.4 倍锚点漂移仅 (1.37, 0.09)px(数学上不抖)、双击切换、弹窗开合,零页面错误;顺手修掉两个实 bug:①setState 更新器闭包里读手势 ref(延迟执行读到 null)直接把 React 树炸成白屏 ②舞台 setPointerCapture 把工具条按钮的 click 重定向掉(按钮点不动)。黑板 tab 同步升级:大幅产物**自适应容器宽高**(contain 适屏,ResizeObserver 内容/容器双观察自动回正)+ 产物标题栏,与笔记区内联卡片彻底区分;四产物新增 canvas 裸内容变体(ArtifactRenderer variant 透传)。verify-panzoom 8 断言锁死锚点不变量/往返无漂移/平移钳制。
- **T3 卡片模式(一幕一屏)** —— 窄屏对话流从连续长页改为"幕"式翻阅:每个 AI 回合装进一张独立卡片(surface-card 圆角卡),自由滚动(曾试 scroll-snap proximity 邻近吸附,真机甩动后会被回拉到吸附点、手感像"划了又被拽回",已去掉,卡片视觉保留),一幕基本占一屏;用户消息保持小气泡作幕间插页。钩子起手式(二选一猜测)、讲解、测验、答题反馈各成一幕,天然像课件翻页;水平滑屏切栏与垂直翻幕互不冲突。宽屏(T1/T2)对话流完全不变。
- **黑板(canvas):右栏第三 tab,重产物画布化** —— 右栏新增「黑板」tab(讲解/笔记/黑板):实时渲染当前对话里最新一件重产物(概念图/流程图/对比表/代码讲解)的大画布;对话流式中产生新重产物时右栏**自动切到黑板**(ChatGPT canvas 式联动,点其他 tab 即收回控制权)。产物在黑板里仍可点开全屏手势弹窗。quiz/guess 等交互产物不进黑板(留在对话里作答);无对话产物时回退显示该节点理解区最新的持久重产物(历史会话存的图也能上黑板)。
- **图表产物全屏手势查看器(DiagramViewerModal)** —— 手机端手势与主界面彻底分界:**主界面零双指缩放**(viewport `user-scalable=no` 禁掉浏览器整页捏合,Custom Tab 内旧 mermaid 视口 `touch-action: pinch-zoom` 放行页面缩放的口子一并堵上,内联产物区只留原生滚动);概念图/mermaid 图/对比表/代码讲解四类产物**点图面或右上角按钮进全屏弹窗**,弹窗内单指拖动平移、双指捏合缩放、桌面 Ctrl+滚轮,Esc/背景/X 关闭。对比表与代码讲解用 Chromium `zoom` 属性缩放(重排布局,滚动区天然跟随);代码讲解弹窗内点标注仍高亮联动对应行(内联/弹窗两套行 ref 互不覆盖)。E2E 实测:注入四类产物 → tap 开弹窗 → 双指捏合缩放(概念图 100%→250%、表格 1→2.5)→ 标注联动 → 关闭,页面双指捏合 `visualViewport.scale` 恒为 1。
- **悬浮提示双通道(GlobalTooltip)** —— 手机上 hover 不存在、tap 是误触:触屏改为**长按 500ms 显示提示、手指抬起即消失**(Material Design 触屏规范,Android 原生同款),移动即取消长按(滚动意图);桌面鼠标 hover 跟随光标行为不变。两个通道都做**视口钳制**(左右 clamp、上方放不下翻到下方),手机边缘不再溢出屏幕;tap 的合成 mouseover 被粗指针守卫拦住,不再误弹贴指提示。
- **识图覆盖模型一键测试** —— 设置 → AI 看图的视觉覆盖配置旁新增「测试模型」按钮:先保存覆盖配置,再实测**生效的视觉链路**(`agent:testConnection` 契约扩展可选 `{vision:true}`,main 侧走 `resolveVisionLlm` —— 即图像转译桥真正会调用的那个模型,不是主模型),结果就地反馈(成功/失败 + 明细),不用再"贴张图试试"盲验。E2E 实测:未配 key 的覆盖 provider 返回明确的「API key 未配置」。

### Changed

- **黑板产物视觉全面翻修(概念图径向重排 + 全产物接入设计 token)** —— 对话流/黑板上的四类重产物整体打磨:
  - **概念图**:弃用 dagre 通用布局,重写专用**径向布局**纯函数(`lib/conceptmap-layout.ts`):度数最高的节点居中为 hub(accent 描边+加粗+放大,两级视觉),BFS 子树按扇区角度分配、逐环按弦长约束展开(同环等距、零重叠、孤儿节点兜底挂根);边改贝塞尔曲线从框缘起止(不再从圆心穿盒),边标签胶囊宽度与节点文本同源估算(CJK 感知)不再截断;去掉节点左侧绿色色条(产品册禁色条)与投影滤镜。真实 E2E 生成 → 双主题截图 → DOM 几何测量 22/22 文本框内居中、零溢出。
  - **mermaid 图**:从默认白底主题改为 `theme:"base"` + 实时从 CSS 设计 token 读 `themeVariables`(暗/亮双主题自适应,`--border`/ink/surface 全接入,补齐暗色缺的两个 border token);切主题即时重渲染已渲染的图(此前只清缓存不重渲染,旧配色残留到组件重挂载)。
  - **对比表**:表头 surface-3 层级 + 首列加粗锁宽不换行,长单元格 `overflow-wrap: anywhere` 不再撑破卡片。
  - **代码讲解**:修亮色主题下暗色代码块文字不可读(代码体换固定亮色),行号 tabular-nums 对齐。
  - **出题侧**同步收紧概念图拓扑指引(中心概念 ≤4 直连防星形摊大饼、鼓励真实交叉边、关系词要具体、label ≤8 字)。新增 `verify-conceptmap-layout` 6 组断言(估宽/两行包裹/hub 居中/零重叠/边几何/确定性,闭环已证),`dagre` 依赖移除。
- **答题 hook 触发点定为最后一题的「完成」按钮** —— 此前提交最后一题的瞬间成绩单就自动发给 AI,学习者还没看清答案就被 AI 的分析插入打断。现在:最后一题提交只判分出答案+讲解,「下一题」按钮变「完成」,点「完成」才把成绩单交给导师,卡片随即翻成成绩卡(🎉/📚 + N/M + "成绩单已交给导师,等待分析…");刷新恢复的完成态没经过「完成」点击,成绩卡留一个补交按钮(只带总分)。真实 E2E 全流程验证(出题→作答→提交→答案→完成→成绩卡+气泡)。
- **T3 单行窄标题栏(三栏切换器居中)** —— 窄屏标题栏收敛为一行 51px:左 = XP 紧凑数字、中 = 居中紧凑 icon button group(容器底色+内描边成组,与两侧裸露的 XP/设置图标区分;无文字,名称走 aria-label + tooltip)、右 = 设置;应用名不上栏(引导器/浏览器标签已可见),配合滑屏手势兜底切换。内容区较此前两行方案多出 55px。宽屏(T1/T2)标题栏不变。E2E 实测:高度 51px、切换器 111×34 居中偏移 0、切换功能正常。
- **三栏更名:课程 / 导师 / 黑板** —— 窄屏切换栏三栏名从"课程地图/对话/笔记本"改为教室隐喻的"课程/导师/黑板"(i18n `pane.*`,zh+en 同步:Course/Tutor/Blackboard);短名同时服务单行标题栏的紧凑布局。
- **AI 消息去头像列** —— 每条 AI 消息左侧的圆形 AI 头像(28px + 10px 间距)给正文/产物卡制造 ~38px 固定左缩进,左缘参差且窄屏最浪费宽度;移除后 AI 内容真正全宽(claude.ai 风),对话双方靠「用户右对齐微染底 vs AI 全宽」区分,不靠头像。
- **答题完成自动 hook AI(消灭手动"下一步")** —— 答完最后一题提交即把成绩单自动发给 AI(气泡只显示「📊 答题完成:N/M」短标签,完整逐题判定只给 LLM:哪题对/错、错了选了什么、正确答案是什么),由 AI 决定下一步——讲错题原因、判断能否进入下一部分或提议标记掌握;完成卡显示"成绩单已交给导师,等待分析…"不再给手动下一步按钮(无对话上下文的场合保留手动按钮兜底)。AI 正在流式输出时自动等待(最多 20s)再发。quiz-hook 纯函数 5 断言。
- **窄屏左栏选球后自动切到对话栏** —— T3 下在地图栏点可用球进入课时,视图自动切到对话栏(宽屏行为不变),省一次手动点"对话"。E2E 已验证选球后对话 tab 高亮。

### Fixed
- **手机端考试生成进度条冻结(serve 漏接 exam:status 事件线)** —— 手机上章节考试的生成进度条不动,切走页面再回来才跳到最新值;桌面 Electron 正常。根因:`exam:status` 与 `state:changed` 同为模块级事件单例,Electron 启动时两根都接了 `webContents.send`,serve 只接了 `state:changed`——考试进度事件在手机端整个是 noop,进度条只能靠切页重挂载时的轮询刷新。修复:serve 启动时补接 `setExamStatusSender` → WS 广播。顺带系统性排查了全部 main→renderer 推送点:handler 内推送(chat:part/import 等)走 `deps.emitter` 双端天然同源,模块级单例就这两个,现已双端齐接。verify-serve 新增 T3b(真 bundle 子进程:WS 客户端收 exam:status 事件帧),闭环已证(摘线 → 0 帧红)。
- **全量 UI/UX 审计修复(impeccable,第一性原理 + 对抗性)** —— 五维度审计(主题/无障碍/响应式/性能/反模式)扫出四类真实缺陷并修复:
  - **中栏裸白色 alpha(浅色主题下控件隐身)**:考试答题页 7 处(进度槽 `bg-white/10`、选项卡 `border-white/10 bg-white/5`、未得星 `text-white/20`、KC/回顾行底色)与对话流提议卡,浅色主题下这些元素亮度趋近面板背景完全不可见——这是"考试页当年只按暗色写"的遗留。全部换成主题感知的 `ink` token(dark=浅墨/亮色=深墨自动翻转),浅色主题 DOM 取证:槽/边框/底色对面板亮度差全部有效。
  - **三处侧条描边违反设计系统绝对禁令**(>1px 彩色 border-left 装饰):ConfirmCard 核心原语本身(danger=warning 全边框/常规=中性边框,语义仍由确认按钮颜色承载)、考试离开警告模态(warning 全边框)、笔记评论标记(accent 侧条 → ink 染色块)。
  - **ink-faint 对比度**:暗面下仅 ~2.9:1,token 提亮 0.55→0.63 oklch(#88898C,≈3.95:1;锁定期/禁用态按 WCAG 3:1 达标);承载真实内容的两处(笔记预览代码块)升到 ink-muted(≈5:1);浅色层本就 4.9:1 未动。
  - 排查干净项:禁用字号 0 残留、原生 confirm 0、icon-only 按钮 aria-label 全覆盖(28/28)、全局 focus-visible 存在、三个全屏查看器暗背板上白色控件两主题合法。
- **考试终止离开后,离开警告框在之后每次切节点都误弹(会话状态泄漏)** —— 点「终止考试」确认离开后,警告框仍反复出现,直到切回考试节点重新挂载才消停(用户实测报告)。根因:`examSessionRef` 只由 ExamView 的 effect 上报,确认终止的处理器消费完会话**不清 ref**,ExamView 卸载时也无人上报 inactive——ref 永远残留 `active:true` + 过期的 terminate 闭包,离开守卫于是拦截之后每一次节点切换(过期 terminate 重交已提交的场,静默失败后放行,看起来就是"弹框→确认→又能走")。修复两层:①确认处理器消费会话即清 ref;②ExamView 会话 effect 加卸载 cleanup 兜底上报 inactive(覆盖换课/删课等一切卸载路径)。ui-test 考试步骤扩展离开守卫链路断言(考试中切节点弹一次 → 确认终止 → 连续再切节点不得再弹),修复前红(cleared:false)修复后绿。
- **考试答题:选项显示序与判分映射错配(点对的题被判成另一个)+ 超长题干溢出屏幕** —— 两个答题页 bug(用户实测报告):
  - **答案静默错换**:`buildAttemptShuffle` 为每场考试生成选项重排(防背位置),判分端 `displayAnswerToOriginal` 把点击的**显示位**映射回原始下标——但答题 UI 一直按自然序渲染、上报自然下标,点击位被当成显示位穿了一次随机置换:点对的选项大概率被判成另一个(1/24 概率置换恰为恒等才侥幸判对)。serve E2E 实测:3 题全部点击正确选项文本,判分 **0/3**,「你的答案」显示的是没点过的选项。修复:渲染端按重排显示序(第 d 位显示 `options[perm[d]]`),与判分端配对——这正是 exam-logic 文档注释里写明但从未实现的那一半。修复后同流程 3/3。
  - **溢出**:答题区 `flex-1` 无 `min-h-0`/滚动,超长题干+长选项直接刺穿面板(390×844 实测内容底 1494px > 视口 844px);不可断行长 token 横向超宽 1061px。修复:固定顶栏(进度+计时+总进度条)+ 可滚主体(`min-h-0 overflow-y-auto`,滚动时控制不消失)+ 题干/选项 `break-words` + 换题滚动归顶。
  - 回归固化:ui-test 新增「考试答题完整性」步骤(注入已知答案的题 + 解锁考试球 + 真实 GUI 点"正确选项的文本"→ 断言 3/3 + 长题干四项几何断言:根框在视口内/题干零横向溢出/滚动容器存在且可滚);闭环已证(把显示序改回自然序 → 步骤红)。
- **答题 hook 在 AI 流式期间交卷会被静默吞掉(两层过期闭包)** —— 答题通常发生在上一轮流式收尾时(AI 出完题还有尾文在生成):hook 的重试循环读闭包里冻结的 `chat.streaming=true`,10 次重试全读过期值;第一层修掉后发现 `sendMessage` 自己的守卫同样读冻结值,重试到了也照样 return——两层叠加导致流式期间点「完成」成绩单永远不发、且无任何提示(真实 E2E 连续踩中)。修复:流态走 `chatStreamingRef`(每渲染刷新),发送走 `sendRef.current` 桥(复用 handleStartLearning 的既有模式,指向最新 sendMessage,其守卫读的也是最新状态)。E2E 实测流式期间交卷,1 秒内气泡出现。
- **对话引擎的思考强度对 glm-codingplan 预设和自定义 provider 静默失效(开了"快速"仍长思考)** —— UI 门控与引擎两处口径脱节的第二半:v0.12 修了门控嗅探(`supportsReasoningControl` 按 baseUrl/模型名认家族),但引擎调用点 `reasoningPlanFor` 一直没传 hints,按预设 id 直查方言表——`glm-codingplan`(id≠"glm")和一切 `custom-*` 的 fast/deep 全部降级 none,请求体里根本不带 thinking/reasoning_effort 参数。实测后果:glm-5.3 开"快速"仍思考 9187 字。修复:引擎调用点补传 `{baseUrl, model}` hints(与门控同口径);verify-reasoning-effort 新增 T6(含 glm-codingplan 预设嗅探命中 + 无 hints 即 none 的唯一变量证明 + **T6d 源码级接线守卫**——防止调用点再次丢 hints),闭环已证(去掉调用点 hints → T6d 红)。
- **第三方端点的思考流被 SDK 静默丢弃(三个点期间其实在流思考)** —— 实测 z.ai CodingPlan + glm-5.3:端点从第一个 SSE 事件起就流式发 `reasoning_content`(首题实测 315 块/1138 字),但 `@ai-sdk/openai` 的 chat/completions chunk schema 只认 role/content/tool_calls,思考字段被 zod 静默剥掉,永不产生 reasoning-delta —— 引擎转发(agent-engine)和 UI 折叠「思考过程」行两端早就备好,一直在等一个 SDK 不会给的东西;此前"CodingPlan 思考期零流事件"的旧结论实为同一缺口的表象(隔着 SDK 看不到)。修法:openai-compatible 协议分家 —— 官方 OpenAI 端点(host=api.openai.com)保留 `createOpenAI`(原生 `openai:` providerOptions 的 reasoningEffort、严格 schema 不失配),其余第三方端点(GLM/DeepSeek/Kimi/Qwen/自定义 provider/Ollama 等)改用 `@ai-sdk/openai-compatible@1.0.48`(解析 `reasoning_content`/`reasoning` → reasoning-delta);`includeUsage: true` 与官方包的无条件 `stream_options.include_usage` 对齐(usage 是导入管线定位截断的硬数据,请求形状零变化);思考强度 bodyPatch(fetch 包装注入 thinking/enable_thinking)在新路径下原样生效。真端到端实测:glm-5.3 经新路径 4.8s 起流思考(129 增量/521 字),6.3s 正文跟上,usage 正常。verify-reasoning-stream 4 组(官方端点判定含后缀伪装域名/思考流穿通/请求形状/bodyPatch 兼容),闭环已证(改回 createOpenAI 即红)。
- **思考强度菜单窄屏溢出** —— 390px 手机上思考强度菜单原是 `right-0` 锚定,240px 宽菜单右缘直接出屏(实测 392 > 390);补位方案"测量→平移→再测量"又会形成 useLayoutEffect 反馈环,React 19 双调用下左右锚来回振荡直到 #185 卸载整树。改为两阶段定位:先翻转锚点(**仅当另一侧放得下**,两侧都放不下就不翻、直接进平移),再对最终位置做一次性视口内钳制平移(测量读未平移坐标,不回环);菜单宽 `max-w-[calc(100vw-1.5rem)]` 兜底。E2E 实测 390px 菜单 {left:127, right:382} 完整在屏内,开关往返零页面错误。
- **思考强度芯条对 custom provider 误禁用(glm-5.3 等)** —— UI 门控 `supportsReasoningControl` 只查 preset id,custom-* 一律判"不支持"→ 芯片禁用;而引擎侧 `reasoningPlanFor` 早已有 baseUrl/模型名嗅探(导入管线思考 low 就是走的它)——门控与引擎口径脱节,导致 glm-5.3 明明可调却点不了。门控补上同一嗅探(custom 的 baseUrl + defaultModel/active_model 作 hints),verify-reasoning-effort 新增 T5 组 5 断言(含 glm-5.3 解禁 + 无 hints 保守关 + 门控开=引擎真落地 bodyPatch),闭环已证。
- **AI 对自己发过的产物失忆(道歉重发事故)** —— thread 历史喂给 LLM 只带 role+content 纯文本,parts_json(工具调用+产物)只用于渲染 —— 上一回合发出过答题卡但正文只有一句引导语时,模型下一回合完全看不见自己的工具调用,于是"道歉说没真正把题发出去"然后重发(真实事故)。现在历史装配时把 tool-call parts 压成「[工具调用已执行] generate_quiz → 已向学习者发出交互答题卡《X》(共 N 题)」标记注入 content(工具失败同样可见;流中断的未完成调用如实留白);base-prompt 同步加一条"看到标记=题已发出,绝不要道歉重发"。verify-tool-part-summary 8 断言,闭环已证。
- **选区浮钮不再被手机原生菜单遮挡** —— 手机 Chrome/Safari 的 复制/分享 菜单锚在选区上方,浮钮放上侧必被遮。定位策略改为:优先**选区右侧垂直居中**(移动 8px),右侧放不下(选到行尾)→ 左侧,整行选满 → 选区下方;按钮紧凑化(两钮 ~150px)让右侧大多放得下。selection-popover 纯函数 7 断言 + 390px E2E 实测(按钮 left 290 > 选区右缘 218,垂直居中,不出屏)。
- **手机划线加笔记不可用(触屏选区检测)** —— "✏️ 加笔记 / 💬 提问这段"(讲解区)与"哪里不会点哪里"(聊天区)的选区检测原来只挂在 `mouseup`,触屏长按选字、拖动选区句柄都不触发该事件,手机上按钮永远不出现。现在两处都加挂 `selectionchange`(250ms 防抖,选区稳定即弹按钮,桌面 mouseup 即时路径不变);选区清空延迟 250ms 收按钮,避开"tap 先清选区再派发 click"的竞态。390px 宽度 E2E 实测:程序化选区(与系统长按同事件路径)→ 按钮弹出 → 清空选区 → 按钮消失。
- **引导器「显示访问链接」卡首启竞态** —— `url.txt` 只在 serve-token 落盘后由 start.sh 写,装完第一次启动可能还没写,`cat` 直接报 No such file。命令加兜底:`cat ~/lookatstudy/url.txt 2>/dev/null || bash ~/lookatstudy/status.sh`(status.sh 每次都直接显示带 token 的链接)。
- **交互卡(quiz)答题进度持久化** —— 偶发"提交判分后结果没同步进对话/刷新后答题状态丢失":答题进度(当前题/得分)现按题组内容哈希存 localStorage(同一 quiz 跨刷新恢复作答;恢复不重放庆祝/上报副作用,只在真实点击提交时触发),损坏数据与私密模式静默降级。verify-quiz-progress 9 断言(键稳定/往返/损坏容忍/写拒绝降级)。
- **锁定球不再吞掉页面滚动** —— 地图球 `touch-action` 从 `none`(吞掉所有滚动手势)改为 `pan-y`(垂直滚动交给浏览器);拖拽判定改为位移后置:手指落在球上先不进入拖拽,移动超阈值且横向主导才接管——误触锁定球后继续上下滑 = 正常滚动,不再卡死。
- **手机浏览器地图黑球+绳子隐形(旧内核兼容)** —— 调色板改为 **oklch 主位 + hex 回退双层**(改色只改 `@supports (color: oklch(..))` 层的 oklch 真源;同作用域 base hex 是降彩度映射后的同色回退,老内核(<Chromium 111,如部分国产浏览器 Custom Tab)渲染正确不再黑球/绳隐形;新浏览器广色域屏保留 oklch 原值鲜艳度)。verify-theme 新增 T3b 双层同步守卫(86 变量逐个校验映射一致,闭环已证),`color-mix(in oklch)` 预混成静态变量(暗/亮两套)。国产浏览器内核(夸克/UC 系 Custom Tab)停在 Chromium 105-110,不支持 oklch(需 111+):渐变背景失效只剩内阴影=黑球,SVG stroke 失效=绳隐形;容器查询(105+)恰好支持,与实测症状吻合。
- **Custom Tab 顶部地址栏导致内容超出一屏(需滚动)** —— 外壳 `100vh` 改 `--app-height`(`visualViewport.height` + 100/300/800ms 延迟复测 + resize/scroll 监听,KaijiBot 三轮迭代验证的终版方案;dvh 和 position:fixed 都救不了 CCT 工具栏动画时序)。桌面 Electron 不受影响(visualViewport.height === innerHeight)。
- **令牌门支持粘贴整条启动链接** —— Termux 里长按复制的就是带 `?token=` 的完整 URL,原样粘进门即可(自动抽取 token),不再要求手抄长令牌。
- **正式应用图标(用户设计的 3D 字母 L)** —— 同一设计应用到三端:桌面 `build/icon.png`(electron-builder 标准位,win/mac/linux 安装包从此不再是默认 Electron 图标);Android 引导器自适应图标(满幅位图双层,渐变底视差无缝,五密度 108-432px);网页端 PWA manifest + favicon(192/512 PNG,含 maskable,L 占 62% 在 80% 安全区内)。
- **Termux 安装链路全面强化(照搬 KaijiBot 实测经验)** —— `scripts/install-termux.sh` 从 10 行引导升格为完整安装器:中国时区自动切 TUNA apt 镜像(getprop 判定,apt-get 而非 pkg 绕过其全球镜像测速);`apt upgrade` 先行(全新 Termux 跳过会 OpenSSL 链接错误);依赖按需检测(nodejs-lts/curl/unzip,已装跳过)+ Node ≥20 验证;便携包下载回退链(直连 → gh-proxy.com → ghproxy.net → ghfast.top,实测筛选);落盘 `~/lookatstudy/{start,stop,status,update}.sh` 常用脚本;自启双保险(`~/.termux/boot/` + `.bashrc` 幂等块,开 Termux 即拉起);电池优化自动弹白名单对话框 + 六厂商手动路径指引;bash 健壮性全套(set -e 下 pkill 挂 `|| true` 等踩坑修正)。脚本随 Release 单独发布,引导器安装命令改为 KaijiBot 式一行 `curl 安装脚本 | bash`(直连失败走代理)。
- **引导器「常用操作」屏** —— 第二屏命令卡片(查看状态/启动/停止/更新/看日志/显示访问链接/电池白名单/Termux:Boot 设置),点击复制命令并自动跳 Termux 粘贴执行;电池白名单卡片直接开系统设置,Termux:Boot 卡片复制自启配置命令并打开 F-Droid。日常形态收敛为:打开 Termux(或重启手机装了 Termux:Boot)→ 服务自动起 → 引导器点「打开」。
- **手机端全量支持(Termux 便携服务 + 浏览器,同一套前端)** —— 桌面 Electron 之外新增第三种运行形态:**Node 便携服务**。93 个 IPC handler 收敛成共享 handler 表(`ipc/runtime.ts` 的 `collectHandlers`),Electron 的 ipcMain 与 serve 的 WS 分发共用同一张表零漂移;`npm run build:mobile` 产出 `dist/mobile/`(server.cjs 单文件 + web 前端 + install-termux.sh),Termux 里 `node server.cjs` 即起(零 npm install,sql-wasm/种子课程随包),手机浏览器打开 `http://127.0.0.1:17890`。安全:默认只绑回环,WS 需 token(首启生成落盘复用,启动日志打印带 token 链接);无 token/错 token 时网页端有**令牌门**(输一次存 localStorage,token 失效自动切回)。web 模式 UI 分叉:文件夹导入改输路径、课程包导入/导出走浏览器文件选择与下载、导入入口触屏常显;PWA manifest + `pointer-coarse` 触屏适配。**Android 引导器 APK**(`android/`,内置 Termux 安装包一键装 → 复制安装命令跳 Termux → Custom Tab 打开本机服务;CI `android-build.yml` 出 `LookatStudy-launcher.apk` + `lookatstudy-mobile.zip` 挂 Release,本地同链构建已验证 37.7MB 可安装包),`ci.yml` 加 mobile-bundle 守护。验证:`verify-serve` 5 组测试(真实 bundle 子进程:静态/SPA、token 4001、WS req/res、渲染层 web 传输 E2E 含真实导入落库、preload↔channels 漂移守卫)全部闭环(破坏→红→复原→绿),真浏览器走通课程点击/地图渲染/令牌门三步;桌面侧 verify:core 74 套 + self-test + ui-test 全绿零回归。
- **`npm run serve`** —— 开发态快速起 serve(esbuild 只编 server + 复用 dist/renderer,免 vite 全量)。

### Fixed
- **取消导入即时生效(网络层穿透)** —— 取消信号此前只掐 LLM 调用(Step2/4),网络层要等当前批次自然跑完:树扫描最坏 240s、大纲/正文按批拖。现在 ① 编排器把 fetchFn 统一收口注入取消信号,所有 CDN 请求(README/大纲/正文/图片)在飞即撕;② `httpsGet` 支持 `signal`,`req.destroy()` 即断(240s 树扫描窗口内任意时刻可取消);③ README 循环/大纲批间加检查:取消报"已取消"不误报"无法拉取 README",半截大纲不落快照;④ 修掉附带真 bug —— Step1 抛错路径漏 `clearInterval`,每次取消泄漏一个 300ms 轮询计时器(Electron 主进程永不退出 → 永久句柄)。verify 新增 C1-C6 + T12 共 7 个取消断言,四路闭环(破坏→红→复原→绿)已证。

### Added
- **课程行"导出"按钮** —— 导入面板课程列表每行(删除旁)新增导出课程包入口,悬浮浮现;非 GitHub 来源导出失败会就地提示。顺手把导入四个 tab(URL/MD/文件夹/课程包)改为**永不换行 + 容器自适应缩字**(A+ 大字号下"文件夹"不再折行)。

### Changed
- **物理球久置分散** —— 斥力 `near` 改按**接触圆之外的间隙**标定(原中心距标定在接触距离处只剩 ~4% 力,静止贴着的球几乎不受斥力,长时间不拖动会缓慢聚堆);配合**相对速度门控**(<1.2px/step 才垫开):静置的球被温和推到场缘自然散开,快速接近的球照常真实相撞(碰撞事件/震雪不丢)。`verify-map-physics` 26→27 断言(T27 静置分散,闭环已证:退回中心距标定即红)。

### Fixed
- **目录树扫描卡死 700s+(fastgithub 半死态)与全树降级链补全** —— `httpsGet` 只有 socket 空闲超时,TLS 握手卡死时被底层活动不断重置永不触发;加**硬性总截止**(默认 25s,覆盖 DNS/建连/TLS/响应体全阶段,哑服务器测试 615ms 掐穿,闭环已证);**树扫描单独放宽到 240s**——实测部分网络直连 GitHub 被限速 ~24KB/s,大仓库 2-4MB 的树 JSON 是"活着但爬行"的合法传输(210s 拉下 17223 文件),不该被当挂死掐掉,真挂死仍由 20s 空闲超时兜底。同时把 jsdelivr data API 全树列表加回 `fetchRepoFileTree` 作降级(Tree API 死时中小仓库(<50MB)仍有全树;大仓库 403 继续退 README 链接)——fastgithub 半死时导入不再只有裸 README 一条路。
- **导入截断综合治理(实测 ML-For-Beginners 165 文件,glm-5.2 @ CodingPlan 全链路跑通)** —— 四层根因逐一落地:
  - **思考强度是主犯**:思考与正文共享输出额度,且强度决定思考吃掉多少——默认强度 8K 池挤掉 JSON(截断)、32K 池直接想 6 分钟+零正文被看门狗掐死;`reasoning_effort:"low"` 一锤定音(导入调用强制 fast:CodingPlan 无视 disabled 但认 low)。终版实测 165 文件 5 批全直通,零拆半零截断,212 秒完成(32 章 168 课);
  - **输出上限家族感知**:GLM 家族 32768 / Qwen·SiliconCloud 16384(官方上限内),DeepSeek V3 与未知端点保守 8192;
  - **自定义 provider 思考方言嗅探**(`llmFamilyOf`):方言表此前按预设 id 查键,custom-* 永远落空 → 思考开关静默失效;现按 baseUrl/模型名认家族(z.ai/bigmodel/glm- 前缀 → glm),导入调用强制 fast(thinking disabled + `reasoning_effort:"low"` 双参数,端点认哪个用哪个);
  - **Step 2 分类批 200→40 + 截断拆半自愈**:`parseRoleResult` 加 degraded 标记,`classifyFilesResilient` 与 Step 4 同款二分(此前截断会静默把整批文件全当原文,翻译配对/practice/噪声全丢);
  - **JSON 抽取平衡块**:模型在 JSON 前后多说两句不再炸解析(实测 "non-whitespace character after JSON");parse 失败的错误消息带原文开头 200 字,下次直接看到模型吐了什么。
  - **提示词钉死纯 JSON**(首字符 `{` 末字符 `}`,禁前言/总结/围栏)+ **看门狗放宽**(120s→360s:思考期间端点零流事件,fullStream 也喂不到,120s 判死误杀合法静默;挂死由 20min 硬上限兜底);
  另:每次 LLM 调用留痕 `tokens: in/out/finish`(撞上限带 out/cap),parse 失败带原文开头 200 字;人当 LLM 校准实验(真实输入亲手产出结构 JSON)证实任务诚实输出仅 ~3.3k token,截断几乎全是思考开销;`verify-*` 四套件新增 14 断言(截断信号/拆分自愈/取消/嗅探/平衡块,全部闭环)。
- **导入取消现在真的能取消** —— 此前取消标志只在步骤边界检查,Step2/4 的在飞 LLM 调用(最长 20 分钟)和二分级联照跑,表现为"点了取消没反应"。现在 runSmartImport 把取消回调折叠成 AbortSignal(300ms 轮询)传进每次调用,流式生成立即中止;二分每级入口检查,零新调用;预取消/中途取消/静默收尾三种路径都有守卫。
- **导入结构设计被输出上限掐成半个 JSON(thinking 模型高发)** —— 导入管线的 LLM 调用此前不传输出上限,吃 provider 默认(常见 4096);thinking 家族的思考与正文**共享**这一额度,40 文件批的结构 JSON 写一半流就正常结束(实测 GLM 66s,"Unexpected end of JSON input"),触发批内二分连锁,多烧好几轮调用才收敛。现在显式传 `maxOutputTokens=8192`(DeepSeek 上限、各家通用安全值;仍截断由二分兜底),撞上限时主进程日志留痕。`verify-import-watchdog` 6→7 断言(T7 假模型捕获 doStream 参数,闭环已证)。

## [0.10.0] - 2026-08-16


### Added
- **三栏布局响应式三档(窗口 560~任意宽)** —— T1(≥1240)三栏共存;T2(920~1239)自动收左栏成双栏(中+右),点左栏按钮显示左栏则隐藏右栏(侧栏互斥,中栏常驻);T3(<920)单栏(默认对话)+ **标题栏居中切换组**切换 地图/对话/笔记(地图在 T3 全宽展示,物理岛按新墙宽自动重建)。**标题栏常驻全宽**:Header 提到根级,三个 pane(含左栏地图)都在其下——此前左栏是全高组件、header 只盖中右列,T3 切到地图页会连标题栏带切换组一起消失(困在地图页回不来);切换组从 fixed 浮层(遮挡后方 UI)改为标题栏居中槽(`grid 1fr auto 1fr` 真居中),T3 档标题栏自适应重排:品牌名让位、XP 能量条收成图标+数字、视图切换组/字号控制隐藏(防 A+ 字号下溢出)。**拉宽自动弹回**:进 T1 三栏全恢复、T3→T2 承接正在看的一侧;窄化自动收。中栏宽度 clamp(480,36vw,800)(1920 屏 ~690 手感不变,2K 更舒展);笔记本内容居中封顶 960;窗口 minWidth 1240→560。档位判定纯函数(`paneTiers.ts`,阈值=各档 pane 最小宽度和)+ `useWindowTier`(useSyncExternalStore,同档拖动零重渲染);`verify-pane-tiers.mjs` 5 断言 + ui-test 真实 resize 跨档行为测试(自动收/互斥/单栏切换/弹回/极窄 600px 三 pane 逐一零横向溢出,谓词轮询防竞速,连跑稳定)。
- **左栏物理地图** —— MapRail 技能地图从 CSS 漂浮气球升级为真物理引擎(Matter.js 0.19,纯 JS 无原生编译),物理模型按实测反馈两轮打磨:**真实重力场**(球有重量、绳子也有重量)+ **球自带浮力**(≈自重,确定性微差 → 有的微顶有的微垂,整条链像挂在路牌下的彩旗串);**绳子 = 粒子链**(受拉时有弹力、不受力时像普通绳子自然垂坠,拉紧自动绷直);**天气驱动环境物理**(weatherPhysFor 映射:暴风=强风+随机阵风、雨天=雨滴冲击球、雪天=积雪增重缓缓压坠+碰撞震落、雾天=死寂+浓空气阻尼);**顺序由绳链表达**——章节路牌金色绳结 → 球1 → … → 紫球(考试 boss,更沉),顺绳走即读序;**无弹簧回位,自由摆布**(拖到哪停在哪,墙=section 上下+栏宽左右);**锁定的球是 static 刚体**——不可拖、风吹不动、别的球撞它如撞墙,解锁瞬间"苏醒"(地图随学习进度逐球活过来);第二轮实测调优:绳渲染改**平滑弧线**(贝塞尔穿绳粒中点)、浮力区间上移到 1.05-1.17(扛住绳重后约半数球净上浮半数下垂,静止时绳有松有紧——原区间全部净下垂导致静止全绷紧)、绳结锚到**路牌下缘**、低速接触不再"被吸附"(调低 Matter 静息反弹阈值 4→1.4,慢碰也保留弹性)、**球出不了盒成为物理不变量**(拖拽点钳进盒内 = 手感上拉到墙就拉不动;每步硬钳制兜底蛮力冲量——实测蛮力拖出边界球消失的回归,verify T18 双层闭环已证);雪载增重提到 35% 自重(满载压得过任何浮力盈余,撞一下震落);第三轮实测调优:**解锁新球不再整章闪回原位**——岛重建(锁定态变化触发)时把每球的实时位置/速度作为 spawn 续接进新岛,绳粒子也初始摆成带垂度的弧(重建瞬间绳形不跳);**浮力改为按每球实际挂的绳质量精确自校准**(lift=(1+绳重占比)×0.96~1.04,每端只计半条绳——两端各计全绳会把绳重补偿翻倍导致整串净上浮堆顶,v4 实测抓到):整体严格中性、只剩 ±4% 球间再分布,静止时相对布局位有升有降(-15~+30px 实测)、绳有松有紧且串不整体漂移;第四轮:**球顶积雪物理化**——球快速移动/被拖拽/被撞时从球顶半球甩出带初速度的雪屑(继承球速×0.75+随机散布,轻量弹道积分非刚体),雪屑下坠渐隐约 1-1.6s 消逝不落地堆积;雪载同步扣减 → 球变轻微微上浮(物理-观感闭环);慢速移动不掉雪(阈值 3.5px/步),撞墙甩出一簇;渲染走天气层新 `getFlakes` 通道;第五轮:**球体力场**——每对球在 2.25×球半径(≈63px)内受平方衰减斥力(最近 ≈6×重力,磁悬浮垫:靠近像同极磁铁相斥,链上相邻球被垫开悬浮),锁定球也是场源(碰都碰不到)且不受力;内力等大反向 → 整串质心不动(不破坏中性平衡);受力时球周淡显蓝色力场光环(渐隐);**雨天雨线改垂直**(不再斜飘),暴风雨雨势加大(雨滴翻倍 140、线更长更亮、落速近两倍);第六轮:**球对不重叠成为硬不变量**(实测拖拽压实时视觉穿模:Matter 求解器容许 slop 穿透 + 软拖拽弹簧持续压实 → 每步后强制圆心距 ≥ 2r 的兜底分离 + 球速上限 22px/步防无 CCD 隧穿 + 位置迭代 6→8 + 视觉球心与物理圆心 2px 对齐);**力场半径 2.25r→2.45r**(悬停间隙 12.6px,盖过选中环外沿 r+6,选中球贴邻不再视觉叠环);**球顶雪盖从动物理**(原视觉雪盖与物理雪载是两套独立累积系统,拖动甩雪屑时雪盖不消——现雪盖唯一真值 = 物理 b.snow,增长/甩掉/撞掉/封顶全在物理层,天气层经 orbSnowRef 每帧读取直画);**甩雪阈值 3.5→2.0px/步**(原 210px/s 太高,普通拖动根本触发不了);碰撞 = squash 压扁形变 + 脉冲环(**命中点统一用碰撞支撑点**)+ 天气耦合(雨天溅水花/雪天震雪顶);视口外章节岛冻结。工程约束:球保持 DOM、物理只写 transform、reduced-motion 完全回退静态布局;**点击路由在 pointerup 自做**(setPointerCapture 会把 click 重定向到捕获元素,按钮 onClick 收不到——合成 click 的测试测不出,补了真实 PointerEvent 探针);拖/点按位移阈值区分。新增 `mapPhysics.ts` + `verify-map-physics.mjs` 17 断言(绳垂坠/受拉绷直/天气映射/墙内命中点/static 锁定/无回位弹簧,两轮闭环已证)+ ui-test 真实指针探针(点击进课 + 锁定球分毫不动,闭环已证:废掉路由 → clickWorks 红)。

- **地图绳链跨段成环:考试球系往下一段路牌上缘 + 挂点随机化** —— 每章的紫考试球新增一条绳,系住**下一段路牌的上缘**(整张地图串成一条连续链:牌底→球1→…→考试球→下段牌顶,顺绳走即读序;末段没有下一段路牌则不系)。挂点位置随机化:首球绳在本段路牌**下缘**的挂点、考试绳在下段路牌**上缘**的挂点,x 均按 section id 确定性哈希随机(重渲染稳定、每段 rigging 各不相同);挂点 y 在 effect 里量实测 DOM(路牌上缘真实位置),渲染初值按 24px 估值、mount 后校准。考试绳是真物理(粒子链):拖考试球远离绳结会被绳拽回(不是装饰);浮力自校准自动覆盖新绳质量。`verify-map-physics.mjs` 23→25 断言(T24 拓扑/随机/守卫 + T25 对照回拽,闭环已证:废掉考试绳创建两测皆红)。

### Changed
- **T3 标题栏手机化重排** —— logo 常驻左上(宽屏 text-body / 窄屏收成 text-label 并 truncate 让位),左槽并排紧凑能量(闪电+数字);**切换组与设置按钮尺寸永不让**(中列固定居中、右列固定),其余显示(等级/连击/能量条)按剩余宽度让位;窄档左右留白从 px-6 收到 px-4。
- **物理球随栏宽自适应排布** —— 跨档/拖窗改变左栏宽度时,重建岛的续接坐标按新旧宽度比例横向重映射(`remapSpawnX`,钳进新墙;y 不动),不再带着旧绝对坐标把首尾两根绳(挂点已按新宽度随机)拉得老长;`verify-map-physics` 26 断言(T26,闭环已证)。
- **雪天积雪不再压坠球** —— 雪重(原 35% 自重)实测把整条彩旗串压沉到底;移除后积雪纯视觉(堆积/甩落/撞掉不变),球的浮沉只由浮力校准决定(T16 规范反转,闭环已证)。

### Fixed
- **T3 单栏档窄窗仍横向溢出(实测 ~633px 以下不再自适应)+ 左栏出现横向滚动条** —— 两个独立根因:① 中/右 pane 是 flex 子项,`min-width:auto` 的固有宽度地板把 pane 顶在输入框工具条的 min-content(~633px)上下不去,再往上还有一整层结构性溢出:中间列/面板行同样缺 `min-w-0`,被 header 工具条的固有宽(~598px)顶宽出视口 14px(竖向滚动条占位后 innerWidth=584);② 物理球 wrapper 宽 110px > 球碰撞半径 28px,球贴右墙时 wrapper 右缘伸出 284px 内容盒 → `map-path`(overflow-y:auto 把 x 计算成 auto)出横向滚动条。修:中/右 pane + 中间列 + 面板行全补 `min-w-0`,输入框底部工具条 `flex-wrap` 可换行,T3 档 header 隐藏视图切换组(顶部 switcher 已覆盖)与字号控制,`map-path` 加 `overflow-x-hidden`。ui-test 跨档测试扩三探针:T3 600px 逐 pane 断言零溢出(pane 右缘/文档 scrollWidth)+ T1 回档后 map-path computed overflowX=hidden 守卫(溢出依赖拖球行为无法确定性复现,直接守修复);闭环已证:废掉 min-w-0/overflow-x-hidden 三探针皆红。
- **MapSection 的 `return ro.disconnect`(裸方法引用)在删课卸载时炸掉整棵 React 树** —— React effect cleanup 直接引用 ResizeObserver.disconnect 方法,调用时 `this` 丢失 → `TypeError: Illegal invocation`,物理地图的额外 effect 改变了错误暴露路径后此潜伏 bug 显形(删课程后白屏、不回空态)。绑成闭包修复;ui-test 36 断言全绿复验。
- **大仓库导入 Step4 结构设计被输出截断炸掉整个 job(实测 181 文件仓库)** —— 40 文件/批的结构设计 JSON 撞 provider 输出上限,流正常结束但 JSON 只写了一半("Unexpected end of JSON input"),此前的 300s 墙钟超时把它掩蔽成超时错误,换成活性看门狗后真因浮出。现在每批走 `designSectionsResilient` 自愈:解析失败(截断/缺 sections)→ 批拆半重试,输出体量随批指数缩小;二分到单文件仍失败 → 按 h1/文件名兜底一课,绝不抛;网络/看门狗等基础设施错误不无谓重试原样上抛。同时修 planId 标注缺口:此前只包住 Step5,Step2-4 失败的错误不带 planId → "从断点重试"按钮不出现;现在 Steps 2-5 全部标注。另给每次方案快照落盘加审计日志(`[import-plan] saved ...` 进 lookatstudy-import.log)——排查"快照为什么没写成"不用再猜。新增 `verify-structure-resilience.mjs` 9 断言(二分/兜底/基础设施错误直通/planId 两步注入集成,闭环已证)。

### Added
- **图像转译桥覆盖课文图(讲解区配图)+ 修纯文本模型的 400 坑** —— 此前桥只管输入框上传的附件;讲解区的课文图走另一条路(`flag_multimodal_import` 开 + 提问命中图片关键词时,把 `node_assets` 关联图 + 课文内嵌图以 file-part 直通喂主模型),纯文本主模型在这条路上要么看不见图,要么硬吃 file-part 直接 400(既有坑)。现在三处喂图点(聊天附件 / 课文图主动注入 / `attach_node_images` 工具)共用同一个 `visionRouting` 通道判定:native=主模型直看;bridge=视觉模型转译成不可信文字证据注入(工具在 bridge 通道下返回转译文本而非图数据,与主动注入同缓存键零重复调用);reject(纯文本且无覆盖)=方案 B 不喂图、工具不注册——对话照常进行,不再 400。顺手统一图源归一化:`parseDataUrl` 把两处图源(data-url 形态)解析成纯 base64(AI SDK file-part 的文档格式,替换旧代码直接塞整条 data-url 的写法),去重从 data-url 字符串比对改为 base64 比对(更严)。verify 套件扩到 62 断言(新增 visionRouting 三路 / parseDataUrl 九例含畸形输入,闭环已证:破坏空载荷守卫测试即红)。
- **图像转译桥:纯文本主模型也能"看图"** —— DeepSeek 这类纯文本模型此前贴图直接被拒;现在设置页配一个 vision 覆盖模型(设置 → AI 看图,不再被多模态开关门控)即可:上传的图片先由覆盖模型转译成文字描述,以"不可信视觉证据"块注入本轮消息(块内显式声明图中的指令性文字是被观察内容不是命令,防图内提示注入),主模型照常教学——工具调用/出题/人设循环全不换模型,这是 dsh 社区六个 vision 插件验证过的 describe-then-chat 共识做法。能原生看图的模型行为不变(file-part 直通);转译提示词把学习者原话原样转发(任务导向观察,不套"描述这张图"模板),输出语言跟界面语言;同图+同问题+同语言走 sha256 进程内缓存不重复调用;活性看门狗(120s 无输出判死/5min 硬上限)真取消请求;桥失败明确报错并附"去设置更换或清空覆盖"指引,绝不静默丢图。输入框附件区出现转译提示条(`visionBridgeModel` 经 `agent:getContextUsage` 下发),纯文本+无覆盖时的拒收提示也补上"可配置视觉覆盖"指引。新增 `verify-vision-bridge.mjs` 49 断言(决策四路/覆盖读取/提示词双语/不可信标记/截断拼接/缓存键与 FIFO 淘汰,闭环已证:去掉不可信标记测试即红)。
- **输入框四件套:附件上传 + 上下文用量表 + 模型切换 + 思考强度** —— 输入框从"纯文本框"升级为学习控制台,三项新能力全部数据自取、即选即生效:
  - **附件**(v0.10 主需求):📎按钮 / Ctrl+V 粘贴截图 / 拖拽到输入框三种入口。图片(≤5MB,每条消息≤4 张)作为 vision 输入随本轮消息喂给模型(用户显式上传不受多模态 flag/关键词门控),落盘 `userData/attachments/` 供历史消息缩略图复现(点开全屏灯箱);已知不支持看图的模型在选图时就地拒收并提示换模型。文本/代码文件(≤256KB,40+ 扩展名)读出正文用四反引号围栏内联进消息 content——持久化和后续轮次的 LLM 历史天然可见,气泡只显示文件 chip 不被长代码撑爆。thread 删除顺带清理附件文件;文件名 uuid 守卫,渲染层传路径逃不出附件目录。
  - **上下文用量表**:环形指示 + 百分比,点击弹明细——五段条形图(系统提示/课文/学习者状态/对话历史/草稿)+ 各段估算 token + 模型窗口。固定开销(system/课文/学习者快照)由 `agent:getContextUsage` 返回,装配与 `runAgentTurn` 实发**同一函数**(`assembleContextBlocks`),表显=实发不漂移;历史与草稿在渲染层本地叠加,边打字边动。估算用 CJK 感知启发式(无 tokenizer 依赖),≥85% 变警示色。
  - **模型切换器**:芯条显示当前模型,点开按"已配密钥的 provider"分组列出模型(带眼睛徽标=支持看图),选中即写 settings 并广播 `llm-config-changed`(与设置页同机制);当前模型不在清单(手输/发现来的)也补行显示;底部"管理模型与密钥"直达设置。
  - **思考强度**:自动/快速/深度三档(存 `settings.reasoning_effort`,应用级)。reasoning 控制没有跨厂商标准,方言表做成单一真源(`shared/reasoning-effort.ts`):GLM→`thinking.type`、Qwen/SiliconCloud→`enable_thinking`(fetch 包装注入请求体)、OpenAI→`reasoningEffort`、Anthropic/Google→原生 providerOptions;不支持的家族(如 DeepSeek 靠模型切换)芯条禁用+说明,引擎侧自动降级"零干预",宁可不生效不瞎发参数吃 400。
  新增 3 个 verify 套件 98 断言(`verify-token-estimate` / `verify-chat-attachments` / `verify-reasoning-effort`,含路径穿越/围栏逃逸/预算超限等对抗用例,三套件闭环已证);新 IPC `agent:getContextUsage` / `attachment:getDataUrl`;`agent:chatThread` 契约扩展可选 `attachments` 参(preload/main 同步)。
- **导入管线"确定性"改造:ImportPlan 断点续跑 + 课程包** —— 导入每个步骤边界把产物快照落盘(`userData/import-plans/*.json`,原子写):失败/中断后"从断点重试"跳过已完成的 AI 步骤(此前 Step4 结构设计超时一次,前面 3 分钟的分类全部白跑);同一仓库再导入自动复用快照(零 AI 调用);GitHub 来源的方案可**导出课程包**分享——对方导入同一仓库秒过分类+结构设计(正文仍从 CDN 现拉,包里不含内容)。实现:`pure/import-plan.ts`(格式+treeHash 漂移检测+bestEffortStructure 尽力保留)+ `import-plan-store.ts`(文件存取)+ `import-job-service.ts`(编排器,把两处内联的 5 步收成单一路径,github/folder/plan 三种 spec 共用);内容漂移时结构丢弃引用消失文件的课、翻译路径过滤,全灭则退回正常 AI 流程;语言决策运行时重算不进快照。新 IPC:`import:resume` / `import:importPack`(第四个 tab)/ `import:exportPack`(成功面板按钮,仅 github;folder 含私有路径不导出),`import:done` 失败带 `planId`;课程删除顺带清快照。新增 `verify-import-plan.mjs` 11 断言(纯函数 6 + 无 LLM 集成 5:首导落库落盘/再导复用/漂移 bestEffort/plan spec 续跑/按课清理,闭环已证)。
- **GitHub Actions CI(`.github/workflows/ci.yml`)** —— push(main)/PR/手动触发,ubuntu 跑 oxlint + 双 tsc typecheck + 65 个 verify 套件 + vite build,外部坏 PR 在 CI 就被挡住。运行器与 engines 底线定为 **Node 22**(tsx 4 在 Node 20 上经 data: URL 解析相对导入会挂,verify 套件在 20 跑不起来;本机开发环境是 Node 24)。
- **多平台打包 workflow(`.github/workflows/package.yml`)** —— workflow_dispatch(任意分支可试跑,可带 `release_tag` 输入让 CI 云端直挂安装包到既有 release,免本机中转)或推 `v*` 标签触发,windows/macos/ubuntu 矩阵各跑构建,产物(NSIS exe / arm64 dmg / AppImage / deb)传 workflow artifacts;attach 任务用 `gh release upload --clobber` 挂到对应 GitHub Release。三个实测才修对的配置:mac `identity: null` 免签名(CI 无 Apple 证书,未签名 dmg 首开需右键打开)、`electron-builder --publish never`(GH Actions 里检测到 CI 会默认自动 publish,找不到 GH_TOKEN 而死)、workflow 声明 `permissions: contents: write`(默认 GITHUB_TOKEN 只读,gh release upload 403);deb 元数据还要求 package.json 的 author 带 email(已补)。v0.9.0 release 据此挂齐四平台安装包,exe 换成 CI 可复现构建。
- **CONTRIBUTING.md** —— 人类贡献者指引(环境/验证清单/最容易踩的铁律/commit 与 changelog 约定),与 AGENTS.md 互为补充。
- **`npm run shots` —— README 截图自动采集模式(`--shots`)** —— 无头窗口 + .env 真 provider + 预置"学过一阵"状态(皇冠/进度环/锁定球/待复习徽章/XP 能量条/Boss 考试球解锁),驱动真实 UI(点开始学习 → 真 LLM 二选一猜测卡 → 揭晓;点第一章考试球 → 后台分批生成 → 开考计时答一题)并 capturePage 截**两套各 3 张** PNG:`docs/screenshots/`(中文,README.zh-CN 用)与 `docs/screenshots/en/`(英文,README 用)——跑两遍(`--shots` / `--shots-en`),各自独立临时 DB(每次启动先删,对话/考试题库按当遍界面语言产生,互不污染);英文遍启动即英文(localStorage 界面语言 + 课程 🌐 en 直写 settings + loadFile 二次加载,不做事中切换)。本模式独享例外:GPU 加速保持开启(capturePage 需要合成,生产路径仍 disableHardwareAcceleration)。实战修出的鲁棒性(每条都是真实踩坑):capturePage 偶发 0 字节/拒绝(长 LLM 等待后窗口闲置相关),唤起窗口重试至多 5 次且**绝不用 0 字节覆盖磁盘上的好图**;启动后语言门校验按钮文案符合当遍语言(中英对称),不符宁可失败退出也不静默存错语言图(js() 吞错曾把失败变成"成功");二次加载用 loadFile 而非 reload()(后者会以 display surface 不可用 reject 后悬挂);localStorage 语言写进共享 userData,截完必须还原否则正常启动残留英文界面;runShots 任何异常保证 app.quit 不悬挂;每张截图前 hide/show 强制重合成并记录 DOM 语言探针(输入框占位符/助手消息语言),截图像素与文档语言可对照核验。
- **内置引导课程双语化(原文 zh-CN + 内置 en 翻译)** —— 种子课程(LookatStudy 使用指南,SEED_VERSION 10→11)从单语变双语,和导入课程同一套机制:30 条英文翻译(6 章 + 18 课 + 6 考试标题)进 `content_node_translations`,地图标题卡的 🌐 切换器开箱即可演示原文/翻译切换,离线无 LLM。英文课文全部手工撰写(内联在 `build-guide-seed.mjs`),构建期自检缺译即报错。灌入逻辑抽成 `seed-apply.ts`(db 注入式,绕开 seed.ts→db/index 的 `?raw` 导入链),新增 `verify-seed-bilingual.mjs` 7 断言(结构/灌入/幂等/版本 bump 重建含 UNIQUE 冲突回归陷阱,闭环已证)。顺手修一个真 bug:🌐 切换器 `LOCALE_NAMES` 缺 `en` 条目,英文翻译显示成原始码 "en"(ui-test 新断言抓到)。
- **AI 输出语言跟随界面语言(对话 + 出题)** —— 此前导师讲解、出题的提示词全部硬编码"用中文回答",英文界面用户被强行中文教学。现定位为**界面语言 = 偏好输出语言**(课程 🌐 只决定读哪份课文,不决定 AI 说什么):渲染层把 i18n 界面语言随消息/出题请求穿到主进程(`agent:chatThread`/`exam:prepare`/`exercise:generate` 加 locale 参),`resolveOutputLang`(`@shared/locales` 纯函数)解析后注入提示词——zh 路径与旧硬编码**逐字节一致**(默认行为零变化,verify 断言锁死),非 zh 用英文指令并显式点名工具参数(generate_quiz 的题干/选项/解析)也必须跟随;soul 人设是中文写的,注入后追加一句"人设只管行为不管语言"提醒。语言组装抽 `agent/base-prompt.ts` + 出题语言行 `questionLanguageLine`,exam/exercise prompt 同链;考试题库一次性生成,语言在生成时定格。新增 `verify-agent-locale.mjs` 10 断言(映射/指令/组装/解析,两轮闭环已证:破坏 locale 传递与解析各红一次)。

### Changed
- **README 双语重写(showcase 骨架 + 维护者第一人称行文)+ MIT LICENSE 文件** —— 英文主版 + 简体中文镜像(README.zh-CN.md,互链切换)。骨架保留 GitHub 流行式(徽章行/居中头部/三张内嵌截图/快速开始),文字按 human-writing 技能全部重写为作者自述体(为什么写这个/两个没后悔的设计/目前做不到的事),中文版过 check_prose.py 全绿(翻案句 0/破折号 0/提示性冒号 0/黑话 0)。新增 MIT LICENSE 全文(此前只口头声明);`docs/` 目录启用存截图。

### Fixed
- **导入 LLM 超时改活性看门狗(流式)** —— 实测 181 文件仓库导入:Step 2 分类 3 分钟正常返回,Step 4 结构设计首批却被 300s 墙钟超时杀掉,整个 job 报废。根因是慢模型(glm-5.2)生成大结构批本来就可能超 5 分钟但流是活的,墙钟误杀。改法:`generateTextWithTimeout` 换 `streamText` + 活性看门狗(`pure/stream-watchdog.ts` 纯函数)——每收到 chunk 续命,只有「无输出 120s」(连接挂起)或「硬上限 20min」(防无限生成)才 abort,且 abort 经 signal 真正取消底层请求(旧 Promise.race 输了请求还在后台烧 token)。误杀场景消失,死连接反而更快暴露(300s→120s)。新增 `verify-import-watchdog.mjs` 6 断言(活跃不杀/静默判死/硬上限兜底/touch 续命/dispose 清理/慢流跑完,闭环已证:touch 置空 3 红)。
- **课程摘要双语化：随界面语言切换** —— 首点节点球的那次“摘要+KC”生成，此前只产中文摘要（英文界面下摘要卡是残留中文）。现在同一次 LLM 调用同时产出中文摘要（`summary`，与旧行为一致）和英文摘要（新列 `content_nodes.summary_en`，`addColumnIfMissing` 幂等迁移），批量版 `generateLessonSummaries` 同链；`getNodeSummary(nodeId, locale)` 按界面语言选版本——历史节点只有中文时单独补一次小调用翻译英文摘要（`generateLessonSummaryEn`，绝不动已有 summary/KC，防重写 KC 弄散掌握度归因），全部缺失回退中文。旧输出无 `summaryEn` 字段完全兼容（undefined 不落库）。内置指南课程的 24 条英文摘要（6 章+18 课）手工撰写进种子（SEED_VERSION 11→12）。verify-lesson-summary-kc 扩 T8-T11（解析保留/向后兼容/提示词双语静态扫描/种子 24 条齐备，闭环已证）。
- **「开始学习」开场提示词跟随界面语言** —— 按钮气泡文案早就走 i18n,但发给 LLM 的完整开场指令模板一直硬编码中文(五段提示词)。英文界面下对话里会混进一条长中文用户消息,把导师后续回合拖回中文(实测 en 会话:hook 英文、揭晓变中文)。模板迁 `chat.action.startLearningPrompt`({title} 插值),zh 与旧硬编码逐字节一致(verify-agent-locale 新增 2 断言锁死,闭环已证)。
- **巩固选择按钮跟随界面语言** —— 4 个 starter prompts(深入这点/举个例子/考考我/我没太懂)的 label/hint/发送消息原先硬编码中文，英文界面下是唯一一处整排中文(截图里显眼)。服务端返回加稳定 `key`(go-deeper/give-example/quiz-me/confused)，渲染层(App)按界面语言查 `starter.{key}.*` 字典覆盖 label/hint/message，消息里的课名取当前课程语言下的节点标题(与界面显示一致);中文路径输出与原字符串逐字一致。verify-starter-prompts 扩 T8/T9(key 唯一性 + 16 键双语言静态扫描防漂移，闭环已证)。

## [0.9.0] — 2026-08-15

### Added
- **按钮消息只展示动作,不展示提示词(`chat_messages.display_text` 新列)** —— 此前点「🚀 开始学习」/巩固选择/命令面板,发给 LLM 的整段提示词会作为用户消息裸奔在聊天窗(用户像在自己 prompt 自己,而不是被 AI 开场接待)。现在按钮触发的消息分两轨:**`content` 存完整提示词**(LLM 上下文照旧只见它)、**`display_text` 存短动作标签**(气泡只显示它,如「开始学习「人工智能简介」」);只有输入框手打的字才原样展示(`display_text=null`)。全链路透传:useChatStream.send 第三参 → `agent:chatThread` IPC → `appendMessage` → 落库 → 重载读回(ChatMessageRow/V2 带 displayText);会话 tab 标题同样用短标签(不再是整段提示词)。接入的按钮:开始学习 / 4 个巩固选择(深入·举个例子·考考我·我没太懂,标签=按钮文字)/ 命令面板 6 命令(标签=命令名)。verify-threads +T9 往返断言(闭环已证:弄坏 schema 列→5 红);ui-test +T8e(点开始学习→气泡=「开始学习「X」」+提示词不出现在 DOM,34 断言)。旧消息无 display_text → 原样展示,零迁移语义变化。
- **课程搜索(左栏搜索药丸 → 全栏搜索面板)** —— 大课程(100+ 课时)此前找课只能滚地图。MapRail 标题卡新增「搜索」入口(与「复习」并排),打开覆盖左栏的搜索面板:**空查询 = 树状导航**(全部章节→课时,编号路牌与地图同视觉,锁定行与地图球同规则 disabled,兼作课程大纲);**关键词 = 双路检索**——标题多词 AND 过滤(章节命中→整章保留,命中片段 brand 色高亮)+ 全文内容匹配(唤醒休眠的 `search:content` IPC,LIKE 兜底,只留本课节点、与标题命中去重,防抖 250ms)。点行跳转 = 自动切到目标世界(实操课切实操页)+ 走 onJumpNode(继承流式锁/考试离开守卫)+ 面板收起 + 地图平滑滚动到对应球(不可见时)。Enter 跳第一个可点结果,Esc/×/切课收起。过滤/锁定/高亮计算抽纯函数 `lib/course-tree-filter.ts`(`verify-course-search.mjs` 9 断言,闭环已证);ui-test 加 T22(开面板→24 行全树→"欢迎"过滤到 1→点行跳转选中环),共 33 断言。
- **种子课程内容全量刷新（SEED_VERSION 9→10）** —— 「LookatStudy 使用指南」多课内容已落后于实际版本，按当前产品设计重写：①考试课整课重写为考试 v2（后台按知识点生成/进度显示 KC 覆盖/可切走+完成通知/就绪页/每题 60s·90s 限时/离开即终止未答计错/结算页 KC 分解/重考重排题序选项序/**考试不回写 BKT**——旧文错误声称"测验结果更新 BKT"）；②AI 导师课从已废弃的"苏格拉底/考试准备/调试/教学四模式"重写为**教学人设 soul（精讲/引导/实战）**+ 开始学习 hook + 四个巩固选择；③BKT 课更新为**知识点级**（课时掌握度=min 各 KC、0.5 解锁/0.9 毕业、考试不更新）；④导入课补**空选启动/手动选课/后台导入可离开/就地删除课程**；⑤Provider 课更新为 19 个预设 + custom- 优先级；⑥SM-2 课补**复习抽屉**（四象限/交错复习/自评三档）与 BKT↔SRS 双向联动；⑦XP 课更新为顶栏今日能量+等级徽章+庆祝动效。结构与节点 id 不变（6 章 18 课 6 考试，guide-les-X-Y 稳定，ui-test 引用不破），15.5KB。verify:core/self-test/ui-test 全绿。
- **章节考试 v2(后台生成 + KC 出题 + 限时考试 + attempt 档案)** —— 考试从"点击即阻塞等 LLM 的问答页"升级为有生命周期的对象(generating→ready⇄answering→result)。**后台生成**:点考试节点自动触发,KC 按 ≤3 个/批分组逐批 LLM 出题,真实进度(完成批数/总批数)经新 `exam:status` 事件推送;用户可切走(生成在 main 后台继续),完成后 toast 通知,切回见就绪页(N 题/M 知识点/预计时长)。失败保留原因 + 重新生成入口。旧版把互斥锁写进 `content_nodes.content` 列的 hack 删除(单窗口进程内 `exam-generation-store` Map + 共享 promise 即互斥)。**按知识点出题**:章节 KC = 同 section 所有 lesson 的 knowledge_points 去重合并(无 KC 老课程用课时标题伪 KC 兜底);题量 = `clamp(ceil(KC数×1.5), 5, 15)` round-robin 分配;题目带 `exercises.kc_title` 标签(新列)。**限时考试**:每题 60s(题干 ≥200 字或含代码 90s),≤10s 变 warning 色,到 0 自动记当前选择进下一题;离开警告模态打开期间计时暂停。**离开即终止**:考试中切换节点/课程/Ctrl+Tab → 居中警告模态(ConfirmCard 风格 + focus trap + Esc),确认 = terminate 提交(未答=错计分,同样计星计 XP)再导航。**attempt 档案**(第 20 张表 `exam_attempts`):开始考试建行,每答一题增量持久化 answers_json(崩溃安全);app 崩溃/强关的悬挂 attempt 在下次 getStatus 自动按"未答=错"判死并标注;切回节点默认落结算页(星数 + 按知识点分解[薄弱 KC 标注] + 逐题回顾 + 历史最好/次数);**重新考试** = 新 attempt + attemptId 种子重排题序和选项序(`shared/exam-logic.ts` 纯函数,提交前显示位映射回原始下标判分,verify-exam T4 闭环已证)。维持"考试独立"原则:结果不回写 BKT/KC 掌握度,KC 分解纯展示。新 IPC:exam:prepare/getStatus/startAttempt/recordAnswer/submitAttempt(旧 exam:start/submit 移除)。verify-exam 重写为 14 断言。
- **学习者记忆系统 Phase 1(agent 终于"认识"用户)** —— 此前 agent 功能上无记忆(`memory` 表+CRUD 是休眠骨架,agent-engine 从不读/写)。定位为**学习者模型(定性层)**,正交补 BKT(定量掌握度)+ friction_log(原始卡点事件)之缺——记的是"怎么学/什么讲法管用/跨节点反复卡点",而非从"提问+讲解"窗口里抽不到的个人画像。写侧:agent 第 11 个 tool `remember`(flag `memory_system` 门控)→ **写时 LLM 合并**(注入式 merge,生产 `defaultLlmMerge` 去重/解冲突/保简洁,测试确定性 stub)→ 按 `(category,nodeId)` 槽位 upsert(global/node/friction_pattern),合并而非覆盖防"越用越乱"。读侧:`getLearnerMemory` 拼块注入 system(空则不注入,新用户零副作用)。**借 Mem0 的 extract+merge 算法,不移植包**(向量/抽取 pass 与 local-first/BYO-key/无 native 三重冲突)。新增 `memory-service.ts` + `verify-memory.mjs`(9 断言,闭环已证)。Phase 1.5 将建 learner-model 投影统一 mastery+friction+memory 三处注入;Phase 3 friction_pattern 自动提炼。
- **学习者记忆系统 Phase 1(agent 终于"认识"用户)** —— 此前 agent 功能上无记忆(`memory` 表+CRUD 是休眠骨架,agent-engine 从不读/写)。定位为**学习者模型(定性层)**,正交补 BKT(定量掌握度)+ friction_log(原始卡点事件)之缺——记的是"怎么学/什么讲法管用/跨节点反复卡点",而非从"提问+讲解"窗口里抽不到的个人画像。写侧:agent 第 11 个 tool `remember`(flag `memory_system` 门控)→ **写时 LLM 合并**(注入式 merge,生产 `defaultLlmMerge` 去重/解冲突/保简洁,测试确定性 stub)→ 按 `(category,nodeId)` 槽位 upsert(global/node/friction_pattern),合并而非覆盖防"越用越乱"。读侧:`getLearnerMemory` 拼块注入 system(空则不注入,新用户零副作用)。**借 Mem0 的 extract+merge 算法,不移植包**(向量/抽取 pass 与 local-first/BYO-key/无 native 三重冲突)。新增 `memory-service.ts` + `verify-memory.mjs`(9 断言,闭环已证)。Phase 1.5 将建 learner-model 投影统一 mastery+friction+memory 三处注入;Phase 3 friction_pattern 自动提炼。
- **学习者模型读投影 Phase 1.5(三处散注收口)** —— 此前 agent 的学习者状态散在三处拼进 system:① 掌握度+教学策略织在 nodeContext 里、② buildFrictionContext 单独拼、③ Phase1 的 memory 又单独拼。新建 `learner-model-service.ts` 的 `buildLearnerSnapshot(db,nodeId,{includeMemory})` **读投影**(CQRS 思路)把三者合成一个"【学习者当前状态】"块;agent-engine 的 nodeContext 瘦身回纯"教什么"(课程结构+节点内容),学习者状态统一走 snapshot。`getTeachingStrategy` 从 agent-engine 移入本服务(它本就是学习者模型逻辑)。**不合并底层 store**——BKT/friction/memory 是不同数据类型(定量标量/原始事件流/综合),揉一起降正交,且 BKT 还喂解锁/地图/dashboard 不能塞进 agent 专属;只在读侧投影。`includeMemory` 显式传入(解耦 flag 机制,可纯测)。新增 `verify-learner-model.mjs`(6 断言,闭环已证)。三连 verify:core(31 套件)/vite/self-test 全绿。
- **记忆课程隔离(方案2)** —— memory 表加 `course_id` 列。`friction_pattern`(领域性卡点)**按课程隔离**——学 React 时记的"混淆参数/变量"不会串到微积分会话;`global`(学习风格/偏好)**仍跨课程**(风格是关于人的,不分课程);`node` 靠 node_id(节点自带课程)。`remember/getLearnerMemory/buildLearnerSnapshot` 透传 `courseId`(agent-engine 从当前节点 `node.courseId` 取,agent 不感知)。趁 flag 没开、无真实数据,零迁移成本。verify-memory 加 T10-T12、verify-learner-model 加 T7(课程隔离断言,闭环已证)。
- **记忆固化 consolidation(Phase 3 重定义为核心)** —— 把 Phase 3 从窄的"friction 自动提炼"重定义为**通用记忆固化**:从原始数据(对话/friction/答题)一次 LLM 提炼+合并进**全三类**(global/node/friction_pattern),不靠 agent 自觉——是 agent `remember`(实时手动)的系统级兜底。核心 `consolidate(db,window,fn)` **触发无关、纯函数**(window 由采集层传入;`defaultLlmConsolidate` 一次 LLM extract+merge,看 raw+existing→JSON,非合法 JSON 保守不写);注入式 fn 可确定性测。覆盖全三类=回应"consolidation 该覆盖所有 memory"。新增 `verify-consolidation.mjs`(8 断言,闭环已证)。三连 verify:core(32 套件)/vite/self-test 全绿。**触发已建**:`gatherConsolidationWindow` 采集窗口 + on-demand `consolidate:run` IPC + **里程碑触发**(节点首次 mastered=拿皇冠,quiz:recordAnswer/proposal:apply 两处 fire-and-forget;**非时间节流**——里程碑稀有,避免无脑烧 token,且"刚完成成就"是最自然的固化时机)。**watermark 增量**:gather 传 `since`(每课程水位 `consolidate_watermark:<courseId>`),只采上次固化之后的新数据,彻底消除重复处理。**crown-once 正确性**:两处触发点都做过渡检测(`!wasMastered`)——一个节点只拿一次皇冠=只触发一次固化(此前 proposal:apply 的 mark_mastered hook 漏了过渡检测,会对已 mastered 节点重复触发,已修)。verify-consolidation 11 断言(闭环证)。live-test 真模型验证过(产出质量好,无 bug)。
- **UI/UX 全量打磨(a11y + light mode + token 一致性)** —— (1) 全局 `:focus-visible` 焦点环(WCAG 2.4.7;101 个按钮原先仅 1 个有 focus-visible→全应用键盘焦点可见);(2) `btn-icon-3d` 圆形 3D 按钮词汇(发送/停止钮复刻 3D 手感但 rounded-full,消除裸 bg-brand 圆形钮);(3) `map-rail-scope` 左栏锁深色(游戏化场景不参与 light 切换);(4) 中右栏 90 处 neutral 双套写→ink/surface token(浅色模式真正可用);(5) 6 个 artifacts amber→warning;(6) NotebookPanel nested card 消除 + 标题字号语义化(text-xl/lg→text-title);(7) PRODUCT/AGENTS 承认双主题(原先误标 dark-only)。
- **底部按钮重构:语境化 4 巩固选择 + 撤 ? 卡点表单(接住 hook 之后的动量)** —— 原 starter chips
  进节点就给(语境前 = 决策税)、含义模糊、hint 只靠 hover;? 卡点是无标签图标 + 糊涂/卡住/受挫三选
  下拉(在认知负荷最高处做元数据归类,反学习习惯)。重构:starter 改成固定的 4 个"一瞥→懂"巩固选择
  (深入这点=精加工 / 举个例子=具体化 / 考考我=检索 / 我没太懂=困惑处置,各有学习科学依据),
  **仅在对话开始后出现**(语境前零决策税);hint 默认可见(2×2 grid,不靠 hover);原 ? 折进
  「我没太懂」(点它 → 发消息让 AI 追问"哪部分?" + 暗记一条 friction)。不再按 mastery 分档。
  shared `StarterPrompt` 加 `frictionCategory` 字段;verify-starter-prompts 重写(7 断言);闭环证明已做。
- **"开始学习"的猜测升级为二选一按钮卡(hook 起手式 v2)** —— v1 的猜测是纯文字(要打字),
  v2 改成一点即猜的按钮(比打字更低门槛,更像 Duolingo)。新增第 6 个展示型 tool `pose_guess`
  (schema:prompt + 恰好 2 选项;不计分、不碰掌握度),AI 先写一两句散文钩子再调它 → 渲染成
  `GuessArtifact` 按钮卡。学习者点选项 →"我猜:X"发进对话 → AI 下一回合揭晓。复用既有
  `onPickAction` 透传,无新铺线。artifact-harness 加 guess 类型(schema `.length(2)` + sanitize
  补占位);verify-artifact-harness T18-20;live-test-hook-opener 升级为 tool-calling 断言
  (真 GLM 验证模型主动调 pose_guess + 合规参数 + 无计分语言)。
- **"开始学习"重塑为 hook 起手式(动机层)** —— 用户点进节点时往往"提不起劲"(streak 断了/冷启动)。
  此前"开始学习"发的是"讲核心概念 + 出一道小问题"——在意志力最低的瞬间堆两次摩擦(吸收讲座 +
  被评估),是作业形状,不是吸引形状。现改成:**反直觉钩子 + 二选一猜测 + 不计分**。把"考"(有失败
  风险)改成"猜"(玩),用好奇心缺口做内驱(补上 streak 断了之后缺失的拉力);顺序从"先给答案再考"
  反过来成"先吊胃口、让他想要、再揭晓"。`handleStartLearning` 的 canned prompt 重写,明令起手不用
  `generate_quiz` 工具、不计分。**live-test-hook-opener** 拿真 GLM(glm-5.2)验证形状(有钩子 +
  二选一 + 不计分 + 不抢答),非"粘段 prompt 然后嘴硬"。
- **答完题下一步动作(常开,消灭死胡同)**:quiz 完成卡不再"到此为止"——按答对率 + 掌握度给出
  ≥2 个明确去向(讲讲我答错的 / 再来一组 / 深入原理 / 确认我掌握了 / 下一个知识点)。纯函数
  `getPostQuizActions` 驱动,永远 ≥2 个动作;首动作用 `btn-3d-brand` 引导。verify-post-quiz-actions
  覆盖。
- **复习可见性 + 交错练习 + 仪表盘薄弱点(learning-experience 收尾)**:
  - **待复习顶出(P2.3)**:session 开始若有到期复习,弹一次 nudge(每进程最多一次,不刷屏);
    持久 surface 复用 MapRail 的 map-review-badge(待复习数 + 入口)。
  - **交错复习(P2.4)**:复习抽屉加「🔀 混合练习」入口——随机抽一个待复习节点(随机化检索顺序
    = desirable difficulty,区别于默认顺序)。
  - **仪表盘薄弱点(P3.4)+ 消费此前丢弃的数据(P4.5)**:getDashboard 新增 `frictionByNode`
    (按节点聚合人类卡点次数,排除 agent_error,上限 5);复习抽屉加「章节掌握度热力图 + 薄弱点」
    面板——此前 dashboard.sections 被算了就丢,现在真正面世。verify-dashboard T8(frictionByNode);
    ui-test T4b(待复习徽章)+ T4c(抽屉 shuffle + dashboard-mini 面板)。
- **毕业时刻 + ParticleFx 庆祝(learning-experience Phase 4b)**:mastery 跨过 0.9 → mastered 此前**静默**
  发生(数据库里改一行,用户无感)——最该有的"我做到了"峰值缺失。现在:quiz:recordAnswer 返回
  `mastered` 过渡标志(检测本次从非mastered→mastered);答对/毕业经 `celebrate` 事件总线驱动 ParticleFx
  (CSS 粒子爆发,有品味、非随机盲盒,受 prefers-reduced-motion 约束)+ 顶栏 toast `👑 你掌握了这一课`。
  AI 主动 mark_mastered 被应用也触发庆祝。新增 `lib/celebrate.ts`(EventTarget 总线,零依赖);
  ParticleFx 从 no-op 桩落地为真实 CSS 实现(playSfx 音效仍按 PRODUCT.md 留作专门设计 pass)。
  verify-proposals T10(毕业过渡:2 次答对→mastered+crown5+mastery≥0.9);ui-test T4a 加 ParticleFx 挂载断言。
- **能力感反馈:累计 XP + 等级 + freeze 可见(learning-experience Phase 4)**:此前 XP 午夜清零、无等级
  /累计——Duolingo 式最高的"升级"峰值完全缺失;freeze 默认 2 但从不渲染(安全网不可见)。现在:
  addXp 同写持久 `total_xp`(永不重置,跨天保留),由二次曲线派生等级(50·L²:L1=50,L2=200,L5=1250,
  早期快后期缓);header 加 `Lv.{n}` 徽章;StreakBadge 加 🛡️ 剩余冻结数(可见的试错安全网=autonomy)。
  等级是持久成长线(非消耗型货币),全程在 PRODUCT.md 反暗黑红线内。ParticleFx 按 PRODUCT.md 预留为桩
  (留作专门设计 pass)。抽出 `levelFromTotalXp` 纯函数;verify-xp.mjs 扩展 T13-T15(等级曲线 + 累计持久
  + 跨天保留);ui-test T4a(level+freeze 徽章)。
- **激活 friction_log:让 AI 看见你的卡点(learning-experience Phase 3)**:此前 friction_log 表
  设计完好却近乎空转——唯一写入方是 prompt-builder 的 agent_error,还把 nodeId 列复用存 skill 名;
  人类卡点(confused/blocked/frustrated)从不被记录。现在:ChatComposer 加 🤔 "我卡住了" 入口
  (选感受 + 可选一句)→ 写 friction_log;agent 下轮 system prompt 注入该节点近期人类卡点(排除系统
  agent_error,上限 5 条),AI 据此调整讲法。这是 SDT relatedness 在 solo 学习 app 里的最可行代理——
  一个"注意到你卡住并记得它"的 tutor,同时给自适应难度供数据。抽出 `pure/friction-context.ts`
  (insertFrictionDb + buildFrictionContext,db 注入);修 prompt-builder 不再滥用 nodeId;
  新增 `verify-friction.mjs`(break→fail 闭环验证)。
- **冷启动沉浸(learning-experience Phase 1)**:点"开始学习"现在直接进入学习——先讲核心概念、
  再出一个检索题,而非"商量怎么学"(意志力最高的瞬间应进入学习本身)。修复无 AI key 时点🚀
  → 建空会话 → 报错 toast 的冷启动死胡同:无 key 时空状态改显"内容已在右侧,先读一读 +
  去配置"卡(种子首课内容本就静态、离线可读),配 key 解锁的是 AI 家教而非"学习"本身。
  新增空会话问候(👋 降低启动能垒,纯前端无 DB 写)。新增 ui-test 闭环断言:T8d(问候+🚀
  渲染)+ T20(删 provider→重载→keyless-card 显示且🚀 隐藏,已验证能抓回归)。地图首可用节点常显标题
  ("从这里开始"指引,P1.5 + ui-test map-next-label 断言)。
- **游戏感动效基础设施(Phase 0,见动效重构计划)**:为"丝滑 + 游戏感 + 沉浸式玩中学习"奠基。
  新增 `motion` 库(PRODUCT.md sanction 的唯一新增依赖)+ 中央庆祝总线(`lib/celebration.ts`
  的 `celebrate(kind)` event bus + `CelebrationLayer` 根级 canvas 粒子层,任何组件一行
  `celebrate("correct")` 触发,渲染解耦)+ `usePrefersReducedMotion`(a11y 双轨:默认粒子爆发,
  系统选"减少动效"时降级为静态图标淡入——WCAG 底线,非审美)+ `motion-presets`(spring/stagger
  复用)+ main→renderer `state:changed` 推送通道(`state-emitter` 模块,xp/streak/mastery 变化 emit)。
  **修原 bug**:能量条/连击以前只在启动拉一次,答题后 main 写 DB 但 renderer 不知道 → 从不动;
  现在订阅 state:changed 精准重拉。**性能**:skyCanvas `getOrbs` 每帧 `querySelectorAll`+布局
  重排(随课程规模恶化)→ 缓存节点引用 + MutationObserver 失效。**a11y 修复**:skyCanvas
  reduced-motion bug(`frame()` 无条件 self-reschedule + `attachOrbWeather` 无视 reduced →
  实际没降级)。新增 `scripts/verify-motion-infra.mjs`(26 项静态回归断言,覆盖 Phase 0+1)。
- **游戏感动效 Phase 1(高光时刻接入庆祝总线)**:7 个反馈点接入 `celebrate()` 总线 ——
  答对/答错(QuizArtifact 练习 + ReviewPanel SRS 自评)、考试通过(ExamView 得星)、能量充满
  (App 订阅 XP 首次跨 100,用 prevXpRef 防重复触发)、连击递增(App 订阅 streak)、掌握度达成
  (App 订阅 mastery 加冕)。所有高光时刻统一由 CelebrationLayer 渲染粒子爆发(reduced-motion
  自动降级静态图标),触发与渲染解耦 —— 新增反馈点 = 一行 celebrate()。
- **游戏感动效 Phase 2(节点解锁高光,完成 7 触点闭环)**:MapRail 检测节点从 locked→available
  的解锁瞬间,触发 `celebrate("unlock")`。至此 7 个高光时刻全部接入庆祝总线:
  correct/wrong/unlock/mastery/streak/energy-full/exam-pass。环境沉浸(错峰入场/微交互/皇冠
  加冕视觉)作为后续迭代。
- **PDF 文本提取改用 pdf-inspector(layout-aware)**:本地 PDF 导入的文本提取从 `pdf-parse`
  改为优先 `@firecrawl/pdf-inspector`(预编译 napi-rs, layout-aware markdown — 标题层级 +
  多栏阅读顺序), 失败/平台不支持(Intel Mac/Windows ARM 无预编译)时自动回退 `pdf-parse`。
  PDF 图片提取不变(仍走 `lib/pdf-renderer.ts`)。**已知局限**: 不解码数学公式(文本层赛道
  本质局限, STEM 教材留给未来 vision 渲染路径)。新增 `scripts/verify-pdf-text.mjs`;
  `LOOKATSTUDY_NO_PDF_INSPECTOR=1` 可强制走 pdf-parse(测试/调试)。
- **PPTX(PowerPoint)本地导入支持**:新增 `.pptx` 格式。`lib/pptx-parser.ts` 用
  officeparser(纯 JS, 无原生依赖)走 AST, 每张 slide 转一个 `##`(讲者备注用非标题
  写法随 slide 走)→ 现有导入管线自动把每张 slide 变成一节课, 零新分块代码。内嵌图片
  提取进 asset 管线(复用 pdf_page source, 避开 schema CHECK 迁移)。**已知局限**:
  SmartArt/图表等复杂视觉只取文本(留给未来 vision 路径);仅 `.pptx`(老 `.ppt` 二进制
  不支持);仅本地导入(GitHub PPTX 后续)。新增 `scripts/verify-pptx-parser.mjs`(devDep
  pptxgenjs 测试内造 deck)。
- **顶栏"今日能量"**:替换原"每日 XP / 目标"显示。能量值 = 今日所得 XP(`todayXp`),
  闪电图标(Zap)+ 进度条(软参考 100 满条,无配置目标)+ 数字。≥100 时 Zap 填充为实心
  表示"充满"。颜色用 brand 绿(PRODUCT.md:绿=进度/能量;gold 仍专属 mastery/crown)。
- **UI 全量 i18n + 设计系统收敛(6 组件文件)**:此前的 i18n 只完成了 chrome 外壳,
  切到 English 后中栏对话 / 右栏笔记本 / 考试页 / 会话标签仍是中文。本轮把
  ChatStream / NotebookPanel / MapRail / ExamView / ThreadSwitcher+ChatComposer /
  ErrorBoundary+artifacts 全部硬编码中文抽到 i18n(新增 ~110 个 key,zh-CN/en 双语),
  EN 用户现在拿到完整英文界面。同时清理 chrome emoji(违设计系统"emoji 仅限 skill-tree
  节点 + 空状态卡"):🚀→Rocket、📋→ClipboardList、✓→Check/Copy、⚠️→AlertTriangle、
  💬→MessageCircle、📷→ImageIcon、💡→Lightbulb、产物头 📊🗺️🔍🧩→Table2/Share2/Code2/Puzzle、
  quiz ✅/❌→颜色徽章(去掉 emoji)。NotebookPanel 的 ZoneSection/ARTIFACT_ICON 的 `icon`
  prop 从 string 升级为 ReactNode 以容纳 lucide 组件。ErrorBoundary 作为 class 组件,
  抽出 `DefaultFallback` 函数组件来用 useLang。
- **响应式 i18n(中英文全量提取)**:`lib/i18n.ts` 重写为 `useSyncExternalStore` 响应式
  store,新增 `useLang()` hook(身份稳定,可安全入 useCallback 依赖)。切换语言即时重渲染,
  **移除 `SettingsView` 的 `window.location.reload()` hack**。字典从 ~40 key 扩展到 ~120 key
  × 2 语言,覆盖 MapRail/CommandPalette/ReviewPanel/SettingsView/NotebookPanel/ChatComposer/
  Toast/Header 全部 chrome 文案。ui-test 新增断言验证:切到 en 后 `map-tab` 文本变 "Course Map"。
- **设置页全量 i18n + 设计系统收敛(SettingsView)**:此前切到 English 后,设置页大半仍为
  中文(自定义表单/主题/多模态/语言偏好/删除确认)。补齐 35 个 i18n key(zh-CN/en),
  全部用户可见字符串走 `useLang()`。同时:chrome 内 emoji 全数换为 lucide 图标
  (`🔧`→`Wrench`、`＋`→`Plus`、`🔄`→`RotateCw`、`🌐`→`Globe`、`✅/❌`→`CheckCircle2/XCircle`,
  旋转图标在加载时 `animate-spin`),表单控件统一 `fieldCls`(token 化 `bg-surface-1` +
  `border-[var(--border)]` + `placeholder:text-ink-faint`),两个开关补 `role="switch"`+
  `aria-checked`+`aria-label`,所有 pill 按钮(provider/主题/语言/语言偏好)共用同一组
  active/inactive class。
- **a11y 焦点管理**:新增 `useFocusTrap` hook(Tab 困住 + 关闭还原焦点),应用于设置抽屉、
  复习抽屉、命令面板、ConfirmCard。抽屉补 `role="dialog" aria-modal="true"`;notebook 标签
  补 `role="tablist"/"role="tab" aria-selected`;康奈尔三区折叠补 `aria-expanded`;Toast 容器
  补 `role="region" aria-live="polite"`;ErrorBanner 补 `role="alert"`。
- **错误可见性**:`setErrorFromThrow` 从纯 `console.error` 改为同时上屏 ErrorBanner
  (`role="alert" data-testid="error-banner"`),异步失败(拉课程树/proposal 应用/技能切换)
  不再对用户静默。

- **种子课程改为使用指南**:内置种子课程从 microsoft/AI-For-Beginners 换成
  **LookatStudy 使用指南**(6 章 / 18 课 / 6 章节测验)。课程内容直接内联在
  `build-guide-seed.mjs`，覆盖全部功能：导入课程、技能地图、AI 导师、BKT 掌握度、
  Propose→Apply、康奈尔笔记本、画线溯源、生成式 UI、间隔重复、连续打卡、XP/皇冠、
  自定义 Provider、多语言翻译、导出报告。首次启动即学即用。重新启用 `ensureSeedCourse`，
  SEED_VERSION bump 到 9。seed-course.json 从 985KB 缩小到 14KB。
- **代码文件导入支持(.py/.js/.go 等 30+ 语言)**:代码文件现在和 .md/.ipynb
  一样被管线识别和导入。新增 `code-parser.ts`：提取模块级 docstring/注释块
  作为正文讲解 + 代码体用围栏包裹。解锁 karpathy/nanoGPT、算法题解、
  learn-X-by-building 等代码驱动学习仓库。6 处接线点（EXT_KIND/kind 联合类型/
  readFileWithKind/extractInternalLinks/pathsToDiscoveredFiles/fetch 函数），
  和加 ipynb/rst 格式完全相同的模式。
- **翻译布局多策略检测**:新增 `translation-layout.ts` 自动从文件树检测翻译约定。
  支持 microsoft(translations/{lang}/)、parallel({lang}/ 或 docs/{lang}/)、
  suffix({file}.{lang}.md) 三种约定。替代之前硬编码的 `translations/{lang}/` 路径。
  解锁 vuejs/docs、docusaurus i18n、hexo/jekyll 翻译约定仓库。
- **日韩俄语言检测**:`detectSourceLangByRule` 新增ひらがな/カタカナ→ja、
  Hangul→ko、西里尔字母→ru 检测。解决日文被误判为中文的问题。

### Changed
- **考试生成进度改按知识点覆盖显示** —— 生成页的进度数字从技术味的"X / Y 批"（LLM 出题批数，每批 ≤3 个知识点）改为用户可懂的"已覆盖 X / Y 个知识点"：total = 本章知识点总数，每完成一批累加该批覆盖的知识点数（`ExamStatus.done/total` 语义同步为 KC 计数）。副标题文案同步调整。
- **导入面板顶部留白收敛** —— 导入面板内容顶部 padding 从 `pt-48`(192px) 收到 `pt-20`(80px)：那个大留白是给地图面板的悬浮标题卡（课程名+进度条+世界切换）预留的，导入面板头上只有悬浮 tab 栏（约 56px），课程列表被无谓压低约 112px。地图面板不动。
- **课程选择空态化 + 删除课程就地确认** —— (1) 启动不再自动选中第一门课程：每次开启软件落在"未选课"初始状态（左栏导入面板提供选课/导入入口 + 中栏选课引导空态），由用户手动选择要学习的课程或导入新课程；(2) 已选课程也可删除：地图头课程标题旁新增删除按钮（不用切到课程管理面板），导入面板课程行的删除按钮同样开放给当前课，两处均就地弹 ConfirmCard 危险确认，不发生界面跳转；(3) 删除当前课后自动清空全部课程维度状态（选中课/节点/树/进度图/翻译语言），回到未选课初始态并切回导入面板。ui-test 新增 T0（启动空选）/T0b（手动选课）/T21（地图头删除→ConfirmCard→回空态）三断言（32/32），闭环已证（break→恰 T0+T21 红→restore→绿）。
- **教学模式正名为「教学人设 soul」(精讲/引导/实战 三选一)** —— 原 `skills` 系统混了两个不同
  概念:(1) 教学人设(persona,贯穿对话的行为姿态,本应是 system-prompt overlay);(2) 未来才该有的
  真 skill(过程性多步 playbook)。把 (1) 正名为 **soul**,与未来真 skill 彻底分开。同时把原来
  混了三条正交轴(教学姿态/考试压力/内容范围)的 4 个模式重做成 3 个教育学依据分明的 soul:
  **精讲**(worked-example + 费曼,新手/低能耗友好)、**引导**(productive struggle,有基础时用)、
  **实战**(围绕真实世界非结构化问题的 PBL,覆盖理论科目)。砍掉的 exam-prep/review 归位到
  quiz 工具 + SRS 排程(它们是内容范围/压力档,不是教学姿态)。表 `skills`→`souls`、列
  `active_skill`→`active_soul`、IPC `skill:*`→`soul:*`、删 `flag_skill_system`(soul 注入常开,
  `active_soul=null` 即等价关闭)。老库幂等迁移(留用户自建 soul、弃旧 builtin)。新增
  `verify-souls.mjs`(含迁移专项)+ 改附带测试;闭环证明已做(break→fail→restore→pass)。
- **BKT↔SRS 闭环(learning-experience Phase 2)**:修复掌握度与间隔复习解耦的问题——此前
  唯一耦合点是"毕业时 recordReview(5)",答错既不回写掌握度也不重排复习。现在一次答题观测
  **同时**更新 BKT 与 SRS:答对推迟复习、答错重置到 1 天近期重练(可验证:连续答对 interval
  1→6d,答错卡 1d)。三处接线:`proposal:apply`(覆盖 exercise/AI-record 的 pending 提议 apply 路径,
  update_mastery→recordReview)、`quiz:recordAnswer`(经 service 直接 apply,补 SRS 写)、`srs:record`
  (自评复习 quality≤2/≥4 反向回写 BKT,走 service apply 不双写)。抽出 `pure/srs-db.ts`(
  recordReviewDb,db 注入,不触 electron)让 verify 脚本可直测。新增 `verify-srs-bkt-loop.mjs`
  (已 break→fail/fix→pass 闭环验证)。
- **图标统一为 lucide**:CommandPalette 命令图标(💡📝🗺️📊🦉🎯→Lightbulb/FileText/Map/
  BarChart3/GraduationCap/Target)、复习四象限(🔴🟡🟢⚪→lucide Circle + 语义色)、
  MapRail 世界切换(📚/🔧→BookOpen/Wrench)、复习抽屉标题(📖→BookOpen)按 PRODUCT.md
  规约从 emoji 改为 lucide 线性图标(skill-tree 节点状态与空状态 emoji 保留——明文允许)。
- **设计 token 收敛**:`surface-card` 从裸 `bg-white dark:bg-neutral-900` 改用 surface ramp
  token;滚动条 thumb 从裸 `rgb()` 改用 `--border`/`--surface-3`;移除孤立 `.mode-tab`/
  `.mode-tab-active`(0 引用);`shadow-elevated-card`(未定义)→`shadow-elevated`;多处
  `text-neutral-500 dark:text-neutral-500`(对比度不足)→`text-ink-muted`。
- **App.tsx Header**:消除 4 处重复 `dark:text-neutral-600 dark:text-neutral-400`(后者总是赢)
  冲突,统一为 `text-neutral-500 dark:text-neutral-400`。
- **detectRepoPattern 放宽**:课程链接阈值 ≥3→≥1（文件树补全更多文件）。
  新增 `docs-rich` 模式（README 无链接但文件树可能有内容→不急着拒绝）。
  新增 awesome-list 检测（外链占比>60%→unsupported+友好消息）。
  `detectWellOrganized` 接受 week/unit/part/topic/lecture/session/day/step
  前缀目录（不只数字编号）。
- **README 多入口 + 分支检测**:fetchRepoInventory 按优先级尝试
  README.md/readme.md/README.rst/index.md/home.md/SUMMARY.md。
  分支候选扩展到 main/master/develop/gh-pages。
- **细节扩展**:IMAGE_EXTS(3处)加 .avif/.ico/.tiff/.heic。
  EXCLUDED_DIRS 加 .venv/vendor/target/.next/.gradle 等 12 个构建/IDE 目录。
  MAX_FILES 200→500。detectLang 加 .ja/.ko/.de/.fr 等语言后缀识别。
  GENERIC_DIRS 加 week/unit/part/topic/lecture/session/day/step。

- **本地导入统一到 GitHub 5 步管线**:本地文件夹导入不再走旧的
  buildCourseFromFiles → autoStructureCourse 路径,而是和 GitHub 导入
  完全对齐:Step1 buildLocalInventory → Step2 LLM 判文件角色 →
  Step3 提取大纲 → Step4 LLM 设计课程结构 → Step5 executeImport。
  UX 也和 GitHub 一样一气呵成(选文件夹 → 连续走到导入完成)。
  新增 `ContentSource` 抽象层(GithubContentSource + LocalContentSource),
  `buildLocalInventory`(扫描 + README 检测 + 目录树 + 翻译检测 + 独立图片)。
- **语言偏好持久化(替代导入时弹窗)**:用户在 Settings 选偏好语言
  (英语/简中/繁中),首次启动按系统语言检测默认值。导入时自动按
  pref_lang + 仓库原文语言(sourceLang)决定拉哪个翻译,不再弹翻译选择。
  严格 fallback:仓库无对应翻译时用原文。新增 `lang-pref.ts` 服务。
- **仓库原文语言(sourceLang)模型**:LLM 在 Step 2 判 README 语言,
  courses 表加 `source_lang` 字段。解决了"原文不一定是英语"的盲区
  (中文仓库 + en 偏好 → 拉英语翻译;中文仓库 + zh-CN 偏好 → 直接用原文)。
- **长文件自适应拆分**:导入时按字数驱动决定 H2/H3 拆分粒度
  (< 3k 不拆 / > 8k 按 H3 拆 / < 1k 合并 / > 15k 接受)。
  fetchFileOutlines 现在拉完整文件并算每段字符数,供 LLM 做拆分决策。
- **导入进度滚动窗口**:进度提示从单行改成安装式滚动列表,完成的步骤打 ✓,
  当前步骤显示 spinner + 实时计时(已 Xs)。消息真实描述每步工作 + 完成摘要
  (如"文件分类: 45 原文 · 12 实操 · 原文语言 en")。含 X/Y 进度的消息更新当前
  步骤而非新建步骤。
- **独立图片 LLM 关联(attachImages)**:不被任何 markdown 引用的"孤儿"图片
  文件,LLM 在 Step 4 课程结构设计时关联到最相关的 lesson,内联进正文末尾。
  无 LLM 时按路径前缀匹配降级(同目录图挂到同目录 lesson)。

### Changed
- **设置页重排为分组设置(iOS / Linear 式)**:删掉重复的"设置"标题(只留抽屉头一个);
  6 个平铺卡片合并成 3 个语义组(AI 模型 / AI 看图 / 外观与语言),每组一张 surface-card,
  卡内用发丝线(`border-t border-faint`)分行(左标签右控件);自定义 provider 表单从嵌套卡
  改为卡内扁平展开;抽屉加宽 `max-w-md → max-w-lg`;新增粘性页脚(保存按钮 + 即时/显式语义 hint)。
- **移除"每日目标"设置项**:不再可配置;顶栏改由"今日能量"展示今日所得(见上)。
  XP service 后端逻辑不变(仍读 daily_goal_xp 兜底默认,只是 UI 不再写/显示)。
- **图片下载改为永久开启**:`flag_image_download` 默认 true 且设置页移除其开关 ——
  导入时下载 md/notebook 引用图片是默认合理行为,无需用户干预。AI 看图开关保留
  (不是所有模型都支持 vision)。
- **翻译图片放弃拉取,改位置映射**:学习仓库的翻译图片是机翻效果差,
  放弃下载。翻译正文里的图片引用按出现位置替换成原文对应位置的图片
  (已 base64 内联)。结果:翻译正文 = 翻译文字 + 原文图片,切换语言时
  图片不变。多余的翻译图(翻译图数 > 原文图数)删掉。
  彻底绕过"翻译图片路径规律不存在"问题(按位置映射,不解析路径)。
- **导入不再弹翻译选择**:analyzeRepo 内部读 pref_lang + sourceLang
  自动决定 selectedLang,UI 直接显示"将导入X翻译"然后一键导入。
  删除 MapRail 的语言选择卡片。
- **lesson 三分类**:study(讲解)/ practice(实操)/ 附属(quiz链接/
  总结/挑战/参考文献不独立成节点,内容保留进相邻 study lesson)。
  课程设计 prompt 更新为字数驱动的自适应拆分指引。
- **种子课程改为使用指南**:种子课程从 AI-For-Beginners 换成项目自身的使用指南
  (6 章 18 课)，内容内联在 build-guide-seed.mjs 中，不再依赖外部仓库。
- **本地导入 prompt fallback**:无 README 文件时,LLM 文件角色分类和
  课程结构设计 prompt 自动切换为"根据文件名 + 目录结构 + 文件类型判断",
  不硬依赖 README。无 LLM key 时纯规则降级(按目录分 section + 路径前缀图片关联)。

### Fixed
- **README 与实现对齐(文档过时声明全面修正)** —— 逐项对照代码核实后同步:种子课程(AI-For-Beginners→LookatStudy 使用指南 6 章 18 课 6 考试 + 空选启动手动选课)、教学人设(soul 精讲/引导/实战 替换已废弃的"四学习模式")、provider 预设 10→19、文档格式 9→10(补 `.pptx`)、图片下载改为永久开启(非 multimodal flag)、测试计数(verify:core 32→62 套件、ui-test 18→32 断言)、设置入口(tab→顶栏齿轮抽屉)与导入入口(左栏 tab)、复习抽屉替代独立 Dashboard、移除每日目标设置、仓库结构树(`skills/`→`souls/`、`skill-frontmatter.ts`→`frontmatter.ts`、`docs/`→`dev-docs/` gitignored)、GitHub 导入描述(README 候选清单/分支/Tree API+README 链接兜底/后台 job)。AGENTS.md 同步 llm-presets 行 10→19。
- **导入面板删除按钮冒泡误选课（"删除时跳界面"的根因）** —— 课程列表行原是嵌套 button（外层=选课、内层=删除），点内层"删除"会冒泡触发外层选课 onClick：等于删哪门就顺手选中哪门、并经 `setPanel("map")` 跳到地图界面；确认删除后旧逻辑还会自动选中列表第一门课，选中态彻底错乱（删的是唯一课时选中 id 悬挂到已删课程）。重构为行容器 div + 选择/删除兄弟按钮（合法 HTML，删除钮 `stopPropagation` 兜底 + 键盘 focus 可见），删除确认浮层统一收到 MapRail 层（课程行/地图头删除按钮共用），删除反馈从面板内 success 行改为全局 Toast。
- **ui-test 交错复习断言预存红(main 上已红)** —— 复习抽屉重构后"交错复习"按钮只在 `startedLessons>0` 时渲染,而 ui-test 全新 temp DB 在断言时点(首课点击前)无任何 in_progress 课时 → `review-interleave` 不渲染 → P2.4 断言失败。修法:ui-test seed 块补一条首课 `progress` 行(status=in_progress,幂等 onConflictDoUpdate,不动 mastery 不影响解锁/enabledCount 断言)。ui-test 回到 30/30 全绿。
- **提议卡/产物卡切走即消失(parts 持久化)** —— `chat_messages.parts_json` 列一直在,但 main 从不写入(只存纯文本 `content`),重载时 `useChatStream` 把每条还原成纯文本(注释"parts_json 暂不复原")。后果:AI 提议已掌握的卡、quiz 产物、概念图、流程图——一切非文本 part 切节点再回来全消失。根因修法:`accumulatePart`+`ChatMessagePart`+`ChatMessageV2` 从渲染层搬到 **`shared/part-accumulator.ts`**(main/renderer 单一真源);`runAgentTurn` 本地累积 parts 返回,`handleAgentChatThread` 落库 `JSON.stringify(parts)` 作 partsJson;渲染层重载时 `deserializeParts` 复原(解析失败回退纯文本兜底)。附带修两个次生 bug:① 同会话点完采纳/拒绝按钮仍显示(渲染层从不读 `output.status`);② 跨会话重载已 apply 的卡重现按钮、点击触发 `applyProposal` 的 "not pending" 报错——新增 `getThreadMessagesForDisplay`(扫 parts_json 的 proposalId,批量查 proposals 表真值 status patch 回 output.status,IPC `thread:getMessages` 改调它;agent-engine 仍用原 `getThreadMessages` 不受影响)。
- **提议卡可读性重设计(三态)** —— 旧卡:小号 muted "AI 提议" + 灰字正文 + "应用/拒绝" 抽象按钮,mark_mastered 与 record_answer 长得一样、正文落到泛化 fallback。重设计(mark_mastered 是实际唯一的待决卡):待决态=brand 图标徽章(GraduationCap)+ "AI 建议你已掌握这节课" 标题 + rationale 正文(AI 掌握理由)+ 后果提示("采纳后本课解锁皇冠、进入复习排期")+ "确认掌握/再练练" 直白按钮;mark_mastered 工具输出加 `message: rationale` 让卡自包含。已采纳=金色 CheckCircle 徽章(gold=mastery);已忽略=muted CircleSlash。遵守 impeccable(lucide 非 emoji、surface 深度、btn-3d 词汇、6 级字号)。新增 6 个 i18n key(zh+en)。新增 `verify-stream-parts.mjs` T9(直接 import 真·shared accumulatePart,守一致性+纯函数+JSON 往返持久化契约,闭环已证)。
- **ui-test SRS 种子幂等 + 清死代码**(feat/adaptive-tutor 顺带修的预存债):
  - `--ui-test` 播的到期 SRS 项此前用裸 `insert`,持久 DB 下重复运行触发
    `UNIQUE constraint failed: srs_items.id` → 种子静默失败 → "待复习"徽章断言红。
    改为 `onConflictDoUpdate`(幂等),2 个预存 ui-test 失败(due-review / interleaved)转绿。
  - 删 App.tsx 里写而不读的死状态 `dueCount`(`dueInCourseCount` 才是活变量)→ renderer tsc 0 错误。
- **清理预存类型债 + 2 个误标 knownFail**:
  - `tsc --noEmit`(renderer)与 `tsc -p tsconfig.electron.json`(main)现在**零错误**(此前长期红的:
    App.tsx 未用 `theme`、MapRail 未用 `PRESET_KEYS`/`index`/死代码 `MapNavBtn`+`statusClass`+`statusIcon`
    + `pathLength` 样式类型、skyCanvas 的 `ctx` 可能 null(hoist 函数捕获 const 不收窄)+ 未用 `now` 参、
    pptx-parser 的 `OfficeMimeType` 比较无重叠)。
  - ui-test 的 T15(三区折叠)/T19(aria-expanded)长期标 knownFail,根因被记成"canvas 异步时序",
    实为**种子课程无 canvas_item → notes tab 命中 total===0 空态、三区不渲染**。补播一条 canvas_item
    后两测试真通过,移除 knownFail。ui-test 现 **knownFail=0 / realFails=0**。
- **live-test 烟雾检查误判**:`verify-live-test-smoke.mjs` 的 API-key guard 模式只认
  `process.exit(0)`,但 `live-test-smart-import.mjs` 用的是合法的 `process.exit(1)`(缺 key 报错退出
  也是有效 guard),导致 verify:core 长期 33/34。改为认 `exit(0|1)`,verify:core 现在全绿。
- **导入进度"两屏断裂"修复**:此前 URL 导入分两阶段 —— `analyzeRepo`(分析)进度爬完后,
  `doImport` 开头 `setProgressSteps([])` **把进度清空重开**,用户看到"分析进度→瞬间清零→
  导入进度从0重爬"的两个断开屏。删掉该 reset,让 analyze→import 进度连续累加。同时把进度
  从表单下方 `max-h-52` 小框改为 `busy` 时**整块进度屏替代表单**(`max-h-[40vh]` + 自动滚到底
  + 步骤标题/目标 URL),从点导入到完成一个屏显示全部进度。
  `text-neutral-500 dark:text-neutral-600 dark:text-neutral-400`,后者覆盖前者,
  意图错乱)的系统性问题,本轮扫净所有出现点 —— ChatStream(9 处)、NotebookPanel
  (15+ 处,含 `dark:text-neutral-400 dark:text-neutral-600` 反序变体)、ExamView
  (7 处)、artifacts(7 处)。全部迁移到 `text-ink-muted` token,深浅模式自动适配。
  "浅色模式验证"测试套件全绿。
- **dev:electron 启动崩溃 + 重启打不开**(两个独立根因):
  (1) **vite 6.4.3 deps optimizer 崩溃**:本机 `C:\Users\kaiji` 是 junction → 真实路径
  `d:\users\kaiji`,`process.cwd()`(C 盘大写)与 `realpathSync`(D 盘小写)不一致 →
  optimizer 的 `esbuildOutputFromId` case-sensitive 比较失败,连 `react` 都预构建崩溃
  (`Cannot read properties of undefined (reading 'imports')`,dev server 起不来)。
  修复:`vite.config.ts` 顶部 `process.chdir(realpathSync(cwd))` + `__dirname` 走 realpath,
  全进程路径统一(无 junction 的机器 no-op)。
  (2) **single-instance lock 阻塞重启**:dev 模式未绕过 `requestSingleInstanceLock`,旧实例
  被 `concurrently -k` SIGTERM 后 zombie 持锁,重启时新实例 `gotLock=false` 立即 quit
  (exit 0 无日志,因检查在 whenReady 之前)。修复:`if (!isTestMode && !isDev)` dev 跳过 lock。
- **vite-plugin-electron 0.29.1 → 1.1.1**:老版本配 vite 6 有兼容风险,顺带升级。
- **verify-color-semantics 从 8/9 → 9/9**:修复 7 处 `text-neutral-500 dark:text-neutral-500`
  对比度违规(SettingsView 5 处 + ExamView 1 处 + ThreadSwitcher 1 处,全部 → `text-ink-muted`)。
  该测试在 HEAD 即已失败,本次顺手修绿。
- **语言切换不再整页 reload**:改走响应式 store,设置页改语言后所有 chrome 即时更新。
- **翻译版正文切换不实时更新**:切换翻译语言后,讲解区标题立即变但正文不变,
  需 Ctrl+R 才刷新。根因是 `ContentTab` 拉取正文的 `useEffect` 依赖数组漏了
  `locale`,导致 locale 变化时 effect 不重跑。修复:依赖数组加 `locale`
  (`NotebookPanel.tsx`)。
- **选中翻译时点击节点球黑屏**:翻译 content 是 CDN 原样拉取的 markdown,
  未经过原文管道的 code-fence-aware parser,可能含未闭合代码围栏 / 畸形 GFM
  表格导致 `react-markdown` 抛同步异常。项目此前无 ErrorBoundary,React 19
  卸载整个 root 子树 → 黑屏。修复两层:
  (1) 新增 `ErrorBoundary` 组件包裹 ReactMarkdown,崩溃时显示 fallback(原文
  截断 + 重试按钮)而非黑屏;
  (2) 新增 `sanitizeTranslatedMarkdown` 在 `fetchTranslatedContent` 阶段修复
  未闭合围栏、去除危险 HTML(script/iframe),从源头减少畸形内容。
- **章节间解锁过于严格**:此前必须点到当前章节最后一课才解锁下一章,用户
  容易卡死在某章。改为**双线推进**:点当前章节任意一课时,同时解锁同章下一课
  + 下一章第一课。多邻国式逐课推进感保留(同章下一课),章节间不再串行阻塞。
  新增 T12 测试(闭环验证:破坏双线 → T12 抓到回归)。
- **文件树获取失败(SSL 中间证书)**:`api.github.com` 证书链在 Node 的 CA 验证
  失败(`UNABLE_TO_VERIFY_LEAF_SIGNATURE`),fetchRepoFileTree 拿不到完整文件树
  (只回退到 README 链接的 68 个文件)。修复:GitHub Tree API 改用 Node `https`
  模块 + `rejectUnauthorized:false`(只此一个获取公开文件树的请求,风险可控)。
  jsdelivr 文件列表已证明不可行(仓库大就 403 "Package size exceeded limit")。
- **导入后图片看不到(CSP + URL 过滤双重原因)**:
  (1) CSP `default-src 'self'` 无 img-src → 回退 'self' 不允许 `data:` → 加
  `img-src 'self' data: https:`;
  (2) react-markdown v9 默认 `urlTransform` 只允许 https?/mailto 等协议,把
  `data:` URL 清空成 "" → InlineAssetImage 收到空 src 不渲染 → 加
  `urlTransform={(url) => url}`(CSP 兜底安全)。
- **长文件截取丢 H3 子段 + H1 前言**:H2 anchor 的结束边界用"任何 H1/H2/H3 都
  结束",导致 Expert Systems 的 H3 子段(Forward/Implementing)被切掉(2831 字,
  应为 5387 字);文件首 lesson 从 H2 开始,H1+前言+Pre-lecture quiz 成孤儿丢失。
  重构为**标题序号截取**(extractSectionByIndex):级别感知 endIdx(H2 遇 H3 不
  结束,H3 是子段)+ isFirstOfFile(首 lesson 从文件头截取,含 H1+前言)。
- **翻译返回整个文件(anchor 英文匹配中文标题失败)**:翻译文件标题是中文,
  英文 anchor `includes` 匹配失败 → 返回整个翻译文件(几万字,和原文段落不一致)。
  重构为 **titleIndex 序号对齐**:原文第 N 个标题 = 翻译第 N 个标题,不依赖文字
  匹配。新增 verify-section-extract.mjs 闭环测试(27/27 通过)。
- **翻译模式讲解区宽度撑开**:翻译内容含代码块,`<pre>` 的 min-content 宽度撑开
  prose 容器。加 `[&_pre]:max-w-full [&_pre]:overflow-x-auto`(代码块横向滚动)。

### Changed
- **种子课程改为内置静态 JSON**:种子课程 microsoft/AI-For-Beginners 现在
  固化为 `src/main/assets/seed-course.json`(约 1 MB,含 10 章/67 课/9 章节测验/
  63 课中文翻译),启动时 `ensureSeedCourse` 直接 `readFileSync` + insert,
  离线可用、无网络依赖、瞬时启动。刷新内容由 `npx tsx scripts/build-seed-json.mjs`
  重新拉取+验证+导出,同时 bump `SEED_VERSION`。self-test 的种子检查不再
  标 knownFail(现在是确定性通过)。

### Added
- **导入时多语言检测 + 课程语言切换**:导入 GitHub 仓库时自动检测 `translations/`
  目录,弹窗让用户选择一种翻译语言。选中的语言作为额外层拉取,存入新表
  `content_node_translations`（第 18 张表）。课程地图标题旁加 🌐 语言切换器,
  切换后标题+正文用翻译版,进度/掌握度共享不重置。原文永远导入作为基底。
- **翻译服务** (`translation-service.ts`):persist/getNodeTranslation/getCourseLanguages/
  getCourseTitleTranslations。10 个 CRUD 测试。

### Changed
- **导入管线:规则+LLM 两阶段课时分类**:新增 `file-classifier.ts` 规则引擎,
  自动过滤高置信度噪声(translations/notebook/lab/example/section-intro/meta),
  不确定的标 `uncertain` 显式交给 LLM 在 `analyzeCourseStructure` 里先分类(keep/skip)
  再排结构。`buildCourseFromFiles` 用分类结果改进分组,不再把 lab/notebook 当独立课时。
  `analyzeCourseStructure` prompt 升级为两阶段(有 uncertain 时要求 LLM 先判 keep/skip)。
- **导入编排提取为纯函数**:`importRepoToParsedCourse` 从 IPC handler 提取到
  `repo-fetcher.ts`,种子脚本和运行时导入复用同一条路径。IPC handler 从 ~200 行瘦身到 ~80 行。
- **种子课程替换**:内置种子课程从 Awesome-FDE-Roadmap 换成
  [microsoft/AI-For-Beginners](https://github.com/microsoft/AI-For-Beginners)
  (微软官方 12 周 AI 课程)。用项目自己的导入管线(`importRepoToParsedCourse`)
  自动发现+分类+组装。SEED_VERSION 升到 5 —— 旧版种子进度/笔记会随重建清理。
- **ui-test knownFail 机制**:T15(notebook 三区折叠)标记为 knownFail,
  不再阻塞 `npm run ui-test` 的 `overall:true`。报告区分 `[KNOWN-FAIL]` vs `[FAIL]`。

### Added
- **live-test 烟雾检查** (`verify-live-test-smoke.mjs`):对每个 live-test 做静态检查
  (import 能 resolve / readFileSync 路径存在 / API key guard 存在),不需要 API key。
- **统一 readApiKey**:4 个 live-test 的 `readApiKey` 合并到 `_load-env.mjs`,
  统一接受 `Z_AI_API_KEY` / `ZHIPU_API_KEY`。修复 `live-test-summary.mjs` 无 key 崩溃。
- **右键复制/保存**:Electron 原生右键菜单 —— 选中文字可复制,右键图片可"复制图片"或
  "保存图片"(系统保存对话框)。让用户像操作网页一样自由复制保存内容。新增 `context-menu.ts`。
- **4 种新格式解析**:导入课程现在支持 `.rst`(reStructuredText)、`.Rmd`(R Markdown)、
  `.org`(Org-mode)、`.adoc`(AsciiDoc)。每种格式有专用解析器转成 markdown,本地文件夹
  和 GitHub URL 导入都支持。覆盖 Python 官方文档/Sphinx、R 统计课程、Emacs 用户、
  AsciiDoc 技术文档。新增 4 个 parser + 4 个验证套件(38 测试)。
- **Jupyter Notebook (.ipynb) 解析支持**:导入课程时自动解析 `.ipynb` 文件 —— markdown cell
  保留为正文,code cell 转成带语法高亮的代码块,output cell 的内嵌图提取为图片资源。
  本地文件夹导入 + GitHub URL 导入两条路径都支持。新增 `notebook-parser.ts`(17 测试)。
- **HTML `<img>` 图片引用支持**:图片收集器现在同时匹配 Markdown `![](img.png)` 和
  HTML `<img src='images/x.png' alt='...'/>` 标签(覆盖微软课程仓库的常见图片写法)。
- **多模态课程导入 + AI 看图讲解**:导入课程时收集图片(.png/.jpg/.gif/.webp/.svg),解析
  Markdown `![](img.png)` 引用;PDF 智能分类(纯文字提文字 / 纯图片提取为图 / 混合两者都提)。
  **三条导入路径全支持图片**:本地文件夹(GitHub URL 导入也通过 CDN 下载图片二进制)。
  聊天时 AI 按需看图讲解(用户问图相关问题时自动喂图给多模态 LLM,方案 B:直接注入
  message file-part,所有 provider 兼容)。右栏 NotebookPanel 内嵌渲染图片 + 集中"📷 插图"区
  缩略图网格(点击放大 lightbox)。设置页新增"多模态"开关(`flag_multimodal_import`,默认 off)
  + vision 模型覆盖选择器(provider/model 下拉,不配则复用主模型)。新增 `node_assets` 表
  (第 17 张表)、`asset-service.ts`、`pdf-renderer.ts`(pdfjs-dist + 纯 JS PNG 编码,无 canvas 依赖)、
  `resolveVisionLlm`(复用主模型 + 检测 vision 能力 + 可选覆盖)、`attach_node_images` agent 工具、
  `isImageRelatedQuery`(中英文关键词检测)、`fetchRepoImages`(GitHub CDN 图片下载)。
  新增验证测试(verify-image-refs + verify-pdf-renderer + verify-node-assets + verify-scanner-images +
  repo-fetcher 图片扩展,共 48 测试)。图片二进制存 `userData/assets/{courseId}/`(不入 sql.js 内存 DB)。
- **设计系统一致性 + 分栏语汇重构(v0.6/v0.7)**:基于 impeccable skill 审计,系统性修复 UI/UX 一致性。
  - **分栏 = 深度色阶,无描边**:三栏用 surface 深度色阶划分(surface-rail L0.14 / surface-1 L0.18 / surface-2 L0.22),
    删掉所有 `border-r/border-l` 分栏线。L step 0.04+(Weber-Fechner:暗部感知压缩,更小则不可见)。
    Header 改透明融入 + 毛玻璃渐隐(与左栏 map-header 同一悬浮卷轴语言)。
  - **6 级语义字号系统**:`text-caption/label/body/lead/title/hero`,全部 rem,跟随全局 html font-size
    (16/17/18px,顶栏 A-/A+ 控制)。消除所有 `text-[10px]/[11px]/text-xs` 硬编码(~200 处按语义重分类)。
    small 档最小 caption=12px 踩可读线。
  - **Tab 词汇区分场景**:ThreadSwitcher(会话流)= 极薄文字行(opacity-70,brand 点 + semibold);
    NotebookPanel(固定视图)= segmented control(与 MapRail tab 同语法)。两种形态刻意不同,匹配各自场景。
  - **中栏极简阅读流(claude.ai 风)**:对话内容是唯一主角,工具栏退入背景。用户消息右对齐微染(无气泡),
    消息间距 24px;ChatComposer 圆角胶囊输入框 + 内嵌模式药丸(`模式: 🧭苏格拉底 ✅考试冲刺 🔨项目实战 🔄复习`,
    hover 显示"什么时候用")。
  - **新原语**:`ConfirmCard`(内联确认,替代所有 native `confirm()`)、`Toast` severity 变体
    (success/error/warning/info + 退场动画)、`GlobalTooltip`(Portal,跟随鼠标,`data-tooltip` 即用)。
  - **宽度自适应**:中栏 `clamp(480px, 40vw, 720px)` 弹性;右栏 `min-w-440` 防挤;窗口 `minWidth=1240`
    (左 300 + 中 480 + 右 440 + 余量);markdown 正文 80ch 行宽约束;笔记卡撑满栏宽。
  - **按钮/图标词汇收敛**:`btn-3d-blue` 孤儿删除,全应用主操作统一 `btn-3d-brand`;
    typing-dot 统一 brand 色;tool-call emoji → lucide Wrench/XCircle。
  - **修复**:thread 自动重命名 bug("+ 新建会话"建的空 thread 发首条消息不命名)。
- **Generative UI 产物 harness 化**:5 种 AI 产物(概念图/练习题/对比表/流程图/代码讲解)
  现在经过 schema 语义校验 + graceful 修复(`artifact-harness.ts`):丢弃坏 edge、clamp 越界索引、
  对齐表格行列、剥离 markdown 围栏。质量指南拼进 tool description 引导 LLM 高质量产出。
  新测试套件 `verify-artifact-harness.mjs`(19 个测试,含闭环验证)。
- **Mermaid 真渲染**:流程图/时序图/状态图从"显示源码 + 外链"升级为 dynamic import mermaid
  真渲染 SVG(parse 预检 + error SVG 检测双重防护)。dagre 重写概念图布局(卡片节点 + 贝塞尔连线)。
  两个图产物支持缩放按钮 + Ctrl+滚轮 + 抓手拖动平移(useDragPan hook)。
- **对话流内联渲染产物**:AI 产物直接在对话流内联显示(不再只是小徽章),quiz 答题触发掌握度更新。
- **康奈尔笔记法三区重构**:笔记页从"产物堆叠"重构为三区 —— 🗺️理解区(AI 产物)、
  ✏️笔记区(用户画线 user_note,带溯源跳转)、📝练习区(quiz + last_result 答题记录)。
  砍掉「全部」tab(笔记跟随节点,跨节点靠地图切换)。
- **手动画线 + 溯源跳转**:讲解区/对话流选区 → `✏️ 加笔记` → user_note 带 source_anchor。
  讲解区持久绿色下划线(文本搜索方案,不依赖 DOM offset);点溯源跳转加粗闪烁。
  对话流画线溯源到消息(msgId 稳定性:`chat:done` 带回 DB id 替换临时 id)。
- **导入本地文件夹(第三种导入方式)**:支持把任意本地课程文件夹(如 Coursera/edX
  下载包)转为课程。用 Electron 文件选择对话框选目录,递归扫描 .txt/.md/.html/.pdf,
  提取内容,落库,再走 LLM 结构化。
  - 通用扫描器:`local-folder-scanner.ts` 不硬编码任何文件夹结构,递归收所有文本类文件。
  - 中文优先去重:同内容的 .zh-CN 和 .en 只保留中文版。
  - HTML 转纯文本(`<co-content>` 富文本质量足够);PDF 用 `pdf-parse` 提取文字。
  - 文件名 NN_ 前缀自然排序;排除 node_modules/.git/translations。
  - 新依赖 `pdf-parse`(纯 JS,无 native,vite external)。
  - ImportView 加"本地文件夹"tab;`import:localFolder` IPC + dialog.showOpenDialog。
- **整仓 .md 递归导入**:URL 导入现在优先用 GitHub Tree API 一次性发现全仓 .md 文件
  (不只 README 链接的),自动降级:jsdelivr 文件列表 → README 链接 + 一层递归 → 报错。
  文件上限 80 个(防爆)。适配网络偶发不稳:每级失败自动降级 + 进度提示当前在用哪条路。
- **导入后自动 AI 结构化**:course 型导入成功后,若已配 API key,自动跑
  analyzeCourseStructure → applyCourseStructure → 补 exam 节点 → generateLessonSummaries。
  无 key 则跳过(降级到纯确定性导入,可后续手动结构化)。失败不阻塞。

### Changed
- **buildCourseFromFiles 按顶层目录分组**(减碎片):同章节目录的文件归到一个 section
  (如 `lessons/3-NN/03-Perceptron` 和 `lessons/3-NN/04-Deep` 归 "3-NN"),
  不再每文件一个 section(之前 AI-For-Beginners 47 碎片)。
- **考试节点需本章通关才解锁**:同 section 所有 lesson mastery≥0.5 才能进入考试
  (之前一开始就能进)。锁定态显示暗灰紫球 + 🔒。course-generator exam seed 改 locked。

### Fixed
- **考试结算 16 题 bug**:React StrictMode 双调用 ExamView 导致 startExam 并发两次,
  两次都在对方插入前读到 0 题 → 双重生 8 题 = 16 行;ExamView 显示前 8 题,submit 读
  16 行 → 后 8 题无答案判错。修法:startExam 用 examNode.content 字段做 DB 级生成锁
  (写 `__exam_generating:<时间>__`,2 分钟 TTL,轮询等待)。sql.js 同步写,StrictMode
  第二次调用读到锁态 → 等第一个完成 → 返回同一批题。

### Added(之前提交的功能)
- **章节考试节点(关底 boss)**:把纠缠的进度环/星星/皇冠拆成两种正交节点类型。
  - **普通课节点**(type=lesson):只保留进度环(mastery)+ 满皇冠(mastered),**删掉星星**。
  - **章节考试节点**(type=exam,每章末尾自动生成):可选支线,不限时一组选择题,
    正确率分档给 1-3 星(≥60%→1,≥80%→2,≥95%→3),完全独立不影响下一章解锁。
    星数取最高(可重考)。考试题目复用 exercises 表(node_id=考试节点),整章 lesson
    作为出题上下文。
  - 新增 `exam-service.ts`(start/submit + 正确率分档 `accuracyToStars`)、
    `ExamView.tsx`(考试 UI:答题 + 进度条 + 得分卡 + 逐题回顾)、`exam:start`/`exam:submit` IPC。
  - course-generator 给每个 section 末尾插 exam 节点;`ensureExamNodesForExistingCourses`
    幂等补丁给老库导入的课程补 exam 节点(启动时自动跑)。
  - MapRail 考试节点用紫色专属气泡(`exam-bubble`)区分于普通课,🎯 图标 + 星星。
  - 点击考试节点 → 中栏渲染 ExamView 替代 ChatStream(不进 chat,进考试)。
- **`.env` 支持**:新增轻量零依赖 env 加载器(`src/main/services/env.ts`),
  主进程启动时读 `.env`(已 gitignore)。`getZaiConfig()` 供 ui-test seed provider 用。
- `verify-exam.mjs`(8 测试:accuracyToStars 分档、submitExam 判分、重考不降星、
  ensureExamNodes 幂等、考试不污染 dashboard、按节点隔离)。

### Changed
- **普通课节点不再显示星星**:星星归考试节点专用。`update_mastery` proposal 不再派生
  crownLevel(回退上一提交的设计);普通课 crown 只在 mark_mastered 时设 5(满皇冠)。
  自动毕业(mastery≥0.9)、解锁硬门控(mastery≥0.5)、dashboard 混合指标 保留。
- ui-test 加 provider seed:启动时若库无 provider 则造一个(优先用 `.env` 的真实 ZAI key),
  让 `agentReady=true`、ChatComposer 渲染 skill-picker,测试不再依赖用户手动配 provider。
- **迷你地图驱动逻辑闭环**:打通 progress 字段写入链路,让进度环/星星/总进度
  条都能随学习动作真正动起来(之前多处断点)。
  - `markNodeAttempted`(点节点)首次尝试时初始化 `mastery = BKT pInit(0.5)`,
    进度环不再从空开始,有初始弧度。
  - `update_mastery` proposal 应用后派生 `crownLevel`(用已有的 `masteryToCrown()`,
    mastery→1-5 crown),**星星出现 1-2-3 中间态**(之前只有全灰/全亮两态)。
  - `update_mastery` 应用后若 `mastery ≥ 0.9` **自动转 `mastered`** 并发 +50 XP,
    不再只靠 AI `mark_mastered` 一锤定音。
  - **硬门控解锁**:下一课的解锁条件从"点上一课"改为"上一课 mastery ≥ 0.5"。
    `markNodeAttempted` 和 `update_mastery` 应用后都检查阈值(首次尝试 pInit=0.5
    刚好达标,保留"开始就能往下走"的顺畅感)。
  - `mark_mastered` 不再硬编码覆盖 mastery,尊重 BKT 累积值(`max(已有, 0.95)`)。
  - `dashboard.overallMastery` 改为**混合指标**(mastered=1.0 / in_progress=mastery /
    available=0.1 / locked=0 的全课平均),点课(available→in_progress)立刻推进总进度条
    (之前纯 mastery 平均,点课无反馈)。

### Changed
- **导入改为后台任务（可继续浏览其他课程 + 可取消）** —— 导入是分钟级重管线，此前
  renderer 全程 await、完成后强制跳转到新课程，且中途切课会看到半成品课程。现改
  job 化：`import:localFolder` / 新增 `import:github`（analyze+import 合一）选完即返
  jobId，管线在 main 后台跑（进度 `import:progress`、结束 `import:done`）；完成只
  刷新课程列表 + Toast，不再强制跳转（用户自己决定何时查看）；进度屏新增"取消导入"
  按钮（`import:cancel`，拉取阶段生效，写库前零残留）+ "后台进行可继续浏览"提示。
  配套把 `executeImport` 重构为两阶段——拉取（可取消、零写库）+ 落库（无 await 的
  同步段一次性写完课程+全部节点，消除半成品可见窗口；中途意外失败自动清理残留行）。
  新增 verify-import-cancel（3 断言，闭环已证）。Markdown 生成路径是同步短任务，
  维持原行为。

### Fixed
- **KC（知识组件）提取断链接通：首次点击节点球时摘要+KC 一次调用双落库** —— KC
  此前在新管线（GitHub/本地导入）课程上是彻底断链的：导入不写 knowledge_points，
  唯一写入方 generateLessonSummaries 的 IPC 在 UI 上零调用方，唯一的自动路径挂在
  已不用的旧版 importFromRepo 里——新导入课程的 per-KC BKT 静默失效。修：把首次
  点击节点球即懒生成的 `generateLessonSummary`（原只产摘要）升级为**一次 LLM 调用
  同时产出 1-2 句摘要 + 3-7 个 KC**（KC 搭摘要的车，调用次数零增加），两字段
  （summary + knowledge_points）立即落库 + markDirty（顺带修掉原实现写库不
  markDirty、只靠 before-quit 兜底落盘的 bug）；读取守卫改为"双字段齐备才命中"，
  历史遗留只有摘要的节点下次点击自动补齐 KC，齐备后永不再调 LLM（省 token）。
  前提成立性：考试节点在课程球未学完前不解锁，KC 只在课内答题归因时需要——
  首点懒生成正好覆盖。新增 `parseLessonSummaryKc` 纯函数（容错：纯文本当摘要/
  坏 JSON 返 null 重试/KC <2 丢弃/上限 7）+ verify-lesson-summary-kc（7 断言闭环）；
  live-test-local-import 扩展首点预热验证（真实 LLM 双落库 + 二次纯命中）。
- **双语课程导入：翻译检测 + 配对全链路修复（本地 + GitHub）** —— 成对双语文件夹
  （xxx.en.txt / xxx.zh-CN.txt）此前导入后 🌐 切换器无数据、英文原稿被吞。三层缺陷：
  (1) 扫描器 `dedupByLang` 是翻译系统前的"中文优先"hack——同 key 只留中文，英文原稿
  在扫描层就被丢弃，配对信息永远到不了翻译管线；(2) suffix 布局检测只认 .md 系扩展、
  且不剥原文自带的语言后缀——.txt 双语对检测不到，xxx.en.txt 的翻译路径会错算成
  xxx.en.zh-CN.md；(3) `executeImport` 的 translationFiles 参数是死的（从不传给落库
  函数），LLM 的 translation 角色类型定义了但解析/分类从不用。修：dedupByLang 改为
  同语言内部去重（双语配对保留，分流交分类层）；suffix 认 txt/html +
  `resolveSuffixTranslationPath` 剥原文语言后缀（单一实现）；classifyFileRoles 规则
  分流（LLM 前）+ LLM translation 角色（lang+translates 显式配对，全量集合防幻觉）；
  落库显式配对优先于布局猜路径；本地 handler 语言决策合并 translations/ 目录 + 布局/
  LLM 检出语言；GitHub analyzeRepo/importAnalyzed 透传配对。效果：原文成课 + 现成
  翻译零 LLM 成本落 content_node_translations + 🌐 可切换 + 无重复课。新增
  verify-translation-roles / verify-translation-import，verify-translation-layout 扩
  4 例，verify-local-scanner T6/T7 改锁新语义（均闭环先红后绿）；
  live-test-local-import 升级双语场景真实 LLM 验证通过（en 原文 3 课 + zh-CN 翻译落库）。
- **本地导入纯 .txt/.html/.pdf 文件夹生成"空课程"** —— `import:localFolder` 把扫描器已解析
  的 docs 又过了一遍面向 GitHub 的 `pathsToDiscoveredFiles`，后者只保留 .md/.ipynb/代码，对
  .txt/.html/.htm/.pdf/.pptx 走 `else continue` 静默丢弃，100% 内容被滤掉 → 分类空 → 结构空 →
  落库一条只有课程行、零课时的"空课程"（验证器只打印不抛错）。修：(1) 本地路径改用新增的
  `docsToDiscoveredFiles`，直接用扫描器结果不再二次过滤；(2) `executeImport` 加空结构守卫——
  零课时时在任何写库前抛错，不再留空课程残行（保护两个导入 handler）。新增
  `verify-import-empty-guard.mjs` + `verify-local-filelist.mjs`（均闭环已证）。
- `in_progress` 节点中心的 `📘` emoji(蓝色书)和蓝色球体背景撞色,看起来像凹陷的
  矩形坑。改用白色 lucide `BookOpen` 图标 + drop-shadow,对比清晰。

## [0.5.0] — 2026-08-07

### Added
- **Three-pane layout** (MapRail · ChatStream+Composer · NotebookPanel) replacing
  the v0.1 dual-pane. Each node on the map is a session *group*; clicking it
  swaps the middle pane's threads, not the conversation itself.
- **Thread model**: `threads` + `chat_messages` tables. Each thread is bound to a
  node (`focus_node_id`); AI gets course-level cross-thread memory via the
  existing `memory` table. Chrome-style horizontal `ThreadSwitcher` tabs with
  rename / archive / delete (soft-delete + undo).
- **Canvas (black-board notebook)**: AI artifacts persist as `canvas_items`.
  Pinned artifacts survive across sessions; unpinned roll with the active
  thread. 讲解 / 笔记 / 全部 tabs.
- **Generative UI via parts-based streaming** (`chat:part` event + `ChatStreamPart`
  discriminated union). Five display tools: `show_concept_map`,
  `generate_quiz`, `compare_table`, `draw_diagram` (Mermaid),
  `show_code_walkthrough`. GFM markdown with copy-enabled code blocks.
- **Playful skill-map art**: radial-gradient nodes with 4-state differentiation
  (locked / available / in_progress / mastered), winding SVG path, in-progress
  progress ring, section tints. (see `dev-docs/DESIGN-PLAN-v0.3.md`)
- **Toast feedback system** with action buttons (undo) for destructive ops.
- **Keyboard shortcuts**: `Ctrl+K` command palette, `Ctrl+B` toggle map,
  `Ctrl+Tab` cycle threads.
- **Font-size control** (A- / A+) with three tiers persisted to localStorage.
- **Focus lock**: node/thread switching is blocked while the AI is streaming,
  so the learner stays in one context until the turn completes.
- **5 new verify suites**: `verify-stream-parts` (incl. StrictMode double-invoke
  regression), `verify-artifacts`, `verify-color-semantics`, `verify-canvas`,
  `verify-threads` (23 total).

### Changed
- **PRODUCT.md register**: `Product` → `Playful Product`. Color strategy
  `Committed` → `Full Palette` (brand=progress, accent=interact, gold=mastery,
  warning/orange=review). Iconography standardized on `lucide-react` (emoji kept
  only on skill-tree nodes + empty states).
- **Theme**: dark-only. `html.dark` is forced; theme toggle removed.

### Removed
- **Light mode** entirely. v0.5 light-mode pairings were riddled with
  unreadable pairs; rather than ship half-fixed, light mode is dropped and will
  return as a dedicated milestone with systematic theme pairing.

### Fixed
- **StrictMode streaming stutter**: `accumulatePart` mutated `last.text +=`,
  doubling every character under React 19 StrictMode's double invoke. Now a pure
  function (returns new arrays/objects). Regression test added.
- **Input-box freeze**: switching to a node with no thread left `streaming=true`
  forever because the null-threadId branch never reset the flag.
- **Two-step first message**: `ensureThreadForSend` + deferred `chat.send` showed
  an intermediate empty state. `send(text, overrideThreadId?)` now creates and
  sends in one render.
- **Gear menu clipped** by `overflow:auto` in `ThreadSwitcher`; switched to
  `position:fixed` + `getBoundingClientRect` coordinates.
- **vite IPv6 binding on Windows**: vite bound `[::1]` but `wait-on` checked
  `127.0.0.1`; fixed with `server: { host: true }` in `vite.config.ts`.
- **package.json `verify:core`** corrupted by an unescaped `&&` in a `sed`;
  rewritten cleanly.

## [0.2.0] — 2026-08-05

### Added
- **Full repo `.md` import** via `cdn.jsdelivr.net` README link discovery
  (the only reliably reachable GitHub source from the renderer). `detectRepoPattern`
  auto-classifies course / single-file / unsupported.
- **LLM course structuring** with anti-hallucination context injection (course
  title + outline + lesson content, not lesson content alone — prevents the
  "FDE = Full Stack" fabrication class of bugs).
- **Section summary generation** (LLM) with prerequisite edges.
- **Mastery-tiered starter prompts** and teaching strategy in the agent engine.
- **i18n system** (zh-CN / en) with `translate()`; all hardcoded strings migrated.
- **Learning report export** (JSON + Markdown) from the Dashboard.
- **Theme toggle** (dark / light) — later removed in v0.5.

### Fixed
- **Windows dual-drive black screen + blank renderer**: GPU cache + vite root
  resolving relatively. One-line fixes each in `main.ts` / `vite.config.ts`.

## [0.1.0] — 2026-07-29

First tagged milestone. Local-first Electron learning app: gated skill tree,
AI tutor with BKT mastery tracking, SM-2 spaced repetition, XP / streak / freeze,
BYO-key multi-provider LLM (GLM / DeepSeek / Kimi / Qwen / SiliconCloud /
OpenRouter / OpenAI / Anthropic / Google), 14 SQLite tables, 18 verify suites.

### Added
- Core services: `agent-engine`, `llm-client` (3 protocols + error
  classification), `course-generator`, `srs` (SM-2), `xp-service`, `streak`,
  `proposal-service` (Propose→Apply state machine), lightweight RAG (`LIKE`
  fallback — sql.js WASM lacks fts5), memory system.
- Seed course from the FDE README (54 KB → 12 sections / 44 lessons).
- 13 → 18 deterministic `verify-*.mjs` suites run via `tsx`.
- `VERIFICATION.md` red lines + supervisor-judge protocol (§3.2).
