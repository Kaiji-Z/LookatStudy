/**
 * Skeleton —— 加载中的占位块(全应用此前零骨架屏:懒加载 chunk 与 IPC 往返期间是空白,或是一个裸「…」)。
 *
 * aria-hidden:装饰性占位,读屏不念;呼吸动画走 animate-pulse,系统开了「减少动效」时由全局守卫压成静态。
 * 尺寸由调用方给(h-9 w-full 之类);颜色只用令牌,明暗主题自动跟随。
 * lines:多行占位(表单 / 卡片那一类)——宽度与高度按固定节拍错开,免得一摞等长的灰条像进度条。
 */
const LINE_WIDTHS = [100, 72, 88, 60];

export function Skeleton({ className = "", testId, lines }: { className?: string; testId?: string; lines?: number }) {
  if (lines && lines > 1) {
    return (
      <div aria-hidden="true" data-testid={testId} className={`flex flex-col gap-3 ${className}`}>
        {Array.from({ length: lines }, (_, i) => (
          <div
            key={i}
            className="animate-pulse rounded-md bg-ink/10"
            style={{ width: `${LINE_WIDTHS[i % LINE_WIDTHS.length]}%`, height: i % 2 === 0 ? "0.875rem" : "2rem" }}
          />
        ))}
      </div>
    );
  }
  return (
    <div aria-hidden="true" data-testid={testId} className={`animate-pulse rounded-md bg-ink/10 ${className}`} />
  );
}
