#!/data/data/com.termux/files/usr/bin/bash
# LookatStudy Termux 一键安装/运行(安装优化照搬 KaijiBot 实测经验):
#   bash install-termux.sh            # 首次安装(镜像/依赖/下载/保活配置)+ 启动
#   bash ~/lookatstudy/start.sh       # 之后启动(也可直接开 Termux,bashrc 会自动拉起)
#   bash ~/lookatstudy/stop.sh        # 停止
#   bash ~/lookatstudy/status.sh      # 状态 + 访问链接
#   bash ~/lookatstudy/update.sh      # 更新便携包并重启
# 不在本机跑 npm。安装与升级(update.sh)走同一条下载链:
#   npmmirror 主源(+滞后守卫) → npm 官方源 → GitHub Release 直连 → gh 代理链。
# update.sh 的函数体与本文件逐字同源(verify-termux-voice T7 守链序与两份同步)。
set -euo pipefail

PORT="${LOOKATSTUDY_PORT:-17890}"
APP_DIR="$HOME/lookatstudy"
DATA_DIR="$HOME/.lookatstudy"
GH_RELEASE="https://github.com/Kaiji-Z/LookatStudy/releases/latest/download"
GH_ASSET="${GH_RELEASE}/lookatstudy-mobile.zip"
GH_VOICE="${GH_RELEASE}/lookatstudy-termux-voice.tar.gz"
# 直连优先,失败再走代理前缀(镜像只做回退:KaijiBot 教训是镜像同步延迟会坏事,大头收益在 apt 的 TUNA)
DL_PREFIXES=("" "https://gh-proxy.com/" "https://ghproxy.net/" "https://ghfast.top/")

