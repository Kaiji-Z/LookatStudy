/**
 * 图卡默认缩放(纯函数,2026-12 ui-polish 批次 3b)。
 *
 * 对话流 / 讲解里的 mermaid 图卡此前一律按 100% 显示:宽图被裁,要先横向滚动才看得全
 * (实测一张 1358px 的图落在 662px 的渲染区里)。同一张图在黑板画布里本来就能适屏。
 *
 * 适屏 = 图比渲染区宽就缩到刚好放得下,不比渲染区宽就保持原始尺寸(不放大——放大只会糊)。
 */

/** 适屏缩放下限:再宽的图,横滚着看也比缩成蚂蚁有用 */
export const FIT_MIN = 0.15;

/**
 * @param svgWidth 图的自然宽度(px)
 * @param areaWidth 渲染区的可用宽度(px,不含内边距)
 * @returns 缩放值;向下取整到 1%,留出亚像素余量(否则 1px 的舍入就会冒出横向滚动条)
 */
export function fitZoom(svgWidth: number, areaWidth: number): number {
  if (!(svgWidth > 0) || !(areaWidth > 0)) return 1;
  if (svgWidth <= areaWidth) return 1;
  return Math.max(FIT_MIN, Math.floor((areaWidth / svgWidth) * 100) / 100);
}

export interface FitGeometryInput {
  /** 图的自然尺寸(px) */
  svgWidth: number;
  svgHeight: number;
  /** 渲染区在「没有竖滚动条」时的可用宽度(px,不含边框与内边距) */
  fullWidth: number;
  /** 经典滚动条占掉的宽度(px);叠加式滚动条平台为 0 */
  scrollbarWidth: number;
  /** 渲染区内容允许的最大高度(px,不含上下内边距);不限高传 Infinity */
  maxScrollHeight: number;
}

/**
 * 适屏缩放 + 竖滚动条是否在场。输入全部与滚动条的出没无关——这是关键:
 *
 * 渲染区限高(max-h 500px)。图又宽又高时,缩到不超宽之后可能仍然超高,竖滚动条出现,占掉一行宽度,
 * 可用宽度随之变小。如果拿「当前可用宽度」(clientWidth)算缩放,就和滚动条的出没互相反馈:
 * 宽 → 缩放 → 高 → 滚动条出没 → 宽……。绝大多数情况会稳定下来,但在「有滚动条时刚好不超高」的
 * 一条窄带里,滚动条出现又消失,逐帧翻转停不下来。
 *
 * 所以这里不读当前宽度,只按几何做一次判断:先按无滚动条的宽度算;缩完仍超高,竖滚动条必然在场,
 * 就按扣掉滚动条的宽度重算。窄带里的结果是图比渲染区窄一个滚动条的宽度(居中),不会溢出,也不会翻转。
 */
export function fitGeometry(i: FitGeometryInput): { zoom: number; vScroll: boolean } {
  const z0 = fitZoom(i.svgWidth, i.fullWidth);
  const vScroll = i.maxScrollHeight > 0 && i.svgHeight * z0 > i.maxScrollHeight;
  return { zoom: vScroll ? fitZoom(i.svgWidth, i.fullWidth - Math.max(0, i.scrollbarWidth)) : z0, vScroll };
}
