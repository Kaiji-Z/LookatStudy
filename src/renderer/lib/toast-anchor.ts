/**
 * Toast 锚点(纯函数,2026-12 ui-polish 批次 3a):通知胶囊落在哪里。
 *
 * 胶囊报告的事(会话已创建 / 已保存 / 出错了)发生在对话栏,所以横向居中于中栏;中栏不在场
 * (单栏档切到笔记或地图)时回到视口居中。纵向永远落在「顶部各行」之下——标题栏、会话标签行、
 * 右栏笔记标签栏:此前胶囊钉在视口顶部居中,任何三栏宽度下都压在右栏标签栏上,也压住会话
 * 标签行(标签切不到、看不清当前会话)。
 *
 * 传进来的行只算在场且落在视口内的(隐藏栏的矩形是零尺寸,或整条在屏幕外)。
 */
export interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ToastAnchorInput {
  viewport: { width: number; height: number };
  /** 中栏(对话栏)矩形;不在场传 null */
  chat: AnchorRect | null;
  /** 胶囊不得压住的顶部各行 */
  rows: AnchorRect[];
  /** 胶囊与最下一行之间的间距(默认 8) */
  gap?: number;
}

export interface ToastAnchor {
  left: number;
  top: number;
  /** pane = 居中于中栏;viewport = 视口居中 */
  mode: "pane" | "viewport";
}

export const TOAST_GAP = 8;
/** 顶部一行都不在场时的落点(标题栏 51px + 间距) */
export const TOAST_TOP_FALLBACK = 51 + TOAST_GAP;
/** 给胶囊 + 底部输入卡预留的高度:顶部落点不越过它,免得整条胶囊被顶出屏幕 */
const BOTTOM_RESERVE = 160;

function onScreen(r: AnchorRect, vw: number, vh: number): boolean {
  return r.right > r.left && r.bottom > r.top && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
}

export function toastAnchor(i: ToastAnchorInput): ToastAnchor {
  const { width: vw, height: vh } = i.viewport;
  const gap = i.gap ?? TOAST_GAP;
  const chat = i.chat && onScreen(i.chat, vw, vh) ? i.chat : null;
  let rowBottom: number | null = null;
  for (const r of i.rows) {
    if (!onScreen(r, vw, vh)) continue;
    rowBottom = rowBottom === null ? r.bottom : Math.max(rowBottom, r.bottom);
  }
  const top = (rowBottom === null ? TOAST_TOP_FALLBACK : rowBottom + gap);
  return {
    left: chat ? (chat.left + chat.right) / 2 : vw / 2,
    top: Math.max(0, Math.min(top, vh - BOTTOM_RESERVE)),
    mode: chat ? "pane" : "viewport",
  };
}