# npmmirror(阿里,自动同步 npm)解析包的 latest tarball 地址;空输出=未同步/网络失败。
# 同步滞后守卫:刚发版的头几分钟镜像 latest 可能还指向上一个版本,静默拿到旧包
# —— 版本落后于 GitHub 最新 release 时按"未命中"处理,让位 npm 官方源/GitHub 链
# (GitHub 的 releases/latest/download 永远指向最新版)。GitHub 版本探测失败(网络)
# 则信任镜像,不因 GitHub 不可达惩罚国内直连的镜像主源。
# 契约:恒 exit 0,空输出=未命中 —— 调用方都是 tb=$(npm_tarball …) 裸赋值,老写法
# miss 返回 1 会把 set -e 的脚本整个静默杀掉(eeeada1 的滞后守卫实际从未走到回退链的根因)。
npm_tarball() {
  local json ver gh
  json=$(curl -sfL --connect-timeout 8 --max-time 20 "https://registry.npmmirror.com/$1/latest" || true)
  [ -n "$json" ] || return 0
  ver=$(printf '%s' "$json" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')
  if [ -n "$ver" ]; then
    gh=$(gh_latest_version)
    if [ -n "$gh" ] && ! ver_ge "$ver" "$gh"; then
      info "npm 镜像同步滞后(镜像 v${ver} < GitHub v${gh}),换 npm 官方源…"
      return 0
    fi
  fi
  printf '%s\n%s\n' \
    "$(printf '%s' "$json" | sed -n 's/.*"tarball":"\([^"]*\)".*/\1/p')" \
    "$(printf '%s' "$json" | sed -n 's/.*"integrity":"\([^"]*\)".*/\1/p')"
}

# npm 官方源(权威、零同步滞后):镜像未命中/滞后时的第一兜底,先于 GitHub 链。
# 同一契约:恒 exit 0,空输出=未命中。
npm_tarball_official() {
  local json
  json=$(curl -sfL --connect-timeout 8 --max-time 20 "https://registry.npmjs.org/$1/latest" || true)
  printf '%s\n%s\n' \
    "$(printf '%s' "$json" | sed -n 's/.*"tarball":"\([^"]*\)".*/\1/p')" \
    "$(printf '%s' "$json" | sed -n 's/.*"integrity":"\([^"]*\)".*/\1/p')"
}

# GitHub 最新 release 版本号(仅数字串;空=探测失败)。releases/latest/download 会 302 到
# 带 tag 的最终资产 URL,HEAD 一次读 url_effective 即得,不用碰 api.github.com。
gh_latest_version() {
  local final
  final=$(curl -sIL --connect-timeout 8 --max-time 20 -o /dev/null -w '%{url_effective}' \
    "https://github.com/Kaiji-Z/LookatStudy/releases/latest/download/probe" 2>/dev/null || true)
  printf '%s' "$final" | sed -n 's#.*/download/v\([0-9][0-9.]*\)/.*#\1#p'
}

# 语义版本比较:ver_ge A B = A >= B(空段按 0 补齐;非数字/空返回失败)
ver_ge() {
  local a b
  a=$(printf '%s' "$1" | tr -d 'v' | awk -F. '{printf "%02d%02d%02d", $1, $2, $3}')
  b=$(printf '%s' "$2" | tr -d 'v' | awk -F. '{printf "%02d%02d%02d", $1, $2, $3}')
  [ -n "$a" ] && [ -n "$b" ] && [ "$a" -ge "$b" 2>/dev/null ]
}


# ── 下载完整性(2026-09-13 审计后续)─────────────────────────
# npm tgz 走 registry dist.integrity(sha512,与 tarball 同一次元数据带回);
# GitHub 直连/代理资产走同 Release 的 <asset>.sha256 sidecar。校验不过/拿不到
# 期望值一律拒装;唯一逃逸口 LOOKATSTUDY_SKIP_VERIFY=1(用户显式自担风险)。

# 文件 sha256(小写 hex;失败空输出)
sha256_of() { sha256sum < "$1" 2>/dev/null | awk '{print $1}' || true; }

# npm tgz 强校验:期望值=registry 元数据 dist.integrity("sha512-<base64>")
verify_npm_tgz() { # <file> <integrity>
  if [ "${LOOKATSTUDY_SKIP_VERIFY:-0}" = "1" ]; then
    info "LOOKATSTUDY_SKIP_VERIFY=1:跳过 npm 包完整性校验(用户显式自担风险)"
    return 0
  fi
  [ -n "$2" ] || { warn "registry 元数据缺 integrity,视为不可信"; return 1; }
  local got
  got=$(node -e "const c=require('crypto'),f=require('fs');process.stdout.write('sha512-'+c.createHash('sha512').update(f.readFileSync(process.argv[1])).digest('base64'))" "$1" 2>/dev/null || true)
  if [ -n "$got" ] && [ "$got" = "$2" ]; then return 0; fi
  warn "npm 包 sha512 完整性校验失败(下载损坏或镜像被篡改),换下一源"
  return 1
}

# GitHub Release 资产的期望 sha256(同 Release 的 .sha256 sidecar;直连优先代理兜底)
# 契约:恒 exit 0,空输出=校验源不可达。
gh_asset_sha256() { # <asset-filename>
  local p raw sum
  for p in "${DL_PREFIXES[@]}"; do
    raw=$(curl -sfL --connect-timeout 8 --max-time 20 "${p}${GH_RELEASE}/$1.sha256" 2>/dev/null || true)
    sum=$(printf '%s' "$raw" | tr -d ' \r\n' | tr 'A-F' 'a-f')
    case "$sum" in
      ''|*[!0-9a-f]*) ;; # 空或非 hex:这一跳拿不到/坏,试下一跳
      *) printf '%s' "$sum"; return 0 ;;
    esac
  done
  return 0
}

# GH 资产强校验:期望值拿不到或对不上都拒装(防代理篡改/下载损坏)
verify_gh_download() { # <file> <asset-filename> <label>
  if [ "${LOOKATSTUDY_SKIP_VERIFY:-0}" = "1" ]; then
    info "LOOKATSTUDY_SKIP_VERIFY=1:跳过 $3 完整性校验(用户显式自担风险)"
    return 0
  fi
  local exp got
  exp=$(gh_asset_sha256 "$2")
  if [ -z "$exp" ]; then
    warn "$3 的 sha256 校验源不可达(.sha256 sidecar 拿不到),拒装防篡改;稍后重跑,或自担风险:LOOKATSTUDY_SKIP_VERIFY=1 bash 本脚本"
    return 1
  fi
  got=$(sha256_of "$1")
  if [ "$got" != "$exp" ]; then
    warn "$3 sha256 不匹配(期望 ${exp:0:12}…实际 ${got:0:12}…),已拒装(下载损坏或被篡改)"
    return 1
  fi
  ok "$3 sha256 校验通过"
}

info() { printf '\033[1m[*]\033[0m %s\n' "$*"; }
ok()   { printf '\033[38;2;0;229;204m[✓]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[!]\033[0m %s\n' "$*"; }

# ── Termux 环境守卫 ──────────────────────────────────────────
[ -d /data/data/com.termux ] || { echo "此脚本必须在 Termux 里运行。"; exit 1; }

