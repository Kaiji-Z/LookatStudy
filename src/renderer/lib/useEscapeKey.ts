/**
 * useEscapeKey —— 让弹层自己响应 Esc,并且「一次 Esc 只关最上一层」。
 *
 * 此前 Esc 只有 App 的一个全局监听(挂在 window 的冒泡阶段),写的是「有进行中的会话才响应」:
 *   - 没有会话时(刚开屏没选课 / 选了没有会话的课时)命令面板与设置抽屉都关不掉;
 *   - 有会话时同一次 Esc 会连同抽屉、正在流式输出的会话一起处理掉;抽屉里的内联弹窗更是只能跟着抽屉一起没。
 *
 * 约定:
 *   - 捕获阶段挂 window,抢在 App 的全局监听之前;命中后 stopPropagation——背后的全局监听与
 *     更下层的弹层都收不到这一次按键(弹窗叠在抽屉上:先关弹窗,再按一次才关抽屉)
 *   - 模块级栈:多层同时在场时只有最后挂上的一层响应
 *   - 焦点落在 ConfirmCard 里时不抢:确认卡有自己的 Esc 处理,而且它在最上层
 *   - 调用方把自己那一层的元素传进来(rootRef):被没进栈的弹层整个盖住时同样让位。盖在上面的那层
 *     若自带 Esc 监听(挂在冒泡阶段),这里一 stopPropagation 它就收不到——模型管理叠在设置抽屉上时,
 *     曾因此变成「抽屉关了、弹窗留着」
 *
 * 用法:
 *   const panelRef = useRef<HTMLDivElement>(null);
 *   useEscapeKey(() => setOpen(false), true, panelRef);
 */
import { useEffect, useRef } from "react";
import type { RefObject } from "react";

type Handler = () => void;

// 模块级(不是组件内):栈序要跨组件比较——后挂上的层在后
const stack: Handler[] = [];

// 这一层还被别的弹层整个盖着吗?按「实际画在最前面的元素」判,不看焦点(有的弹窗不把焦点移进来)。
// 3×3 采样点全都不在自己身上才算被盖住:伴学、toast、下拉这类小块只会盖住个别点,不足以判定。
function coveredByOtherLayer(root: HTMLElement): boolean {
  const r = root.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  for (const fy of [0.12, 0.5, 0.88]) {
    for (const fx of [0.12, 0.5, 0.88]) {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      if (!hit || hit === root || root.contains(hit)) return false;
    }
  }
  return true;
}

export function useEscapeKey(
  onEscape: Handler,
  enabled = true,
  rootRef?: RefObject<HTMLElement | null>,
): void {
  // 回调走 ref:调用方每次渲染都可能给一个新的闭包,不该因此重挂监听、重排栈序
  const ref = useRef(onEscape);
  useEffect(() => {
    ref.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!enabled) return;
    const entry: Handler = () => ref.current();
    stack.push(entry);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 上面还有别的层:这一次按键归它
      if (stack[stack.length - 1] !== entry) return;
      const el = document.activeElement;
      if (el instanceof Element && el.closest(".confirm-card")) return;
      // 被没进栈的弹层整个盖住:同样让位(它的 Esc 监听在冒泡阶段,得让这一次按键走过去)
      const root = rootRef?.current;
      if (root && coveredByOtherLayer(root)) return;
      e.stopPropagation();
      e.preventDefault();
      entry();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [enabled, rootRef]);
}
