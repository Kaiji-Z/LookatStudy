/**
 * roving-tab —— 标签列表键盘漫游的纯函数:当前下标 + 按键 → 目标下标。
 *
 * ARIA Tabs 模式:tablist 里只有"停靠点"在 Tab 序列里(tabindex=0),方向键在标签间
 * 移动焦点。本仓的会话标签用**自动激活**(焦点到哪就选中哪)——切会话是瞬时的,且流式
 * 会话在后台照常累积(v0.23),提前激活没有代价。
 *
 * 返回 -1 表示"这不是漫游键,或焦点不在标签上":调用方什么都不做、不拦截默认行为。
 */
export function nextTabIndex(current: number, count: number, key: string): number {
  if (count <= 0 || current < 0 || current >= count) return -1;
  switch (key) {
    case "ArrowRight":
      return (current + 1) % count;
    case "ArrowLeft":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return -1;
  }
}