is_cn() {
  case "$(getprop persist.sys.timezone 2>/dev/null || echo "")" in
    Asia/Shanghai|Asia/Chongqing|Asia/Harbin|Asia/Urumqi|Asia/Kashgar|PRC|CTT) return 0 ;;
  esac
  return 1
}

have() { command -v "$1" >/dev/null 2>&1; }

node_major() {
  node --version 2>/dev/null | sed 's/^v//' | cut -d. -f1 || echo 0
}

serve_pid() { pgrep -f "server.cjs --port $PORT" 2>/dev/null || true; }

refresh_url_file() {
  # serve-token 首启落盘后长期复用;url.txt 给「显示访问链接」命令用
  if [ -f "$DATA_DIR/serve-token" ]; then
    echo "http://127.0.0.1:$PORT/?token=$(cat "$DATA_DIR/serve-token")" > "$APP_DIR/url.txt"
    cat "$APP_DIR/url.txt"
  fi
}

start_service() {
  # pkill 无匹配返回非零,set -e 下会误杀脚本 —— 必须挂 || true(KaijiBot 踩坑)
  pkill -f "server.cjs --port $PORT" 2>/dev/null || true
  sleep 1
  termux-wake-lock 2>/dev/null || true
  # 语音引擎 .so 就位后由 $ORIGIN/LD_LIBRARY_PATH 双保险解析(路 3)
  export LD_LIBRARY_PATH="$APP_DIR/node_modules/sherpa-onnx-node${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  nohup node "$APP_DIR/server.cjs" --port "$PORT" --web "$APP_DIR/web" --data "$DATA_DIR" \
    >> "$APP_DIR/server.log" 2>&1 &
  sleep 3
  if [ -n "$(serve_pid)" ]; then
    ok "LookatStudy 已启动(端口 $PORT)"
    refresh_url_file
    info "浏览器打开上面的链接即可(带 token,只需这一次;之后直接开 Termux 或启动器即可)"
  else
    warn "服务可能没起来,查看日志: tail -20 $APP_DIR/server.log"
  fi
}

download_bundle() {
  mkdir -p "$APP_DIR"
  cd "$APP_DIR"
  info "下载便携包(约 5MB)..."
  # 主源:npm 镜像(npmmirror 同步 npm 发布,国内直连快;tgz 需剥 package/ 前缀)
  # meta 两行 = tarball URL + dist.integrity(sha512);下载后强校验,不过=换下一源
  local meta tb itg
  meta=$(npm_tarball lookatstudy-mobile)
  tb=$(printf '%s' "$meta" | sed -n 1p)
  itg=$(printf '%s' "$meta" | sed -n 2p)
  if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o mobile.tgz "$tb" \
     && verify_npm_tgz mobile.tgz "$itg"; then
    tar -xzf mobile.tgz --strip-components=1
    rm -f mobile.tgz
    ok "便携包就位(npm 镜像,sha512 校验通过): $APP_DIR"
    return 0
  fi
  rm -f mobile.tgz
  # 次选:npm 官方源(权威零滞后,接住镜像同步窗口)
  meta=$(npm_tarball_official lookatstudy-mobile)
  tb=$(printf '%s' "$meta" | sed -n 1p)
  itg=$(printf '%s' "$meta" | sed -n 2p)
  if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o mobile.tgz "$tb" \
     && verify_npm_tgz mobile.tgz "$itg"; then
    tar -xzf mobile.tgz --strip-components=1
    rm -f mobile.tgz
    ok "便携包就位(npm 官方源,sha512 校验通过): $APP_DIR"
    return 0
  fi
  rm -f mobile.tgz
  info "npm 源未命中,回退 GitHub 直连+代理链..."
  local dl_ok=0 p=""
  for p in "${DL_PREFIXES[@]}"; do
    if curl -fL --connect-timeout 10 --retry 2 -o ls.zip "${p}${GH_ASSET}"; then
      dl_ok=1
      break
    fi
    info "${p:-GitHub 直连}失败,尝试下一个下载源..."
  done
  if [ "$dl_ok" != 1 ]; then
    echo "下载失败。请手动下载 $GH_ASSET 放到 $APP_DIR/ls.zip 后重跑本脚本。"
    exit 1
  fi
  verify_gh_download ls.zip lookatstudy-mobile.zip "便携包" || { rm -f ls.zip; exit 1; }
  unzip -o ls.zip
  rm -f ls.zip
  ok "便携包就位: $APP_DIR"
}

