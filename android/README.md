# LookatStudy 手机引导器（Android launcher APK）

这不是应用本体。LookatStudy 的手机形态 = Termux 里跑 `server.cjs`（Node 便携包，
零 npm install）+ 手机浏览器访问 `http://127.0.0.1:17890`。这个 APK 只做引导：

1. **安装 Termux** —— 内置 `termux.apk`（构建时下载进 `res/raw/`），一键拉起系统安装器。
2. **复制安装命令并打开 Termux** —— 一行命令 `curl 安装脚本 | bash`（直连失败自动走
   ghproxy）。安装脚本（仓库 `scripts/install-termux.sh`，随 Release 单独发布）做全部事情：
   - 中国时区自动切 TUNA apt 镜像（`getprop persist.sys.timezone` 判定；用 apt-get 而非
     pkg，绕过 pkg 的全球镜像测速）；非中国时区保持默认源
   - `apt full-upgrade` 先行（全新 Termux 不升级直接装 Node 会 OpenSSL 链接错误；
     half-upgrade 的 libcurl/libssl 符号断裂只有 full 拉得齐）+ 依赖
     按需检测安装（nodejs-lts / curl / unzip，已装跳过）+ Node >= 20 版本验证
   - 便携包/语音引擎包下载：npmmirror 主源（npm 镜像，国内直连快；镜像版本落后于
     GitHub 最新 release 时自动走回退链，防同步滞后拿到旧版）→ GitHub 直连 →
     gh-proxy.com → ghproxy.net → ghfast.top（实测可用）
   - 语音引擎默认安装（约 12MB，零交互；失败不阻断安装，重跑即补装）
   - 落盘 `~/lookatstudy/{start,stop,status,update}.sh` 四个常用脚本
   - 自启双保险：`~/.termux/boot/`（需 Termux:Boot）+ `.bashrc` 幂等块（开 Termux 即
     自动拉起，无需 Termux:Boot）
   - 电池优化：自动弹系统白名单对话框 + 按厂商（小米/三星/华为/vivo/oppo）给手动路径
3. **打开 LookatStudy** —— Custom Tab 打开 `http://127.0.0.1:17890/`；首次输入启动日志
   打印的 token（网页端令牌门），之后长期有效（token 落盘复用）。
4. **常用操作** —— 命令卡片屏（状态/启动/停止/更新/日志/访问链接/电池白名单/
   Termux:Boot），点击复制命令并跳 Termux 粘贴执行。

以上安装链路优化照搬 [KaijiBot](https://github.com/Kaiji-Z/kaijibot) 在真实手机上踩坑
沉淀的经验（镜像选择、bash `set -e` 陷阱、进程查找、保活三板斧等）。

## 本地构建

Termux APK 不入库（GPL 独立作品 + 体积），构建前先取（CI 会自动做）：

```bash
# Linux / macOS / Termux
bash fetch-termux.sh

# Windows (PowerShell)
powershell -File fetch-termux.ps1
```

然后：

```bash
./gradlew assembleRelease
# 产物: app/build/outputs/apk/release/app-release.apk
```

需要 JDK 17 + Android SDK 34。

## 签名（覆盖升级的关键）

release 构建用随仓库提交的固定密钥 `android/launcher.keystore` 签名（Termux 官方
GitHub Release 同款思路）。此前用 debug 签名：CI runner 每次全新
`~/.android/debug.keystore`，每次发版签名都不同，Android 拒绝覆盖安装，用户每次
升级都要先卸载。固定密钥后任何环境（CI / 本地 / fork）构建的 APK 签名一致，可互相
覆盖升级。密钥本身公开、无保密价值（引导器不含敏感数据），密码随之写在
`build.gradle.kts` 里。证书指纹 SHA256:
`17:02:A3:FE:4C:E0:83:76:E6:C8:84:30:45:7E:DC:69:DF:0B:2A:87:27:4E:68:9D:27:52:A0:9D:EF:C2:0E:C1`

注意：从旧签名版本（≤ v0.43.1）升级到新签名版本，Android 仍要求先卸载一次（签名
不同的历史包无法覆盖），这是一次性迁移成本；此后所有版本永久免卸载。

## CI

`.github/workflows/android-build.yml`：tag `v*` 或手动 dispatch 时构建，产物为
`LookatStudy-launcher.apk` + `lookatstudy-mobile.zip` + `install-termux.sh`，
有 `release_tag` 时自动挂到对应 Release。CI 以 `-PversionCode=<run_number>`
注入单调递增的版本号（覆盖安装要求新版 ≥ 已装），`-PversionName` 跟主版本；
本地构建无注入时回落基线 3 / 0.11.0。
