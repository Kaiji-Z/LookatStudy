/**
 * MermaidArtifact —— Mermaid 图产物,真渲染版(v0.2.1)。
 *
 * 改动:从"只显示代码 + 外链"升级为 dynamic import mermaid 真渲染 SVG。
 * ~500KB 的 mermaid 只在产生 diagram 产物时才加载,首屏不增加。
 *
 * 渲染流程:
 *   1. useEffect 里 loadMermaid() + renderMermaid(id, code) → 拿 SVG
 *   2. 成功 → dangerouslySetInnerHTML 显示 SVG(可缩放 + 滚动查看)
 *   3. 失败 → fallback 显示源码(可复制到 mermaid.live)
 *
 * 交互:缩放(+/- 按钮 + Ctrl+滚轮)+ 可滚动视口(内容大时双向滚动,不限死高度)
 * 默认缩放 = 适屏(ui-polish 批次 3b):图比渲染区宽就缩到刚好放得下(lib/diagram-fit.ts),
 * 此前一律 100%,宽图被裁要先横向滚动才看得全;重置回适屏。
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Workflow, AlertTriangle, Maximize2 } from "lucide-react";
import { useLang } from "../../lib/i18n.js";
import { renderMermaid } from "../../lib/lazy-mermaid.js";
import { fitGeometry } from "../../lib/diagram-fit.js";
import { classicScrollbarWidth } from "../../lib/scrollbar-width.js";
import { DiagramViewerModal } from "./DiagramViewerModal.js";
import { CanvasStage } from "../CanvasStage.js";

interface MermaidData {
  artifactType: "diagram";
  title: string;
  diagramType: "flowchart" | "sequence" | "state";
  mermaid: string;
  /** harness 可能注入的修复警告 */
  warnings?: string[];
}

type RenderState =
  | { status: "loading" }
  | { status: "rendered"; svg: string }
  | { status: "error"; message: string };

/** 轻量 djb2 哈希(修复缓存键用,不需要密码学强度) */
function simpleHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.2;