install_voice() {
  mkdir -p "$APP_DIR/node_modules"
  info "下载 Termux 语音引擎包(约 12MB)..."
  # 主源:npm 镜像(tgz 剥 package/ 前缀,解出 sherpa-onnx-node/ 目录)
  local meta tb itg
  meta=$(npm_tarball lookatstudy-termux-voice)
  tb=$(printf '%s' "$meta" | sed -n 1p)
  itg=$(printf '%s' "$meta" | sed -n 2p)
  if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o voice.tgz "$tb" \
     && verify_npm_tgz voice.tgz "$itg"; then
    tar -xzf voice.tgz --strip-components=1 -C "$APP_DIR/node_modules"
    rm -f voice.tgz
    ok "语音引擎就位(npm 镜像,sha512 校验通过): $APP_DIR/node_modules/sherpa-onnx-node"
    info "语音模型在应用内按需下载(设置 → 语音能力):朗读本地档约 430MB;听写建议云档(Groq/Azure),本地 Whisper 约 360MB~1GB"
    info "装完模型重启服务生效: bash ~/lookatstudy/start.sh"
    return 0
  fi
  rm -f voice.tgz
  # 次选:npm 官方源(权威零滞后,接住镜像同步窗口)
  meta=$(npm_tarball_official lookatstudy-termux-voice)
  tb=$(printf '%s' "$meta" | sed -n 1p)
  itg=$(printf '%s' "$meta" | sed -n 2p)
  if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o voice.tgz "$tb" \
     && verify_npm_tgz voice.tgz "$itg"; then
    tar -xzf voice.tgz --strip-components=1 -C "$APP_DIR/node_modules"
    rm -f voice.tgz
    ok "语音引擎就位(npm 官方源,sha512 校验通过): $APP_DIR/node_modules/sherpa-onnx-node"
    return 0
  fi
  rm -f voice.tgz
  info "npm 源未命中,回退 GitHub 直连+代理链..."
  local dl_ok=0 p=""
  for p in "${DL_PREFIXES[@]}"; do
    if curl -fL --connect-timeout 10 --retry 2 -o voice.tar.gz "${p}${GH_VOICE}"; then
      dl_ok=1
      break
    fi
    info "${p:-GitHub 直连}失败,尝试下一个下载源..."
  done
  if [ "$dl_ok" != 1 ]; then
    echo "语音引擎包下载失败(可稍后重跑本脚本,或跳过语音功能)。"
    rm -f voice.tar.gz
    return 1
  fi
  verify_gh_download voice.tar.gz lookatstudy-termux-voice.tar.gz "语音引擎包" || { rm -f voice.tar.gz; return 1; }
  tar -xzf voice.tar.gz -C "$APP_DIR/node_modules"
  rm -f voice.tar.gz
  ok "语音引擎就位: $APP_DIR/node_modules/sherpa-onnx-node"
  info "语音模型(朗读约 430MB + 听写约 200MB)在应用内下载: 设置 → 语音能力"
  info "装完模型重启服务生效: bash ~/lookatstudy/start.sh"
}

# ── 1. 中国时区 → TUNA apt 镜像(默认源在中国极慢/不可达) ─────
# 用 apt-get 而非 pkg:pkg 包装器每次跑 select_mirror 全球测速 60+ 镜像,更慢
if is_cn; then
  echo "deb https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main/ stable main" \
    > "$PREFIX/etc/apt/sources.list"
  info "检测到中国时区,apt 源切换到 TUNA 镜像"
else
  info "非中国时区,保持 Termux 默认源"
fi

# ── 2. 升级 + 依赖 ───────────────────────────────────────────
# 全新 Termux 不先 upgrade 直接装 Node 会 OpenSSL 链接错误(KaijiBot 实测 CRITICAL 坑)
# full-upgrade 而非 upgrade:依赖剧变时 upgrade 保守跳过,半升级的 libcurl/libssl
# 符号断裂(CANNOT LINK SSL_set_quic_tls_early_data_enabled)只有 full 拉得齐
export DEBIAN_FRONTEND=noninteractive
APT_OPTS="-y -o Dpkg::Options::=--force-confold"

# 活性守门(2026-11-01 对抗审查):断裂若深入 libcurl 共享库层,链接 libcurl 的 apt
# 自己也会 CANNOT LINK——镜像切换/升级命令全是死路。此时不让下面两行 || true 把死讯
# 吞成稍后「node 装不上」的远端谜语,当场诚实报错给出口(检查放行 stderr,断裂原文可见)。
if ! apt-get --version >/dev/null 2>&1; then
  warn "apt 自身已断裂(libcurl/libssl 半升级,CANNOT LINK EXECUTABLE \"apt\")——镜像与升级命令此刻都跑不动,自动修复无门。"
  warn "  出口 A(无重要数据,最快):Android 设置 → 应用 → Termux → 清除数据/卸载重装,再跑新安装命令(新版不再升级预装 curl,不会复发)"
  warn "  出口 B(保数据,进阶):wget/dpkg 不链接 libcurl 仍可用,从镜像 pool 手动下载 libssl/libcurl/curl 的 .deb 后 dpkg -i 拉齐"
  exit 1
