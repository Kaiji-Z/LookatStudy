/**
 * Toast —— 通知胶囊,居中于对话栏、落在顶部各行之下(位置由 lib/toast-anchor 纯函数定)。
 *
 * 严重度变体(success/error/warning/info/default)通过语义色图标传达,
 * 不用 border-left 色条(设计系统禁令:side-stripe)。rounded-full 胶囊形 +
 * shadow-elevated 悬浮感,从顶部滑入/滑出。
 *
 * 用法:
 *   const { show } = useToast();
 *   show("已归档", { severity: "info", action: { label: "撤销", onClick: undo }, duration: 5000 });
 *   show("保存失败", { severity: "error" });
 *   show("答对了!", { severity: "success" });
 *
 * 默认 duration 4000ms(undo 类 5000ms);error 类默认 6000ms(用户要时间看清)。
 * reduced-motion 全局降级(见 index.css @media block)。
 */
import { createContext, useContext, useState, useCallback, useLayoutEffect, type ReactNode } from "react";
import { X, CheckCircle2, AlertCircle, AlertTriangle, Info } from "lucide-react";
import { useLang } from "../lib/i18n.js";
import { toastAnchor, type AnchorRect, type ToastAnchor, type ToastAnchorInput } from "../lib/toast-anchor.js";

export type ToastSeverity = "default" | "success" | "error" | "warning" | "info";

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
  duration: number;
  severity: ToastSeverity;
  exiting: boolean; // 退场动画播放中
}

interface ShowOpts {
  action?: ToastAction;
  duration?: number;
  severity?: ToastSeverity;
}

interface ToastContextValue {
  show: (message: string, opts?: ShowOpts) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let toastIdCounter = 0;

// severity → 默认 duration(error 给更长时间) + 视觉 token class + icon
const SEVERITY_DEFAULT_DURATION: Record<ToastSeverity, number> = {
  default: 4000,
  success: 4000,
  info: 4000,
  warning: 5000,
  error: 6000,
};
const SEVERITY_ICON: Record<ToastSeverity, ReactNode> = {
  default: null,
  success: <CheckCircle2 className="w-4 h-4 text-brand shrink-0" />,
  error: <AlertCircle className="w-4 h-4 text-warning shrink-0" />,
  warning: <AlertTriangle className="w-4 h-4 text-review shrink-0" />,
  info: <Info className="w-4 h-4 text-accent shrink-0" />,
};

/** 从真实 DOM 量出锚点输入:中栏 + 顶部三行(标题栏 / 会话标签行 / 右栏笔记标签栏) */
function measureAnchorInput(): ToastAnchorInput {
  const rect = (sel: string): AnchorRect | null => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    chat: rect('[data-testid="chat-panel"]'),
    rows: [".app-header", '[data-testid="thread-switcher"]', '[data-testid="notebook-tabs"]', '[data-testid="map-rail-topbar"]']
      .map(rect)
      .filter((r): r is AnchorRect => r !== null),
  };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // 胶囊落点:出现时量一次;在场期间逐帧跟着重量。布局自己变了没有事件可听——切走 / 切回左栏、拖栏宽、
  // 单栏切屏都是面板自己的事(切栏的那次指针按下还发生在布局变化之前);只在 resize / 按键 / 指针按下时
  // 重量的话,胶囊会停在原位压住右栏标签栏(T2 实测)。读数不变就不触发重渲染;胶囊寿命 4–6 秒。
  const [anchor, setAnchor] = useState<ToastAnchor>({ left: 0, top: 0, mode: "viewport" });
  const visible = toasts.length > 0;
  useLayoutEffect(() => {
    if (!visible) return;
    const recompute = () =>
      setAnchor((prev) => {
        const next = toastAnchor(measureAnchorInput());
        return prev.left === next.left && prev.top === next.top && prev.mode === next.mode ? prev : next;
      });
    recompute();
    let raf = 0;
    const tick = () => {
      recompute();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  // 真正从 state 移除(退场动画结束后调)
  const removeItem = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // 启动退场:打 exiting 标记 → CSS 播放 toast-exit → 动画结束真正移除
  const startExit = useCallback((id: number) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
  }, []);

  const show = useCallback((message: string, opts?: ShowOpts) => {
    const id = ++toastIdCounter;
    const severity = opts?.severity ?? "default";
    const duration = opts?.duration ?? SEVERITY_DEFAULT_DURATION[severity];
    const item: ToastItem = { id, message, action: opts?.action, duration, severity, exiting: false };
    setToasts((prev) => [...prev, item]);
    // 定时器:到点先播退场动画,再移除
    window.setTimeout(() => startExit(id), duration);
  }, [startExit]);

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      {/* Toast 容器:居中于中栏、落在顶部各行之下(锚点见 lib/toast-anchor)。此前钉在视口顶部居中,
          任何三栏宽度下都压住右栏标签栏与会话标签行。pointer-events-none 让容器不挡交互,子项 auto;
          z-[var(--z-floating)] 在抽屉(overlay)之上、确认卡(modal)之下——旧版 z-100 盖住确认卡是倒挂。
          aria-live=polite:新 toast 到达时屏幕阅读器播报(不打断当前任务)。 */}
      <div
        className="fixed z-[var(--z-floating)] flex flex-col items-center gap-2 pointer-events-none"
        style={{ left: anchor.left, top: anchor.top, transform: "translateX(-50%)" }}
        role="region"
        aria-live="polite"
        aria-label="Notifications"
      >
        {toasts.map((t) => (
          <ToastRow
            key={t.id}
            item={t}
            onAction={() => {
              t.action!.onClick();
              startExit(t.id);
            }}
            onDismiss={() => startExit(t.id)}
            onExitDone={() => removeItem(t.id)}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** 单条 Toast。退场动画 onAnimationEnd 触发 onExitDone 真正移除。 */
function ToastRow({
  item,
  onAction,
  onDismiss,
  onExitDone,
}: {
  item: ToastItem;
  onAction: () => void;
  onDismiss: () => void;
  onExitDone: () => void;
}) {
  const t = useLang();
  const icon = SEVERITY_ICON[item.severity];
  return (
    <div
      className={`pointer-events-auto flex items-center gap-2.5 pl-4 pr-2 py-2 rounded-full bg-surface-0 text-ink-strong text-body shadow-elevated max-w-md ${item.exiting ? "toast-exit" : "toast-enter"}`}
      data-testid={`toast-${item.id}`}
      data-severity={item.severity}
      onAnimationEnd={item.exiting ? onExitDone : undefined}
    >
      {icon}
      <span className="flex-1">{item.message}</span>
      {item.action && (
        <button
          onClick={onAction}
          className="text-brand font-bold text-body hover:underline shrink-0 px-1.5 py-1 rounded transition-colors hover:bg-brand/10"
          data-testid={`toast-action-${item.id}`}
        >
          {item.action.label}
        </button>
      )}
      <button
        onClick={onDismiss}
        className="touch-hit text-ink-muted hover:text-ink-strong shrink-0 w-6 h-6 flex items-center justify-center rounded transition-colors hover:bg-surface-3"
        aria-label={t("action.close")}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // 容错:无 Provider 时返回 no-op(不阻塞渲染)
    return { show: () => {} };
  }
  return ctx;
}
