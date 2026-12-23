/**
 * modal-nav —— 全屏弹层的「列表 → 详情」两级导航状态机(纯函数,无 React)。
 *
 * 窄屏(<768,与 Tailwind md 断点同界)下模型管理不再是左右双栏,而是一层盖一层:列表层常驻
 * (保住滚动位置与搜索词),详情 / 新建层盖在上面。「返回」= 揭掉上面那层,「关窗」= 整个弹层卸载。
 * 状态迁移集中在这里直测(verify-mobile-usability T1),组件只负责渲染与接线。
 *
 * MODAL_NARROW_QUERY 是这个分叉的唯一判据:CSS 侧靠 Tailwind 的 md: 变体(≥768),JS 侧靠它(<768)。
 * 两边必须是同一个界,否则某个宽度下会「DOM 走窄屏分支、样式走宽屏分支」。
 */

/** 与 Tailwind md 断点(min-width: 768px)互补 */
export const MODAL_NARROW_QUERY = "(max-width: 767.98px)";

/** 宽度判定(与 MODAL_NARROW_QUERY 同界):非数一律当宽屏(拿不到宽度时走功能更全的桌面分支) */
export function isNarrowWidth(width: number): boolean {
  return Number.isFinite(width) && width < 768;
}

export type ModalView =
  | { kind: "list" }
  /** 详情子页:预设 id 或 `custom-<id>` */
  | { kind: "detail"; id: string }
  /** 新建自定义服务商子页 */
  | { kind: "add-custom" };

export type ModalAction =
  | { type: "open"; id: string }
  | { type: "add-custom" }
  /** 返回 / Esc / 系统返回键:退一级;已经在根页 → 关窗 */
  | { type: "back" }
  /** 新建表单保存成功:落到这个服务商的详情 */
  | { type: "saved"; id: string };

/** exit=false:停在 view;exit=true:已在根页还要退 = 关窗(调用方关弹层,不改 view) */
export type ModalStep = { view: ModalView; exit: false } | { exit: true };

export function nextView(view: ModalView, action: ModalAction): ModalStep {
  switch (action.type) {
    case "open":
      return { view: { kind: "detail", id: action.id }, exit: false };
    case "add-custom":
      return { view: { kind: "add-custom" }, exit: false };
    case "back":
      return view.kind === "list" ? { exit: true } : { view: { kind: "list" }, exit: false };
    case "saved":
      return { view: { kind: "detail", id: action.id }, exit: false };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

/** 层级深度:0 = 根页(列表),1 = 子页在场——系统返回键守卫按它决定「退一级」还是「关窗」 */
export function viewDepth(view: ModalView): number {
  return view.kind === "list" ? 0 : 1;
}