fi
# curl 断而 apt 活:强制 TUNA 源(不看时区,与一行命令的修复分支同款——默认源在不稳
# 网络下正是半升级的温床),让下面的 full-upgrade 把断裂拉齐
if ! curl --version >/dev/null 2>&1; then
  warn "curl 已断裂(CANNOT LINK),强制 TUNA 源走 full-upgrade 修复..."
  mkdir -p "$PREFIX/etc/apt"
  echo "deb https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main/ stable main" \
    > "$PREFIX/etc/apt/sources.list"
fi

info "升级 Termux 基础包(首次可能需要几分钟)..."
apt-get update $APT_OPTS || true
apt-get full-upgrade $APT_OPTS || true
# 修复后续验:curl 起不来就别往下走(下载链全依赖 curl)。直接重跑安装命令可让
# full-upgrade 续拉中断的升级;仍不行 = 断裂比 apt 更深,走上面守门给过的出口。
if ! curl --version >/dev/null 2>&1; then
  warn "修复尝试后 curl 仍断裂——先直接重跑一次安装命令让 full-upgrade 续拉;"
  warn "  仍失败按 README「手机上也能跑」节的终端出口处理(重装 Termux 或 wget + .deb + dpkg -i)"
  exit 1
fi

info "安装 Node.js 与工具(已装的跳过)..."
have node || apt-get install $APT_OPTS nodejs-lts
have curl || apt-get install $APT_OPTS curl
have unzip || apt-get install $APT_OPTS unzip

MAJOR="$(node_major)"
if [ "${MAJOR:-0}" -lt 20 ]; then
  info "Node v${MAJOR} 过旧,升级 nodejs-lts..."
  apt-get install $APT_OPTS nodejs-lts
  MAJOR="$(node_major)"
  if [ "${MAJOR:-0}" -lt 20 ]; then
    echo "Node >= 20 安装失败,请手动执行: pkg install nodejs-lts"
    exit 1
  fi
fi
ok "Node v${MAJOR}(要求 >= 20)"

# ── 3. 便携包(已存在则跳过,更新走 update.sh) ────────────────
if [ -f "$APP_DIR/server.cjs" ]; then
  ok "便携包已存在(更新请运行: bash ~/lookatstudy/update.sh)"
else
  download_bundle
fi

# ── 4. 常用命令脚本 ──────────────────────────────────────────
cat > "$APP_DIR/start.sh" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
# 启动 LookatStudy(前台输出状态,服务本体后台常驻)
set -u
PORT="${PORT}"
APP_DIR="${APP_DIR}"
termux-wake-lock 2>/dev/null
pkill -f "server.cjs --port \$PORT" 2>/dev/null; sleep 1
export LD_LIBRARY_PATH="\$APP_DIR/node_modules/sherpa-onnx-node\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
nohup node "\$APP_DIR/server.cjs" --port "\$PORT" --web "\$APP_DIR/web" --data "${DATA_DIR}" >> "\$APP_DIR/server.log" 2>&1 &
sleep 3
if pgrep -f "server.cjs --port \$PORT" >/dev/null 2>&1; then
  echo "[✓] 已启动(端口 \$PORT)"
  [ -f "${DATA_DIR}/serve-token" ] && echo "http://127.0.0.1:\$PORT/?token=\$(cat ${DATA_DIR}/serve-token)" | tee "\$APP_DIR/url.txt"
else
  echo "[!] 没起来,看日志: tail -20 \$APP_DIR/server.log"
fi
EOS

cat > "$APP_DIR/stop.sh" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
# 停止 LookatStudy
pkill -f "server.cjs --port ${PORT}" 2>/dev/null && echo "[✓] 已停止" || echo "服务本来就没在运行"
termux-wake-unlock 2>/dev/null
exit 0
EOS

cat > "$APP_DIR/status.sh" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
# 状态 + 访问链接
PORT="${PORT}"
if pgrep -f "server.cjs --port \$PORT" >/dev/null 2>&1; then
  echo "[✓] 运行中(端口 \$PORT,PID \$(pgrep -f "server.cjs --port \$PORT" | tr '\n' ' '))"
  code=\$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:\$PORT/" 2>/dev/null || echo 000)
  echo "    HTTP \$code"
