/**
 * ServiceHealthBanner —— 手机 web 模式的「学习服务无响应」横幅。
 *
 * 数据源:api-web 看门狗广播的 lookatstudy-serve-health 事件(只有它;组件不直接调 invoke——
 * 冻结的服务会让调用挂 300s,重试必须走 SERVE_PROBE_EVENT 请求一次 3.5s 有界探活)。
 * 挂载:App 根层,isWebRuntime() 把门——Electron 桌面永不渲染本组件。
 * 三个出口:重试 / 唤醒 Termux(仅安卓,intent:// 直跳)/ 怎么永久解决(品牌指引,detectBgGuideBrand
 * 按 UA 预选)。恢复(health=ok)自动消失,无需刷新。
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, RefreshCw, Smartphone, TriangleAlert } from "lucide-react";
import { useLang, useLangValue } from "../lib/i18n.js";
import { BG_GUIDE_BRANDS, detectBgGuideBrand, openTermuxIntent } from "../lib/android-bg-guide.js";

const HEALTH_EVENT = "lookatstudy-serve-health";
const PROBE_EVENT = "lookatstudy-serve-probe";

export function ServiceHealthBanner() {
  const t = useLang();
  const lang = useLangValue();
  const [down, setDown] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [pickedId, setPickedId] = useState<string | null>(null);

  useEffect(() => {
    const onHealth = (e: Event) => {
      const health = (e as CustomEvent<{ health?: string }>).detail?.health;
      setDown(health === "down");
      if (health !== "down") setGuideOpen(false);
    };
    window.addEventListener(HEALTH_EVENT, onHealth);
    return () => window.removeEventListener(HEALTH_EVENT, onHealth);
  }, []);

  // UA 一次判定:横幅只在 web 模式挂载,浏览器 UA 恒可用
  const isAndroid = useMemo(() => typeof navigator !== "undefined" && /android/i.test(navigator.userAgent), []);
  const detected = useMemo(() => detectBgGuideBrand(typeof navigator !== "undefined" ? navigator.userAgent : ""), []);
  const brand = BG_GUIDE_BRANDS.find((b) => b.id === (pickedId ?? detected.id)) ?? detected;

  if (!down) return null;

  return (
    <div
      data-testid="serve-health-banner"
      role="alert"
      className="motion-safe:animate-page-enter fixed inset-x-0 top-0 z-[var(--z-floating)] border-b border-warning/40 px-3 pt-2 pb-2.5 flex flex-col gap-2"
      style={{ backgroundColor: "var(--warning-tint)" }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <TriangleAlert className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 text-label font-bold text-ink-strong">{t("serve.down_title")}</div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(PROBE_EVENT))}
          data-testid="serve-health-retry"
          className="btn-3d-neutral shrink-0 min-h-11 md:min-h-0 px-3 py-1.5 text-label inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          {t("serve.retry")}
        </button>
      </div>
      <div className="text-caption text-ink-muted">{t("serve.down_hint")}</div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {isAndroid && (
          <a
            href={openTermuxIntent}
            data-testid="serve-health-wake"
            className="btn-3d-brand min-h-11 px-3 py-1.5 text-label inline-flex items-center gap-1.5"
          >
            <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
            {t("serve.wake_termux")}
          </a>
        )}
        <button
          type="button"
          onClick={() => setGuideOpen((s) => !s)}
          data-testid="serve-health-guide"
          aria-expanded={guideOpen}
          className="inline-flex min-h-11 items-center gap-1 text-label font-bold text-warning hover:underline"
        >
          {t("serve.fix_guide")}
          {guideOpen ? <ChevronUp className="w-4 h-4" aria-hidden="true" /> : <ChevronDown className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>
      {guideOpen && (
        <div className="rounded-xl bg-surface-1 border border-[var(--border-faint)] p-3">
          <div className="text-label font-bold text-ink-strong mb-1.5">{brand.label}</div>
          <ol className="list-decimal pl-5 space-y-1 text-label text-ink-muted">
            {(lang === "en" ? brand.stepsEn : brand.stepsZh).map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <div className="mt-2.5 pt-2 border-t border-[var(--border-faint)]">
            <div className="text-caption font-bold text-ink-faint mb-1.5">{t("serve.other_brands")}</div>
            <div className="flex flex-wrap gap-1.5">
              {BG_GUIDE_BRANDS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setPickedId(b.id)}
                  aria-pressed={brand.id === b.id}
                  className={`touch-hit px-2.5 py-1 rounded-full text-caption font-bold transition-colors ${
                    brand.id === b.id ? "bg-brand/15 text-brand" : "bg-ink/[0.06] text-ink-muted"
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
