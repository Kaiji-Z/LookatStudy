/**
 * 复习自评卡(SelfRatingCard)。旧 ReviewPanel 章节式复习面板已删
 * (复习抽屉由 App 内联实现,kind=review 会话见 v0.39),本文件只保留自评卡。
 *
 * 复习流程:复习抽屉/边界卡进入 → 讲解 tab 底部自评(SelfRatingCard) → SRS 更新。
 */
import { useRef, useState } from "react";
import { api } from "../lib/api.js";
import { celebrate } from "../lib/celebration.js";
import type { ReviewQuality } from "@shared/types";
import { useLang } from "../lib/i18n.js";

/**
 * 自评卡(复习时打分用)。三档简化版(Memrise 风格):
 * 再来一次(quality 1)/ 记住了(quality 4)/ 完全掌握(quality 5)
 */
export function SelfRatingCard({
  nodeId,
  onRated,
}: {
  nodeId: string;
  onRated?: () => void;
}) {
  /** v12 庆祝召唤锚:自评卡根元素 */
  const rateRef = useRef<HTMLDivElement | null>(null);
  const t = useLang();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const rate = async (quality: ReviewQuality) => {
    if (busy || done) return;
    setBusy(true);
    try {
      await api.recordReview(nodeId, quality);
      setDone(true);
      onRated?.();
      // Phase 1: SRS 自评高光 — remembered/mastered(quality≥4)答对爆发,again(≤1)柔红闪。
      // v12:记得/很熟带自评卡锚点 → 伴学飞来庆祝;忘了不召唤
      celebrate(quality >= 4 ? "correct" : "wrong", {
        origin: quality >= 4 && rateRef.current
          ? (() => { const r = rateRef.current!.getBoundingClientRect(); return { x: r.right - 48, y: r.top + 24 }; })()
          : undefined,
      });
    } catch {
      /* 忽略 */
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="text-center text-body text-brand py-2" data-testid="self-rated">
        {t("review.selfrated")}
      </div>
    );
  }

  return (
    <div ref={rateRef} className="border-t border-[var(--border-faint)] pt-3 mt-3" data-testid="self-rating">
      <div className="text-caption font-bold text-ink-muted uppercase tracking-wider mb-2 text-center">
        {t("review.selfrate.title")}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => rate(1)}
          disabled={busy}
          data-testid="rate-again"
          className="py-2 rounded-lg border border-warning/40 text-warning hover:bg-warning/10 transition-colors disabled:opacity-40 flex flex-col items-center gap-0.5"
        >
          <span className="text-body font-bold">{t("review.selfrate.again")}</span>
          <span className="text-caption opacity-70">{t("review.selfrate.again.hint")}</span>
        </button>
        <button
          onClick={() => rate(4)}
          disabled={busy}
          data-testid="rate-remembered"
          className="py-2 rounded-lg border border-accent/40 text-accent hover:bg-accent/10 transition-colors disabled:opacity-40 flex flex-col items-center gap-0.5"
        >
          <span className="text-body font-bold">{t("review.selfrate.remembered")}</span>
          <span className="text-caption opacity-70">{t("review.selfrate.remembered.hint")}</span>
        </button>
        <button
          onClick={() => rate(5)}
          disabled={busy}
          data-testid="rate-mastered"
          className="py-2 rounded-lg border border-brand/40 text-brand hover:bg-brand/10 transition-colors disabled:opacity-40 flex flex-col items-center gap-0.5"
        >
          <span className="text-body font-bold">{t("review.selfrate.mastered")}</span>
          <span className="text-caption opacity-70">{t("review.selfrate.mastered.hint")}</span>
        </button>
      </div>
    </div>
  );
}
