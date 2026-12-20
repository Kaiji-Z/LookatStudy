import { cloneElement, useRef, type ReactElement } from "react";
import { useFocusTrap } from "../lib/useFocusTrap.js";
import { useEscapeKey } from "../lib/useEscapeKey.js";

/** Overlay 往面板上注入的那几个属性(调用方不用手写) */
export type OverlayPanelProps = {
  role: "dialog";
  "aria-modal": "true";
  "aria-label": string;
  tabIndex: -1;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
};

/**
 * Overlay —— 设置抽屉内联弹窗的最小公共外壳:遮罩 + 面板。
 *
 * 用法是把面板当唯一子元素传进来(面板自己的 className / data-testid 原样留在调用处):
 *   <Overlay onClose={…} label={t("…")}>
 *     <div className="…" data-testid="…">…</div>
 *   </Overlay>
 * Overlay 往面板上注入 role=dialog / aria-modal / aria-label / tabIndex=-1 / 点击拦截。
 * 此前 role / aria-modal 挂在遮罩上,焦点却留在背后的抽屉里,Esc 也只跟着抽屉走。现在:
 *   - 焦点困在面板里,关闭后还原到打开前的元素(useFocusTrap)
 *   - Esc 只关这一层(useEscapeKey);点遮罩关、点面板内部不关
 *   - data-noswipe:单栏档的滑屏切换不碰它
 *   - 面板 tabIndex=-1:没有任何可聚焦元素时(比如空列表)焦点落在面板自身,不至于留在背后的抽屉里
 */
export function Overlay({ onClose, label, children }: {
  onClose: () => void;
  label: string;
  children: ReactElement<Record<string, unknown>>;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  useEscapeKey(onClose, true, panelRef);
  return (
    <div
      className="fixed inset-0 z-[var(--z-overlay)] flex items-center justify-center bg-black/70 p-4"
      data-noswipe=""
      onClick={onClose}
    >
      {cloneElement(children, {
        ref: panelRef,
        role: "dialog",
        "aria-modal": "true",
        "aria-label": label,
        tabIndex: -1,
        onClick: (e: React.MouseEvent<HTMLElement>) => e.stopPropagation(),
      } as OverlayPanelProps)}
    </div>
  );
}
