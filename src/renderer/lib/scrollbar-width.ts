/**
 * 经典(占宽)滚动条的宽度;叠加式滚动条平台为 0(2026-12 ui-polish 批次 3b)。
 *
 * 图卡适屏要先知道「竖滚动条出现后会占掉多少宽度」,而那一刻滚动条往往还没出现,量不到。
 * 所以挂一个 overflow:scroll 的隐藏探针量一次,进程内缓存。全局 `::-webkit-scrollbar` 规则对探针
 * 同样生效,量到的就是渲染区将来那条滚动条的宽度。
 */
let cached = -1;

export function classicScrollbarWidth(): number {
  if (cached >= 0 || typeof document === "undefined") return Math.max(0, cached);
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden";
  document.body.appendChild(probe);
  cached = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return cached;
}
