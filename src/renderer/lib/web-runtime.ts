/**
 * web-runtime —— 「现在是不是跑在浏览器(serve)里」的唯一判据。
 *
 * 渲染层有两套 window.api:Electron 里由 preload 注入,浏览器里由 api-web.ts 经 WebSocket 接到
 * 同一张 handler 表。有些行为只该在浏览器里发生(例如安卓系统返回键的 history 守卫),判断依据就是
 * api-web 落下的 `window.__lookatstudyWeb` 标记。这里只读标记、零副作用,任何模块都能静态 import
 * (api-web.ts 本身只在 web 模式动态加载,不要为了这个判断去 import 它)。
 */
export function isWebRuntime(): boolean {
  return typeof window !== "undefined" && (window as { __lookatstudyWeb?: unknown }).__lookatstudyWeb === true;
}
