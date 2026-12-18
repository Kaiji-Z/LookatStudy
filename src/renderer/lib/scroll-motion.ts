/**
 * scroll-motion —— JS 触发的滚动一律经此,尊重 prefers-reduced-motion。
 *
 * index.css 的全局 0.01ms 守卫只管 CSS 过渡/动画;`scrollIntoView({ behavior: "smooth" })`
 * 和 `scrollTo({ behavior: "smooth" })` 是 JS 走的滚动,不受它影响。Chromium 也不会替我们
 * 降级——Electron 44 / Chromium 152 实测(2026-12-19,CDP 模拟 reduce 后采样滚动位置):
 * 60ms→8px、250ms→876px、1500ms→1129px,和不开减少动效是同一条时间线。
 * 所以必须在这里按媒体查询把 behavior 换成 "auto"(瞬时)。
 *
 * 与 usePrefersReducedMotion(hook:订阅 + 重渲染)是同一个查询串;这里给事件处理器、
 * 纯 lib 函数等"用当下值"的调用方。
 */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** 纯函数:要求减少动效 → "auto"(瞬时),否则 "smooth"。 */
export function scrollBehaviorFor(reduced: boolean): ScrollBehavior {
  return reduced ? "auto" : "smooth";
}

/** 当下是否要求减少动效。无 DOM 的环境(Node 测试、SSR)视为不减少,不抛。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

/** 传给 scrollIntoView / scrollTo 的 behavior。 */
export function scrollBehavior(): ScrollBehavior {
  return scrollBehaviorFor(prefersReducedMotion());
}

/**
 * 把元素滚进视野(平时平滑,减少动效时瞬时)。block/inline 同 scrollIntoView 语义;
 * el 为空或宿主没有 scrollIntoView 时静默。
 */
export function scrollIntoViewMotion(
  el: Element | null | undefined,
  block: ScrollLogicalPosition = "center",
): void {
  el?.scrollIntoView?.({ behavior: scrollBehavior(), block });
}

/** 把滚动容器滚到某个 top(平时平滑,减少动效时瞬时)。 */
export function scrollToMotion(el: Element | Window | null | undefined, top: number): void {
  el?.scrollTo?.({ top, behavior: scrollBehavior() });
}