export function MermaidArtifact({ data, variant = "card" }: { data: unknown; variant?: "card" | "canvas" }) {
  const d = data as MermaidData;
  const t = useLang();
  const TYPE_LABELS: Record<string, string> = {
    flowchart: t("artifact.diagram.flowchart"),
    sequence: t("artifact.diagram.sequence"),
    state: t("artifact.diagram.state"),
  };
  // useId 保证 SSR-safe 唯一 id,mermaid v11 需要它作为内部 dom 节点 id
  const reactId = useId().replace(/[:]/g, "_");
  const [state, setState] = useState<RenderState>({ status: "loading" });
  // 当前生效的 mermaid(初值=原始;会话缓存里有本图的修复稿则直接用,免重复调 LLM)
  const [code, setCode] = useState<string>(() => {
    try {
      return sessionStorage.getItem(`mmdfix:${d.mermaid.length}:${simpleHash(d.mermaid)}`) ?? d.mermaid;
    } catch {
      return d.mermaid;
    }
  });
  // 修复循环(archify 思想):parse 失败 → 带错误回主进程 LLM 定点修(1 轮封顶,
  // 只对**原始**代码触发,防"修复稿再失败→再修"的乒乓;修复稿失败走源码 fallback)。
  const [repairAttempted, setRepairAttempted] = useState(false);
  const [repairing, setRepairing] = useState(false);
  // 主题切换 nonce:lazy-mermaid 只清自己的初始化缓存,已渲染的 SVG 不会自己换色
  // —— 这里监听 theme-changed 重跑下方渲染路径,让在场的图卡跟着主题变色。
  const [themeNonce, setThemeNonce] = useState(0);
  useEffect(() => {
    const onTheme = () => setThemeNonce((n) => n + 1);
    window.addEventListener("theme-changed", onTheme);
    return () => window.removeEventListener("theme-changed", onTheme);
  }, []);
  // 渲染后测量到的 svg 实际尺寸(用于撑开滚动区,让 scale 后能滚动看到全部)
  const [svgSize, setSvgSize] = useState<{ width: number; height: number } | null>(null);
  // 缩放等级:null = 适屏(默认:图比渲染区宽就缩到刚好放得下,渲染区变宽变窄跟着变);
  // 数字 = 用户手动定的(按钮 / Ctrl+滚轮)。> 1 放大看细节
  const [zoom, setZoom] = useState<number | null>(null);
  // 适屏要用的渲染区几何:没有竖滚动条时的可用宽度(不含边框与内边距)/ 经典滚动条宽度 / 内容限高。
  // 拖栏宽、切档位、改字号都会变,ResizeObserver 跟随。
  const [area, setArea] = useState<{ fullWidth: number; scrollbarWidth: number; maxScrollHeight: number } | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const px = (a: string, b: string) => (parseFloat(a) || 0) + (parseFloat(b) || 0);
    const measure = () => {
      const cs = getComputedStyle(el);
      const next = {
        // 量外盒再扣边框与内边距,不量 clientWidth:它随竖滚动条出没变,拿它定缩放会和内容宽高
        // 互相反馈(又宽又高的图在一条窄带里逐帧翻转,见 lib/diagram-fit.ts fitGeometry)
        fullWidth: el.getBoundingClientRect().width - px(cs.borderLeftWidth, cs.borderRightWidth) - px(cs.paddingLeft, cs.paddingRight),
        scrollbarWidth: classicScrollbarWidth(),
        maxScrollHeight: cs.maxHeight === "none" ? Infinity : parseFloat(cs.maxHeight) - px(cs.paddingTop, cs.paddingBottom),
      };
      setArea((prev) => (
        prev && prev.fullWidth === next.fullWidth && prev.scrollbarWidth === next.scrollbarWidth && prev.maxScrollHeight === next.maxScrollHeight ? prev : next
      ));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el, { box: "border-box" });
    return () => ro.disconnect();
  }, []);
  /* 手势分界(v0.11):内联区只留原生滚动(不再 pinch-zoom 放行浏览器页面缩放,也去掉了
     旧 useDragPan —— 它在 mousedown 里 preventDefault,Chromium 触屏 tap 的合成
     mousedown 被取消会吞掉后续 click,导致"点图开弹窗"在手机上永远不触发)。
     v0.12:全屏弹窗改用 CanvasStage(纯 transform 画布,锚定手势中点)。 */
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    setSvgSize(null); // 新图重置尺寸,重新测量
    renderMermaid(`mmd-${reactId}`, code)
      .then((svg) => {
        if (!cancelled) {
          setState({ status: "rendered", svg });
          // 修复稿渲染成功才落缓存(只缓存被证实可渲染的,坏稿不进缓存)
          if (code !== d.mermaid) {
            try {
              sessionStorage.setItem(`mmdfix:${d.mermaid.length}:${simpleHash(d.mermaid)}`, code);
            } catch { /* 缓存失败不影响显示 */ }
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          // 打印完整错误到渲染器 console(便于调试 CSP/DOM/import 问题)
          console.error("[MermaidArtifact] render failed:", err);
          setState({
            status: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, reactId, themeNonce, d.mermaid]);

  // 失败 → 自动修复(仅原始代码、仅一轮;主进程 LLM 失败/无模型都静默守 fallback)
  useEffect(() => {
    if (state.status !== "error" || repairAttempted) return;
    setRepairAttempted(true);
    if (code !== d.mermaid) return; // 修复稿再失败:不再循环,走源码 fallback

    if (!window.api?.repairMermaidDiagram) return;
    setRepairing(true);
    window.api
      .repairMermaidDiagram({ mermaid: code, errorMessage: state.message, diagramType: d.diagramType })
      .then((res) => {
        if (res.ok && res.mermaid.trim()) setCode(res.mermaid);
      })
      .catch(() => { /* 修复失败保持 error 态 */ })
      .finally(() => setRepairing(false));
  }, [state, repairAttempted, code, d.mermaid, d.diagramType]);

  const liveUrl = `https://mermaid.live/edit#${encodeURIComponent(code)}`;

  // 生效缩放:用户没手动定过就是适屏值
  const fit = svgSize && area
    ? fitGeometry({ svgWidth: svgSize.width, svgHeight: svgSize.height, ...area }).zoom
    : 1;
  const effZoom = zoom ?? fit;
  // 缩小的下限:手动缩放不必低于 MIN_ZOOM;适屏值本身更小时以适屏值为底
  const minZoom = Math.min(MIN_ZOOM, fit);
  const fitRef = useRef(1);
  const effRef = useRef(1);
  fitRef.current = fit;
  effRef.current = effZoom;
  const stepZoom = useCallback((delta: number) => {
    setZoom((z) => {
      const floor = Math.min(MIN_ZOOM, fitRef.current);
      return Math.min(MAX_ZOOM, Math.max(floor, +((z ?? fitRef.current) + delta).toFixed(2)));
    });
  }, []);
  const zoomIn = useCallback(() => stepZoom(ZOOM_STEP), [stepZoom]);
  const zoomOut = useCallback(() => stepZoom(-ZOOM_STEP), [stepZoom]);
  // 重置 = 回到适屏(撤销手动缩放)
  const zoomReset = useCallback(() => setZoom(null), []);

  // Ctrl + 滚轮缩放(不干扰普通页面滚动)
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    stepZoom(e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP);
  }, [stepZoom]);

  /** 裸 svg(自然尺寸,无缩放):内联经外层 scale 包裹;canvas 变体直接给 CanvasStage。 */
  const svgBody =
    state.status === "rendered" ? (
      <div
        ref={(el) => {
          // 渲染后测量 svg 实际尺寸(只测一次,存 state 触发重渲染撑开外层)
          if (el && !svgSize) {
            const svgEl = el.querySelector("svg");
            if (svgEl) {
              const bbox = svgEl.getBoundingClientRect();
              // 用 viewBox 优先(更准),fallback 到 bbox
              const vb = svgEl.viewBox?.baseVal;
              const w = vb && vb.width ? vb.width : bbox.width;
              const h = vb && vb.height ? vb.height : bbox.height;
              if (w > 0 && h > 0) setSvgSize({ width: w, height: h });
            }
          }
        }}
        style={{ width: svgSize?.width ?? undefined, height: svgSize?.height ?? undefined }}
        // SVG 是 mermaid 渲染产物(纯图形 + 文本),无脚本;CSP style-src 'unsafe-inline' 已允许
        dangerouslySetInnerHTML={{ __html: state.svg }}
        data-testid="mermaid-svg"
      />
    ) : null;

  if (variant === "canvas") {
    return <div data-testid="mermaid-canvas-content">{svgBody}</div>;
  }

  return (
    <div className="surface-card p-4" data-testid="artifact-mermaid">
      <div className="flex items-center justify-between mb-3 gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Workflow className="w-4 h-4 text-ink-muted shrink-0" />
          <h3 className="text-body font-bold text-ink truncate">
            {d.title}
          </h3>
          <span className="text-caption font-bold px-1.5 py-0.5 rounded bg-accent/15 text-accent shrink-0">
            {TYPE_LABELS[d.diagramType] ?? d.diagramType}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0" data-testid="mermaid-toolbar">
        {/* 缩放控制(仅渲染成功时显示)。四个工具钮带可见边框,命中区只走伪元素外扩(.touch-hit)——
            盒子长到 44 等于看得见的放大;粗指针下由 index.css 把间距拉到 20px,外扩的命中区互不相压 */}
        {state.status === "rendered" && (
          <div className="flex items-center gap-1" data-testid="mermaid-zoom-controls">
            <button
              onClick={zoomOut}
              disabled={effZoom <= minZoom}
              className="touch-hit w-6 h-6 rounded border border-[var(--border)] text-ink-muted hover:bg-surface-3 disabled:opacity-30 text-label font-bold flex items-center justify-center"
              title={t("artifact.zoomOut")}
              data-testid="mermaid-zoom-out"
            >
              −
            </button>
            <button
              onClick={zoomReset}
              className="touch-hit px-1.5 h-6 rounded border border-[var(--border)] text-ink-muted hover:bg-surface-3 text-caption font-bold tabular-nums"
              title={t("artifact.mermaid.fit")}
              data-testid="mermaid-zoom-reset"
            >
              {Math.round(effZoom * 100)}%
            </button>
            <button
              onClick={zoomIn}
              disabled={effZoom >= MAX_ZOOM}
              className="touch-hit w-6 h-6 rounded border border-[var(--border)] text-ink-muted hover:bg-surface-3 disabled:opacity-30 text-label font-bold flex items-center justify-center"
              title={t("artifact.zoomIn")}
              data-testid="mermaid-zoom-in"
            >
              +
            </button>
          </div>
        )}
        {/* 全屏查看:弹窗里单指拖/双指捏合(仅渲染成功时显示) */}
        {state.status === "rendered" && (
          <button
            onClick={() => setExpanded(true)}
            data-testid="mermaid-expand"
            aria-label={t("artifact.viewer.open")}
            data-tooltip={t("artifact.viewer.open")}
            className="touch-hit w-6 h-6 rounded border border-[var(--border)] text-ink-muted hover:bg-surface-3 flex items-center justify-center"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
        </div>
        <button
          onClick={() => window.open(liveUrl, "_blank")}
          className="touch-hit text-caption text-accent hover:underline font-bold shrink-0"
          data-testid="mermaid-open-live"
          title={t("artifact.mermaid.openLive")}
        >
          mermaid.live ↗
        </button>
      </div>

      {/* 渲染视口:不限死高度,内容按缩放后尺寸显示,溢出双向滚动。
          内联区不吃捏合手势(touchAction pan-x pan-y 只放行滚动;浏览器页面缩放已被
          viewport 禁掉)—— 手机点图面进弹窗操作手势。 */}
      <div
        ref={areaRef}
        onClick={() => { if (state.status === "rendered") setExpanded(true); }}
        onWheel={handleWheel}
        className="bg-surface-0/40 rounded-lg p-3 overflow-auto min-h-[120px] max-h-[500px] select-none"
        style={{ touchAction: "pan-x pan-y" }}
        data-testid="mermaid-render-area"
        data-zoom-mode={zoom == null ? "fit" : "manual"}
        data-noswipe="" /* 内联横向滚动与 T3 切栏滑动手势互斥:图上滑动不切栏 */
      >
        {state.status === "loading" && (
          <div className="flex items-center gap-2 text-body text-ink-muted my-8 justify-center" data-testid="mermaid-loading">
            <span className="typing-dot w-1.5 h-1.5 bg-accent rounded-full inline-block" />
            <span>{t("artifact.mermaid.rendering")}</span>
          </div>
        )}
        {state.status === "rendered" && (
          // 外层按「生效缩放」后的尺寸撑开滚动区(同 conceptmap 方案):有明确 width/height,margin auto 居中
          // 不会裁内容(inline-block 无明确尺寸会裁)。适屏时这个尺寸不超出渲染区,所以没有滚动条。
          <div
            style={{
              width: svgSize ? svgSize.width * effZoom : "auto",
              height: svgSize ? svgSize.height * effZoom : "auto",
              margin: "0 auto",
            }}
          >
            <div style={{ transform: `scale(${effZoom})`, transformOrigin: "top left" }}>
              {svgBody}
            </div>
          </div>
        )}
        {state.status === "error" && repairing && (
          <div className="flex items-center gap-2 text-body text-ink-muted my-8 justify-center" data-testid="mermaid-repairing">
            <span className="typing-dot w-1.5 h-1.5 bg-accent rounded-full inline-block" />
            <span>{t("artifact.mermaid.repairing")}</span>
          </div>
        )}
        {state.status === "error" && !repairing && (
          <div className="w-full text-center my-4" data-testid="mermaid-fallback">
            <div className="text-body text-warning mb-2 flex items-center justify-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t("artifact.mermaid.renderFailed")}</span>
            </div>
            <pre className="text-label bg-surface-1/60 rounded p-2 overflow-x-auto text-ink-muted font-mono text-left">
              {code}
            </pre>
            <div className="text-caption text-ink-muted mt-2">{t("artifact.mermaid.errorPrefix", { msg: state.message })}</div>
          </div>
        )}
      </div>

      {(state.status === "rendered") && (
        <div className="mt-1.5 text-caption text-ink-muted flex items-center gap-2">
          <span>{t("artifact.mermaid.hint")}</span>
        </div>
      )}

      {/* 全屏画布舞台:纯 transform pan/zoom(CanvasStage),Esc/背景/X 关闭 */}
      {expanded && state.status === "rendered" && (
        <DiagramViewerModal title={d.title} onClose={() => setExpanded(false)}>
          <div className="h-full w-full rounded-xl overflow-hidden bg-surface-0/60">
            <CanvasStage testid="mermaid-modal-stage">
              <MermaidArtifact data={data} variant="canvas" />
            </CanvasStage>
          </div>
        </DiagramViewerModal>
      )}

      {/* harness 修复警告 */}
      {d.warnings && d.warnings.length > 0 && (
        <div className="mt-2 text-caption text-warning flex items-start gap-1" data-testid="artifact-warnings">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{d.warnings.join("; ")}</span>
        </div>
      )}
    </div>
  );
}