else
  echo "[✗] 未运行。启动: bash ~/lookatstudy/start.sh"
fi
[ -f "${DATA_DIR}/serve-token" ] && echo "访问链接: http://127.0.0.1:\$PORT/?token=\$(cat ${DATA_DIR}/serve-token)"
exit 0
EOS

# update.sh 与安装器同一条下载链(npmmirror+滞后守卫 → npm 官方 → GitHub 直连 → gh 代理):
# 头部三行配置用 printf %q 烤入;函数体放引号 heredoc —— 零转义、与上面定义逐字同源,
# 改链时两处一起改(verify-termux-voice T7 守链序与两份同步)。
{
  printf '#!/data/data/com.termux/files/usr/bin/bash\n'
  printf 'set -euo pipefail\n'
  printf 'APP_DIR=%q PORT=%q GH_ASSET=%q GH_RELEASE=%q\n' "$APP_DIR" "$PORT" "$GH_ASSET" "$GH_RELEASE"
  printf 'DL_PREFIXES=("" "https://gh-proxy.com/" "https://ghproxy.net/" "https://ghfast.top/")\n\n'
  cat <<'UPDATE_EOF'
# 更新便携包并重启(下载链与 install-termux.sh 同源:npmmirror+滞后守卫 → npm 官方 → GitHub 直连 → gh 代理)
info() { printf '\033[1m[*]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[!]\033[0m %s\n' "$*"; }
ok()   { printf '\033[38;2;0,229,204m[✓]\033[0m %s\n' "$*"; }

# ↓↓ 完整性校验四件(与 install-termux.sh 逐字同源)↓↓
sha256_of() { sha256sum < "$1" 2>/dev/null | awk '{print $1}' || true; }
verify_npm_tgz() { # <file> <integrity>
  if [ "${LOOKATSTUDY_SKIP_VERIFY:-0}" = "1" ]; then
    info "LOOKATSTUDY_SKIP_VERIFY=1:跳过 npm 包完整性校验(用户显式自担风险)"
    return 0
  fi
  [ -n "$2" ] || { warn "registry 元数据缺 integrity,视为不可信"; return 1; }
  local got
  got=$(node -e "const c=require('crypto'),f=require('fs');process.stdout.write('sha512-'+c.createHash('sha512').update(f.readFileSync(process.argv[1])).digest('base64'))" "$1" 2>/dev/null || true)
  if [ -n "$got" ] && [ "$got" = "$2" ]; then return 0; fi
  warn "npm 包 sha512 完整性校验失败(下载损坏或镜像被篡改),换下一源"
  return 1
}
gh_asset_sha256() { # <asset-filename>
  local p raw sum
  for p in "${DL_PREFIXES[@]}"; do
    raw=$(curl -sfL --connect-timeout 8 --max-time 20 "${p}${GH_RELEASE}/$1.sha256" 2>/dev/null || true)
    sum=$(printf '%s' "$raw" | tr -d ' \r\n' | tr 'A-F' 'a-f')
    case "$sum" in
      ''|*[!0-9a-f]*) ;;
      *) printf '%s' "$sum"; return 0 ;;
    esac
  done
  return 0
}
verify_gh_download() { # <file> <asset-filename> <label>
  if [ "${LOOKATSTUDY_SKIP_VERIFY:-0}" = "1" ]; then
    info "LOOKATSTUDY_SKIP_VERIFY=1:跳过 $3 完整性校验(用户显式自担风险)"
    return 0
  fi
  local exp got
  exp=$(gh_asset_sha256 "$2")
  if [ -z "$exp" ]; then
    warn "$3 的 sha256 校验源不可达(.sha256 sidecar 拿不到),拒装防篡改;稍后重跑,或自担风险:LOOKATSTUDY_SKIP_VERIFY=1 bash 本脚本"
    return 1
  fi
  got=$(sha256_of "$1")
  if [ "$got" != "$exp" ]; then
    warn "$3 sha256 不匹配(期望 ${exp:0:12}…实际 ${got:0:12}…),已拒装(下载损坏或被篡改)"
    return 1
  fi
  ok "$3 sha256 校验通过"
}
# ↑↑ 完整性校验四件结束 ↑↑

