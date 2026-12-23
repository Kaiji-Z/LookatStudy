/**
 * useMediaQuery —— 订阅一条媒体查询(纯客户端 Hook)。
 *
 * 用途:CSS 的响应式类管样式,但有的分叉必须换 DOM 结构(例如模型管理在窄屏是「列表 → 详情」
 * 两级导航、宽屏是左右双栏),这时 JS 也要知道当前落在哪一档。查询串与 Tailwind 变体的界必须同源
 * (见 lib/modal-nav.ts 的 MODAL_NARROW_QUERY)。
 *
 * 首帧用 matchMedia().matches 同步初值,不走「先 false 再 effect 里改 true」——否则首帧会闪一下
 * 错误的分支。监听用 change 事件而不是旧式 addListener;SSR / 测试环境没有 matchMedia 时恒 false。
 */
import { useEffect, useState } from "react";

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    // 挂监听前再对一次账:首帧到现在查询结果可能已经变了(旋转屏 / 拖窗)
    setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}
