/**
 * modal-history —— 让安卓「系统返回键」逐级退的 history 守卫(仅 web 模式用)。
 *
 * 背景:手机上这个应用跑在 Chrome 里(Termux 里的 serve)。弹层里分了层级(列表 → 详情)之后,
 * 用户会本能地按系统返回键「回上一页」——而 Chrome 的默认行为是:页面历史里没有可退的项,就直接
 * 关掉整个标签页。做法:弹层挂载时往 history 压一个守卫项;用户按返回键 → 浏览器把守卫项弹掉 →
 * popstate → 我们退一级(子页 → 列表),并立刻把守卫项重新压回去(下一次返回键才轮得到我们);
 * 已经在根页时的返回键才是关窗。弹层自己关掉(✕ / Esc / 遮罩)时,若守卫项还在栈顶就自己撤掉
 * (history.back),否则用户要多按一次返回才能离开页面。
 *
 * 判定逻辑是纯函数(decideOnPop,verify-mobile-usability T2 直测);hook 只负责接线。
 * Electron 里不启用(调用方用 isWebRuntime() 把门):桌面没有「系统返回键」这回事。
 */
import { useEffect, useRef } from "react";

export type HistoryPopDecision = "ignore" | "back" | "close";

export interface HistoryPopInput {
  /** popstate 之后 history.state 还是我们压的守卫项吗(是 = 用户按的是「前进」,回到了弹层上) */
  stateIsOwn: boolean;
  /** 弹层正在自己撤守卫项(这次 popstate 是我们自己触发的,不能当成用户操作) */
  closing: boolean;
  /** 当前层级深度:0 = 根页,>0 = 子页在场 */
  depth: number;
}

export function decideOnPop(input: HistoryPopInput): HistoryPopDecision {
  if (input.stateIsOwn || input.closing) return "ignore";
  return input.depth > 0 ? "back" : "close";
}

/** 我们压进 history 的守卫项的 state 形状(只认这个键,不与页面其它 history 用法混) */
export function ownEntryState(id: string): { lsOverlay: string } {
  return { lsOverlay: id };
}

export function isOwnEntry(state: unknown, id: string): boolean {
  return typeof state === "object" && state !== null && (state as { lsOverlay?: unknown }).lsOverlay === id;
}

export function useModalHistory(opts: {
  enabled: boolean;
  depth: number;
  id?: string;
  /** 退一级(子页 → 列表) */
  onBack: () => void;
  /** 关窗(已在根页时的返回键) */
  onClose: () => void;
}): void {
  const { enabled, id = "overlay", onBack, onClose } = opts;
  const depthRef = useRef(opts.depth);
  const backRef = useRef(onBack);
  const closeRef = useRef(onClose);
  useEffect(() => {
    depthRef.current = opts.depth;
  }, [opts.depth]);
  useEffect(() => {
    backRef.current = onBack;
  }, [onBack]);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof window.history?.pushState !== "function") return;
    const key = ownEntryState(id);
    const ownOnTop = () => isOwnEntry(window.history.state, id);
    let closing = false;
    try {
      window.history.pushState(key, "");
    } catch {
      return; // 推不进去(极端:file:// 或被策略拦):返回键交回浏览器默认行为
    }
    const onPop = () => {
      const decision = decideOnPop({ stateIsOwn: ownOnTop(), closing, depth: depthRef.current });
      if (decision === "ignore") return;
      if (decision === "close") {
        closing = true;
        closeRef.current();
        return;
      }
      backRef.current();
      // 退了一级后弹层仍在场:把守卫项重新压回栈顶,下一次返回键才轮得到我们
      try {
        window.history.pushState(key, "");
      } catch {
        /* 推不回去:后续返回键交回浏览器 */
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // 守卫项还压在栈顶(弹层被 ✕ / Esc / 父级卸载关掉)→ 自己撤掉,别让用户多按一次返回才离开页面
      if (ownOnTop()) {
        closing = true;
        window.history.back();
      }
    };
  }, [enabled, id]);
}