# ↓↓ 与 install-termux.sh 逐字同源的四个函数(契约:恒 exit 0,空输出=未命中)↓↓
npm_tarball() {
  local json ver gh
  json=$(curl -sfL --connect-timeout 8 --max-time 20 "https://registry.npmmirror.com/$1/latest" || true)
  [ -n "$json" ] || return 0
  ver=$(printf '%s' "$json" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')
  if [ -n "$ver" ]; then
    gh=$(gh_latest_version)
    if [ -n "$gh" ] && ! ver_ge "$ver" "$gh"; then
      info "npm 镜像同步滞后(镜像 v${ver} < GitHub v${gh}),换 npm 官方源…"
      return 0
    fi
  fi
  printf '%s\n%s\n' \
    "$(printf '%s' "$json" | sed -n 's/.*"tarball":"\([^"]*\)".*/\1/p')" \
    "$(printf '%s' "$json" | sed -n 's/.*"integrity":"\([^"]*\)".*/\1/p')"
}
npm_tarball_official() {
  local json
  json=$(curl -sfL --connect-timeout 8 --max-time 20 "https://registry.npmjs.org/$1/latest" || true)
  printf '%s\n%s\n' \
    "$(printf '%s' "$json" | sed -n 's/.*"tarball":"\([^"]*\)".*/\1/p')" \
    "$(printf '%s' "$json" | sed -n 's/.*"integrity":"\([^"]*\)".*/\1/p')"
}
gh_latest_version() {
  local final
  final=$(curl -sIL --connect-timeout 8 --max-time 20 -o /dev/null -w '%{url_effective}' \
    "https://github.com/Kaiji-Z/LookatStudy/releases/latest/download/probe" 2>/dev/null || true)
  printf '%s' "$final" | sed -n 's#.*/download/v\([0-9][0-9.]*\)/.*#\1#p'
}
ver_ge() {
  local a b
  a=$(printf '%s' "$1" | tr -d 'v' | awk -F. '{printf "%02d%02d%02d", $1, $2, $3}')
  b=$(printf '%s' "$2" | tr -d 'v' | awk -F. '{printf "%02d%02d%02d", $1, $2, $3}')
  [ -n "$a" ] && [ -n "$b" ] && [ "$a" -ge "$b" ] 2>/dev/null
}
# ↑↑ 同源函数区结束 ↑↑

cd "$APP_DIR"
echo "==> 停止旧服务..."
pkill -f "server.cjs --port $PORT" 2>/dev/null || true
sleep 1
echo "==> 下载最新便携包..."
src=""
meta=$(npm_tarball lookatstudy-mobile)
tb=$(printf '%s' "$meta" | sed -n 1p)
itg=$(printf '%s' "$meta" | sed -n 2p)
if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o mobile.tgz "$tb" \
   && verify_npm_tgz mobile.tgz "$itg"; then
  src="npm 镜像"
else
  rm -f mobile.tgz
  meta=$(npm_tarball_official lookatstudy-mobile)
  tb=$(printf '%s' "$meta" | sed -n 1p)
  itg=$(printf '%s' "$meta" | sed -n 2p)
  if [ -n "$tb" ] && curl -fL --connect-timeout 10 --retry 2 -o mobile.tgz "$tb" \
     && verify_npm_tgz mobile.tgz "$itg"; then
    src="npm 官方源"
  fi
  rm -f mobile.tgz
fi
if [ -n "$src" ]; then
  tar -xzf mobile.tgz --strip-components=1 && rm -f mobile.tgz
  echo "[✓] 已更新($src)"
else
  dl_ok=0
  for p in "" "https://gh-proxy.com/" "https://ghproxy.net/" "https://ghfast.top/"; do
    if curl -fL --connect-timeout 10 --retry 2 -o ls.zip "${p}${GH_ASSET}"; then dl_ok=1; break; fi
    echo "    ${p:-GitHub 直连}失败,换下一个源..."
  done
  [ "$dl_ok" = 1 ] || { echo "下载失败,保持原版本。"; exit 1; }
  verify_gh_download ls.zip lookatstudy-mobile.zip "便携包" || { rm -f ls.zip; echo "校验失败,保持原版本。"; exit 1; }
  unzip -o ls.zip && rm -f ls.zip
fi
echo "==> 重启..."
exec bash "$APP_DIR/start.sh"
UPDATE_EOF
} > "$APP_DIR/update.sh"

chmod 755 "$APP_DIR"/{start,stop,status,update}.sh
ok "常用脚本就位: ~/lookatstudy/{start,stop,status,update}.sh"

# ── 5. 自启双保险:Termux:Boot(开机)+ .bashrc(开 Termux 即拉起) ──
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/start-lookatstudy.sh" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock 2>/dev/null
LD_LIBRARY_PATH="${APP_DIR}/node_modules/sherpa-onnx-node:${LD_LIBRARY_PATH:-}" nohup node ${APP_DIR}/server.cjs --port ${PORT} --web ${APP_DIR}/web --data ${DATA_DIR} >> ${APP_DIR}/server.log 2>&1 &
EOS
chmod 755 "$HOME/.termux/boot/start-lookatstudy.sh"

BASHRC_MARKER="# >>> lookatstudy autostart >>>"
if ! grep -q "$BASHRC_MARKER" "$HOME/.bashrc" 2>/dev/null; then
  cat >> "$HOME/.bashrc" <<EOS
${BASHRC_MARKER}
if ! pgrep -f "server.cjs --port ${PORT}" >/dev/null 2>&1; then
  termux-wake-lock 2>/dev/null
  LD_LIBRARY_PATH="${APP_DIR}/node_modules/sherpa-onnx-node:${LD_LIBRARY_PATH:-}" nohup node ${APP_DIR}/server.cjs --port ${PORT} --web ${APP_DIR}/web --data ${DATA_DIR} >> ${APP_DIR}/server.log 2>&1 &
  echo "LookatStudy 已自动启动 (http://127.0.0.1:${PORT})"
fi
# <<< lookatstudy autostart <<<
EOS
  ok ".bashrc 自启已配置(以后打开 Termux = 服务自动拉起)"
else
  ok ".bashrc 自启已存在"
fi

if pm list packages 2>/dev/null | grep -q "com.termux.boot"; then
  ok "Termux:Boot 已安装(手机重启后会自动启动)"
else
  warn "未装 Termux:Boot —— 手机重启后不会自动启动(打开 Termux 才会启动)。"
  warn "安装(可选): https://f-droid.org/packages/com.termux.boot/ 装完打开一次授权"
fi

# ── 6. 电池优化:自动弹系统白名单对话框 + 按厂商给手动路径 ────
# 注意:上面这个系统弹窗只是 AOSP 层的第一步,不是全部——各品牌还有自己的后台管理
# (vivo「后台高耗电」、华为「应用启动」、小米「省电策略」等),真机实测 AOSP 白名单
# 照样拦不住冻结。不放行的后果:切走(回桌面/锁屏)后服务被系统冻结,网页打不开、
# 点了没反应;切回 Termux 点一下屏幕能临时唤醒,彻底解决靠下面的厂商开关。
am start -a android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS -d package:com.termux >/dev/null 2>&1 \
  && ok "已打开电池优化设置,请点「允许」(这只是第一步,厂商开关见下行)" \
  || warn "无法自动打开电池设置,请按下面厂商指引手动设置"

case "$(getprop ro.product.manufacturer 2>/dev/null | tr '[:upper:]' '[:lower:]')" in
  xiaomi|redmi)
    echo "    设置 → 应用管理 → Termux → 省电策略 → 无限制;并给 Termux 开自启动权限"
    ;;
  samsung)
    echo "    设置 → 应用程序 → Termux → 电池 → 不受限制;关闭「使未使用的应用进入休眠」"
    ;;
  huawei|honor)
    echo "    设置 → 电池 → 应用启动管理 → Termux → 手动管理,三个开关全开"
    ;;
  vivo)
    echo "    i 管家 → 应用管理 → 自启动 → 允许 Termux;后台高耗电允许 Termux"
    ;;
  oppo|oneplus|realme)
    echo "    设置 → 电池 → Termux → 允许自启动与后台运行"
    ;;
  *)
    echo "    设置 → 应用 → Termux → 电池 → 不受限制/不优化"
    ;;
esac

# ── 6.5 语音引擎(Termux 专属交叉编译包,默认安装) ────────────
# 引擎包 ~12MB 一次到位(相对 Node+系统升级的体量可忽略;语音朗读/听写默认能力)。
# 全程零交互:失败不阻断安装(朗读在线档/听写云档不依赖本地引擎),重跑安装命令即补装。
# 兼容旧写法:--voice 参数仍被接受(现为默认,传不传一样)。
install_voice || true

# ── 7. 启动 + 打印访问链接 ───────────────────────────────────
info "启动 LookatStudy..."
start_service
ok "完成。日常使用:打开启动器点「打开 LookatStudy」,或浏览器访问 http://127.0.0.1:$PORT"
echo ''
info '语音朗读/语音输入(v0.12):桌面端功能。Termux 是 bionic libc,sherpa-onnx 原生引擎暂无'
info '预编译包,手机端自动优雅降级(界面不显示语音入口或提示平台不支持),不影响其他功能。' 
