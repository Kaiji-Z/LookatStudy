/**
 * ModelManagerModal —— 模型管理弹窗(v0.38;设置抽屉「AI 模型/看图模型」的专属空间)。
 *
 * 结构(PersonalProfileModal 同款骨架):遮罩 + role=dialog + useFocusTrap + Esc;
 * 顶部分段 [主模型] [看图]。
 *   主模型 tab = 双栏:左列表(搜索/19 预设+custom/状态点) | 右详情(key/模型/拉取/测试)。
 *     - 左列表点击 = 浏览详情(不切激活);模型下拉选定即激活(active_provider+active_model)。
 *     - 测试走 agent:testProvider —— key 主进程侧解析,浏览非激活 provider 也能测。
 *     - 拉取模型复用 ModelDiscoveryPanel(预设写 overlay / custom 合并 modelsJson)。
 *   看图 tab = ModelVisionTab(自设置抽屉原样迁入,testid 不变)。
 * 数据自取(getProviderPresets 服务端合并视图 + listCustomProviders + settings),
 * llm-config-changed 广播驱动刷新;弹窗打开时顺手尽力刷新模型目录(24h 缓存,失败静默)。
 *
 * 窄屏(<768,与 Tailwind md 断点同界;2026-12-23):上面的双栏在 390 宽的手机上不可用——服务商列表
 * 被挤成横向滚动条(总滚动宽 7090px≈19 屏,一屏只看得见 1 家,「新建自定义」在第 18 屏外),详情只剩
 * 356px 高还要内部滚动。窄屏改走「全屏页 + 列表→详情两级导航」(NarrowProviderList / NarrowSubPage):
 * 列表层常驻(保住滚动位置与搜索词),详情 / 新建层盖在上面;返回/Esc/系统返回键逐级退。
 * ≥768 的桌面双栏 DOM 与类名不动——窄屏专属类一律不带前缀、桌面类一律带 md: 前缀,靠这一条保证
 * 桌面零变化(ui-test mobile-usability 第 5 条拿改前基线逐项对照)。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Plus, Search, Wrench, X, XCircle } from "lucide-react";
import type { CustomProvider, ProviderPresetInfo, SettingKey } from "@shared/types";
import { formatTokenCount } from "@shared/token-estimate";
import { api } from "../lib/api.js";
import { useLang } from "../lib/i18n.js";
import { MODAL_NARROW_QUERY, nextView, viewDepth, type ModalAction, type ModalView } from "../lib/modal-nav.js";
import { useModalHistory } from "../lib/modal-history.js";
import { useMediaQuery } from "../lib/useMediaQuery.js";
import { isWebRuntime } from "../lib/web-runtime.js";
import { useFocusTrap } from "../lib/useFocusTrap.js";
import { useEscapeKey } from "../lib/useEscapeKey.js";
import { ConfirmCard } from "./ConfirmCard.js";
import { CustomProviderForm } from "./CustomProviderForm.js";
import { ModelDiscoveryPanel } from "./ModelDiscoveryPanel.js";
import { ModelVisionTab } from "./ModelVisionTab.js";
import { Skeleton } from "./Skeleton.js";

export type ModelManagerTab = "main" | "vision";

interface ModelManagerModalProps {
  tab?: ModelManagerTab;
  onClose: () => void;
}

type TestResult = { ok: boolean; detail: string; latencyMs?: number } | null;

/** 遮罩类(骨架 / 错误 / 主界面三态共用)。mobile-first:窄屏是不透明的全屏页(不透出底下的抽屉),md 起才是「半透明压暗 + 居中卡片」 */
// 两处守卫(verify-mobile-usability T5 / verify-ui-polish T29)按这一行的字面量比对:不要折行、不要挪走
const OVERLAY_CLS = "fixed inset-0 z-[var(--z-modal)] flex items-stretch justify-start bg-surface-0 md:items-center md:justify-center md:bg-black/50 md:p-4";

/**
 * 面板类(三态共用):窄屏 w-full h-[100dvh] 占满视口(100dvh 跟随手机地址栏伸缩,不会顶出半截),
 * md 起由各态传入自己的宽度类,恢复 86dvh 封顶 + 圆角 + 投影。
 */
const panelCls = (mdWidth: string, extra = "") =>
  `w-full h-[100dvh] bg-surface-0 flex flex-col rounded-none shadow-none md:h-auto md:max-h-[86dvh] md:rounded-2xl md:shadow-elevated ${mdWidth} ${extra}`;

/** 详情分区:窄屏是「分组标题 + 卡片」(与设置页同一语法:surface 卡承载可编辑的一组),md 起回到原来的平铺 */
const NARROW_CARD_CLS = "rounded-xl bg-surface-1 p-3 md:rounded-none md:bg-transparent md:p-0";
/** 详情分组标题:窄屏同设置页的分组标题(label 号、沉色、缩进 4px),md 起回到原来的 caption 小注 */
const SECTION_HEADING_CLS = "px-1 mb-2 text-label font-bold text-ink-muted md:px-0 md:mb-1 md:text-caption md:text-ink-faint";

/** 价格徽标文本:输入价去尾零(0.15→"$0.15";2→"$2");null 不显 */
function priceText(p: { input: number | null; output: number | null } | undefined): string | null {
  if (!p || p.input === null || p.input === undefined) return null;
  return `$${String(Number(p.input.toFixed(2)))}`;
}

/** 选中模型的元数据小注(窗口/价格/能力;无内容返回 null) */
function modelMetaNote(m: {
  contextWindow: number | null;
  pricing?: { input: number | null; output: number | null };
  capabilities?: string[];
  reasoning?: boolean;
  free?: boolean;
  status?: string;
} | null): string | null {
  if (!m) return null;
  const parts: string[] = [];
  if (m.contextWindow) parts.push(formatTokenCount(m.contextWindow));
  const price = m.free ? null : priceText(m.pricing);
  if (m.free) parts.push("free");
  else if (price) parts.push(price);
  if ((m.capabilities ?? []).includes("vision")) parts.push("👁");
  if ((m.capabilities ?? []).includes("reasoning") || m.reasoning) parts.push("🧠");
  if (m.status === "deprecated") parts.push("deprecated");
  return parts.length > 0 ? parts.join(" · ") : null;
}

export default function ModelManagerModal({ tab = "main", onClose }: ModelManagerModalProps) {
  const t = useLang();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  const [activeTab, setActiveTab] = useState<ModelManagerTab>(tab);

  /* ---------- 窄屏(<768):全屏页 + 列表→详情两级导航(文件头有完整说明) ----------
   * view 只在窄屏下有意义:拉宽到桌面时复位回列表(桌面分支恒渲染双栏,不读 view)。 */
  const isNarrow = useMediaQuery(MODAL_NARROW_QUERY);
  const [view, setView] = useState<ModalView>({ kind: "list" });
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    if (!isNarrow) setView({ kind: "list" });
  }, [isNarrow]);

  const navigate = useCallback((action: ModalAction) => {
    const step = nextView(viewRef.current, action);
    if (!step.exit) setView(step.view);
  }, []);

  /** 子页返回列表,焦点落回来处那一行(键盘 / 读屏不丢位置;列表层没卸载,滚动位置天然保持) */
  const goBack = useCallback(() => {
    const cur = viewRef.current;
    setView({ kind: "list" });
    const target = cur.kind === "detail" ? `mm-provider-${cur.id}` : "mm-add-custom";
    requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>(`[data-testid="${target}"]`)?.focus({ preventScroll: true });
    });
  }, []);

  // Esc 逐级退(useEscapeKey 的栈:叠在设置抽屉上时仍先关弹窗、抽屉不动)。原先是一个手写的 window
  // 冒泡监听,抽屉接了捕获阶段的 Esc 之后它就再也收不到按键(抽屉关了、弹窗留着)。
  const handleEscape = useCallback(() => {
    if (viewRef.current.kind !== "list") {
      setView({ kind: "list" }); // 子页(详情 / 新建)先回列表
      return;
    }
    onClose();
  }, [onClose]);
  useEscapeKey(handleEscape, true, panelRef);

  // 安卓系统返回键 = 逐级退(仅 web 模式:Chrome 里按返回键原本会直接关掉整个标签页;Electron 无此键)
  useModalHistory({
    enabled: isNarrow && isWebRuntime(),
    depth: viewDepth(view),
    id: "model-manager",
    onBack: goBack,
    onClose,
  });

  /* ---------- 数据(自取,ModelPicker 模式) ---------- */
  const [presets, setPresets] = useState<ProviderPresetInfo[]>([]);
  const [customs, setCustoms] = useState<CustomProvider[]>([]);
  const [activeProviderId, setActiveProviderId] = useState("glm");
  const [activeModel, setActiveModel] = useState("");
  const [presetKeyFlags, setPresetKeyFlags] = useState<Record<string, boolean>>({});
  const [overlay, setOverlay] = useState<Record<string, { added: CustomProvider["models"]; fetchedAt?: string }>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // 加载失败(此前 catch 后直接当「已加载」——弹窗就是一个空壳,看不出是出错了还是真没有 provider)。
  // 只在一件数据都没拿到时顶替主界面;已经有过数据、后续刷新失败则保留旧数据不打扰。
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [ps, cs, provider, model, ov] = await Promise.all([
        api.getProviderPresets(),
        api.listCustomProviders(),
        api.getSetting("active_provider"),
        api.getSetting("active_model"),
        api.getModelOverlay(),
      ]);
      const llmCustoms = cs.filter((c) => c.kind === "llm");
      setPresets(ps);
      setCustoms(cs); // 全表:主模型 tab 自滤 kind=llm;看图 tab 需要 vision/旧覆盖查表
      setActiveProviderId(provider ?? "glm");
      setActiveModel(model ?? "");
      setOverlay(ov);
      const keyFlags: Record<string, boolean> = {};
      await Promise.all(
        ps.map(async (p) => {
          keyFlags[p.id] = await api.hasSetting(p.apiKeySetting as SettingKey);
        }),
      );
      setPresetKeyFlags(keyFlags);
      // 首次选中 = 当前激活 provider;之后保持用户的选择(除非该项被删)
      setSelectedId((prev) => {
        if (prev && (ps.some((p) => p.id === prev) || llmCustoms.some((c) => c.id === prev))) return prev;
        return provider ?? "glm";
      });
      setLoaded(true);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const onCfg = () => void load();
    window.addEventListener("llm-config-changed", onCfg);
    return () => window.removeEventListener("llm-config-changed", onCfg);
  }, [load]);

  // 弹窗打开时:目录尽力刷新(models.dev,24h 缓存,失败静默)→ 重拉徽标
  useEffect(() => {
    let alive = true;
    api
      .refreshModelCatalog()
      .then(() => {
        if (alive) void load();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [load]);

  /* ---------- 动作 ---------- */

  const broadcast = () => window.dispatchEvent(new Event("llm-config-changed"));

  /** 模型选定即激活(写 active_provider + active_model) */
  const activateModel = useCallback(
    async (providerId: string, modelId: string) => {
      try {
        await api.setSetting("active_provider", providerId);
        await api.setSetting("active_model", modelId);
        broadcast();
      } catch {
        /* 写失败保持原值(reload 会回读真实态) */
      }
    },
    [],
  );

  /* 删除自定义 provider 的内联确认(z-[var(--z-modal)] portal,弹窗内可用) */
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; label: string; rect: DOMRect } | null>(null);
  const handleDeleteCustom = async (id: string) => {
    setConfirmDelete(null);
    try {
      await api.deleteCustomProvider(id);
      if (activeProviderId === id) {
        await api.setSetting("active_provider", "glm");
      }
      if (selectedId === id) setSelectedId("glm");
      // 窄屏:正在它的详情页上删掉它 → 回列表(否则这一页会原地换成别家的详情);来处那一行已经没了,
      // 焦点落到「新建自定义」上(确认卡一卸载,焦点否则掉回 body)
      if (isNarrow) {
        setView({ kind: "list" });
        requestAnimationFrame(() => {
          panelRef.current?.querySelector<HTMLElement>('[data-testid="mm-add-custom"]')?.focus();
        });
      }
      broadcast();
    } catch {
      /* 忽略 */
    }
  };

  // z-[var(--z-modal)]:须盖住设置抽屉(z-[var(--z-overlay)])——弹窗从抽屉卡片唤起,同为 overlay 档时 DOM 序在后的
  // 抽屉会反过来盖住弹窗(2026-09-19 手机端实测);ConfirmCard(z-[var(--z-modal)] portal 到 body
  // 末尾)同层级靠 DOM 序仍在其上
  if (!loaded) {
    // 加载骨架:形状照着成品摆(标题 + 分段 / 列表 / 详情)。此前是一个 60vh 高的空白壳,
    // 懒加载 chunk 与五路 IPC 期间用户看到的是「弹窗开了但里面什么都没有」。
    // 窄屏:全屏,只摆列表列(详情是点进去才有的第二级);md 起与成品的双栏同形。
    return (
      <div className={OVERLAY_CLS} data-testid="model-manager-modal">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("model.manager.title")}
          tabIndex={-1}
          className="w-full h-[100dvh] md:w-[min(880px,94vw)] md:h-[60dvh] rounded-none bg-surface-0 shadow-elevated p-4 flex flex-col gap-4 md:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <Skeleton className="hidden md:block h-5 w-32" />
            <Skeleton className="h-9 w-40 rounded-full md:h-7" />
          </div>
          <div className="flex gap-4 flex-1 min-h-0">
            <div className="w-full md:w-60 shrink-0 flex flex-col gap-2 overflow-hidden" data-testid="model-manager-skeleton">
              <Skeleton className="h-11 w-full shrink-0 md:h-8" />
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full shrink-0 md:h-8" />
              ))}
            </div>
            <Skeleton className="hidden md:block flex-1 h-full" />
          </div>
        </div>
      </div>
    );
  }

  // 一件数据都没拿到 + 上次加载失败:可见的错误态 + 重试(此前静默空白)
  const hasData = presets.length > 0 || customs.length > 0;
  if (loadError !== null && !hasData) {
    const retry = () => {
      setLoadError(null);
      setLoaded(false);
      void load();
    };
    return (
      <div className={OVERLAY_CLS} data-testid="model-manager-modal">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t("model.manager.title")}
          tabIndex={-1}
          className={panelCls("md:w-[min(480px,94vw)]", "p-6 items-center justify-center gap-3 text-center")}
          onClick={(e) => e.stopPropagation()}
        >
          <XCircle className="w-8 h-8 text-warning" aria-hidden />
          <div className="text-body text-ink-strong" role="alert" data-testid="model-manager-error">
            {t("model.manager.load_failed")}
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={retry} data-testid="model-manager-retry" className="btn-3d-brand min-h-11 md:min-h-0 px-4 py-1.5 text-label">
              {t("model.manager.retry")}
            </button>
            <button type="button" onClick={onClose} className="btn-3d-neutral min-h-11 md:min-h-0 px-4 py-1.5 text-label">
              {t("action.close")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const llmCustoms = customs.filter((c) => c.kind === "llm");
  const selectedPreset = selectedId && !selectedId.startsWith("custom-") ? presets.find((p) => p.id === selectedId) ?? null : null;
  const selectedCustom = selectedId && selectedId.startsWith("custom-") ? customs.find((c) => c.id === selectedId) ?? null : null;
  /* 窄屏「正在使用」卡看的是激活态(active_provider),不是浏览选中态——看完别家返回列表,卡上仍是真正在用的那家 */
  const activePreset = presets.find((p) => p.id === activeProviderId) ?? null;
  const activeCustom = customs.find((c) => c.id === activeProviderId) ?? null;

  /* 固定头部:分段 tab + 关闭。窄屏标题只给读屏(360 宽放不下「Model Manager + Main model | Vision」),
   * 关闭钮放大到 44px 命中;md 起与原先逐类相同。 */
  const header = (
    <div className="shrink-0 flex items-center gap-3 px-2 py-1 border-b border-[var(--border)] md:px-4 md:py-3">
      <h2 className="sr-only md:not-sr-only text-body font-bold text-ink-strong">{t("model.manager.title")}</h2>
      <div className="flex gap-1 bg-surface-3 rounded-full p-0.5" role="tablist" aria-label={t("model.manager.title")}>
        {(["main", "vision"] as const).map((tabKey) => (
          <button
            key={tabKey}
            role="tab"
            aria-selected={activeTab === tabKey}
            onClick={() => setActiveTab(tabKey)}
            data-testid={`model-manager-tab-${tabKey}`}
            className={`touch-hit px-3 py-1 rounded-full text-label font-medium transition-colors ${
              activeTab === tabKey ? "bg-surface-0 text-ink-strong shadow-sm" : "text-ink-muted hover:text-ink-strong"
            }`}
          >
            {t(tabKey === "main" ? "model.manager.tab_main" : "model.manager.tab_vision")}
          </button>
        ))}
      </div>
      <div className="flex-1" />
      <button
        onClick={onClose}
        data-testid="model-manager-close"
        aria-label={t("action.close")}
        className="w-11 h-11 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-strong hover:bg-surface-3"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );

  /* 详情正文(桌面放右栏、窄屏放子页——同一份,宽度差异全靠 PresetDetail / CustomDetail 里的 md: 类) */
  const detail = (
    <>
      {!selectedPreset && !selectedCustom && (
        <div className="text-label text-ink-faint py-8 text-center">{t("model.manager.no_selection")}</div>
      )}
      {selectedPreset && (
        <PresetDetail
          key={selectedPreset.id}
          preset={selectedPreset}
          keyConfigured={!!presetKeyFlags[selectedPreset.id]}
          isActive={selectedPreset.id === activeProviderId}
          shownModel={selectedPreset.id === activeProviderId ? activeModel || selectedPreset.defaultModel : selectedPreset.defaultModel}
          overlayEntry={overlay[selectedPreset.id]}
          onActivate={activateModel}
          onReload={load}
        />
      )}
      {selectedCustom && (
        <CustomDetail
          key={selectedCustom.id}
          custom={selectedCustom}
          isActive={selectedCustom.id === activeProviderId}
          activeModel={selectedCustom.id === activeProviderId ? activeModel : ""}
          onActivate={activateModel}
          onReload={load}
          onAskDelete={(rect) => setConfirmDelete({ id: selectedCustom.id, label: selectedCustom.label, rect })}
        />
      )}
    </>
  );

  return (
    <div className={OVERLAY_CLS} onClick={onClose} data-testid="model-manager-modal">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("model.manager.title")}
        tabIndex={-1}
        className={panelCls("md:w-[min(880px,94vw)]")}
        onClick={(e) => e.stopPropagation()}
      >
        {activeTab === "vision" ? (
          /* ---------- 看图 tab:单列(自设置抽屉原样迁入;需要全表 customs)。窄屏 = 全屏滚动页 ---------- */
          <>
            {header}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              <ModelVisionTab
                activeProvider={activeProviderId}
                activeModel={activeModel}
                presets={presets}
                customProviders={customs}
                onProvidersChanged={() => void load()}
              />
            </div>
          </>
        ) : isNarrow ? (
          /* ---------- 主模型 tab · 窄屏:全屏两级导航。列表层常驻(保住滚动位置与搜索词),子页盖在上面 ---------- */
          <div className="relative flex-1 min-h-0">
            {/* 子页在场时整层 inert:Tab / 读屏 / 点击都摸不到被盖住的行 */}
            <div className="absolute inset-0 flex flex-col" inert={view.kind !== "list"}>
              {header}
              <NarrowProviderList
                presets={presets}
                customs={llmCustoms}
                presetKeyFlags={presetKeyFlags}
                activeProviderId={activeProviderId}
                activeModel={activeModel}
                activeLabel={activePreset?.label ?? activeCustom?.label ?? activeProviderId}
                activeKeyed={activePreset ? !!presetKeyFlags[activePreset.id] : !!activeCustom?.hasApiKey}
                onOpen={(id) => {
                  setSelectedId(id);
                  navigate({ type: "open", id });
                }}
                onAddCustom={() => navigate({ type: "add-custom" })}
              />
            </div>
            {view.kind === "detail" && (
              <NarrowSubPage onBack={goBack} onClose={onClose} title={selectedPreset?.label ?? selectedCustom?.label ?? ""}>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4" data-testid="model-manager-detail">
                  {detail}
                </div>
              </NarrowSubPage>
            )}
            {view.kind === "add-custom" && (
              <NarrowSubPage onBack={goBack} onClose={onClose} title={t("model.manager.add_custom")}>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
                  <div className="surface-card p-4">
                    <CustomProviderForm
                      kind="llm"
                      testPrefix="mm-custom"
                      onSaved={(created) => {
                        setSelectedId(created.id);
                        navigate({ type: "saved", id: created.id });
                        void load();
                        window.dispatchEvent(new Event("llm-config-changed"));
                      }}
                      onCancel={goBack}
                    />
                  </div>
                </div>
              </NarrowSubPage>
            )}
          </div>
        ) : (
          /* ---------- 主模型 tab:双栏(桌面 ≥768,DOM 与类名同改前) ---------- */
          <>
            {header}
            <div className="flex-1 min-h-0 flex flex-row">
              <MainTabPane
                presets={presets}
                customs={llmCustoms}
                presetKeyFlags={presetKeyFlags}
                activeProviderId={activeProviderId}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onReload={load}
                detail={detail}
              />
            </div>
          </>
        )}
      </div>
      {confirmDelete && (
        <ConfirmCard
          anchorRect={confirmDelete.rect}
          message={t("settings.delete_custom_confirm", { name: confirmDelete.label })}
          danger
          confirmLabel={t("action.delete")}
          testid="model-manager-delete-confirm"
          onConfirm={() => void handleDeleteCustom(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

/* ---------- 主模型 tab 双栏(桌面 ≥768;独立子组件:列表自己的搜索 / 新建表单 state 随它走) ---------- */

interface MainTabPaneProps {
  presets: ProviderPresetInfo[];
  customs: CustomProvider[];
  presetKeyFlags: Record<string, boolean>;
  activeProviderId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onReload: () => Promise<void>;
  /** 右栏正文(父组件按 selectedId 算好——窄屏子页用的是同一份;删除确认也由父组件持有) */
  detail: ReactNode;
}

function MainTabPane({
  presets,
  customs,
  presetKeyFlags,
  activeProviderId,
  selectedId,
  onSelect,
  onReload,
  detail,
}: MainTabPaneProps) {
  const t = useLang();
  const [search, setSearch] = useState("");
  const [showCustomForm, setShowCustomForm] = useState(false);

  const q = search.trim().toLowerCase();
  const filteredPresets = q
    ? presets.filter((p) => p.label.toLowerCase().includes(q) || p.id.toLowerCase().includes(q) || (p.note ?? "").toLowerCase().includes(q))
    : presets;
  const filteredCustoms = q ? customs.filter((c) => c.label.toLowerCase().includes(q)) : customs;

  const rowCls = (selected: boolean) =>
    `w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left transition-colors shrink-0 ${
      selected ? "bg-brand/[0.1] text-ink-strong" : "text-ink-muted hover:bg-ink/[0.05] hover:text-ink-strong"
    }`;

  const dotCls = (active: boolean, keyed: boolean) =>
    `w-2 h-2 rounded-full shrink-0 ${active ? "bg-brand" : keyed ? "bg-ink/40" : "bg-ink/15"}`;

  const statusTip = (active: boolean, keyed: boolean) =>
    active ? t("model.manager.active") : keyed ? t("model.manager.key_set") : t("model.manager.no_key");

  return (
    <>
      {/* 左列表(含搜索 + 新建自定义的折叠表单)。窄屏不走这里——见 NarrowProviderList */}
      <div className="shrink-0 w-60 flex flex-col min-h-0 border-r border-[var(--border-faint)]">
        <div className="p-2 pb-1.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("model.manager.search")}
              data-testid="model-manager-search"
              className="w-full bg-surface-1 text-ink text-label rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none pl-7 pr-2 py-1.5 placeholder:text-ink-faint"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 overflow-y-auto px-2 pb-2 min-h-0" data-testid="model-manager-list">
          {filteredPresets.map((p) => {
            const active = p.id === activeProviderId;
            const keyed = !!presetKeyFlags[p.id];
            return (
              <button key={p.id} onClick={() => onSelect(p.id)} className={rowCls(selectedId === p.id)} data-testid={`mm-provider-${p.id}`} title={statusTip(active, keyed)}>
                <span className={dotCls(active, keyed)} aria-hidden />
                <span className="truncate text-label flex-1">{p.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-brand shrink-0" aria-label={t("model.manager.active")} />}
              </button>
            );
          })}
          {filteredCustoms.length > 0 && (
            <div className="px-1.5 pt-2 pb-0.5 text-caption font-bold text-ink-faint shrink-0">{t("model.manager.group_custom")}</div>
          )}
          {filteredCustoms.map((c) => {
            const active = c.id === activeProviderId;
            return (
              <button key={c.id} onClick={() => onSelect(c.id)} className={rowCls(selectedId === c.id)} data-testid={`mm-provider-${c.id}`} title={statusTip(active, c.hasApiKey)}>
                <span className={dotCls(active, c.hasApiKey)} aria-hidden />
                <Wrench className="w-3 h-3 shrink-0 text-ink-faint" aria-hidden />
                <span className="truncate text-label flex-1">{c.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-brand shrink-0" aria-label={t("model.manager.active")} />}
              </button>
            );
          })}
          {/* 筛空提示:搜索词对不上任何 provider(或真的一家都没有)时此前什么都不渲染,像列表坏了 */}
          {filteredPresets.length === 0 && filteredCustoms.length === 0 && (
            <div className="w-full px-2 py-6 text-center text-label text-ink-muted shrink-0" data-testid="model-manager-empty">
              {t("model.manager.empty")}
            </div>
          )}
          <button
            onClick={() => setShowCustomForm((s) => !s)}
            className="shrink-0 w-full flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-dashed border-[var(--border)] text-ink-muted hover:border-ink-muted hover:text-ink-strong text-label transition-colors"
            data-testid="mm-add-custom"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden />
            {t("model.manager.add_custom")}
          </button>
        </div>
        {showCustomForm && (
          <div className="p-2 border-t border-[var(--border-faint)] shrink-0 overflow-y-auto">
            <CustomProviderForm
              kind="llm"
              testPrefix="mm-custom"
              onSaved={(created) => {
                setShowCustomForm(false);
                onSelect(created.id);
                void onReload();
                window.dispatchEvent(new Event("llm-config-changed"));
              }}
              onCancel={() => setShowCustomForm(false)}
            />
          </div>
        )}
      </div>

      {/* 右详情 */}
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto p-4 space-y-4" data-testid="model-manager-detail">
        {detail}
      </div>
    </>
  );
}

/* ---------- 窄屏(<768):全屏两级导航 ---------- */

/** 窄屏子页(详情 / 新建):盖在列表层上的全屏一层——返回头 + 正文;进场转场尊重 reduce-motion */
function NarrowSubPage({
  onBack,
  onClose,
  title,
  children,
}: {
  onBack: () => void;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const t = useLang();
  return (
    <div className="absolute inset-0 flex flex-col bg-surface-0 motion-safe:animate-page-enter">
      {/* 高度与列表页头部对齐(44px 命中 + 上下 4px 内边距):两层切换时分隔线不跳 */}
      <div className="shrink-0 flex items-center gap-1 px-2 py-1 border-b border-[var(--border)]">
        <button
          type="button"
          onClick={onBack}
          autoFocus
          data-testid="mm-narrow-back"
          aria-label={t("model.manager.back")}
          className="w-11 h-11 shrink-0 -ml-1 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-strong active:bg-surface-3"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 text-body font-bold text-ink-strong truncate">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          data-testid="mm-narrow-close"
          aria-label={t("action.close")}
          className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-strong hover:bg-surface-3"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  );
}

/**
 * 窄屏列表页(两级导航的第一级):「正在使用」卡 + 吸顶搜索 + 预设 / 自定义纵向列表 + 新建。
 * 状态语法沿用桌面:圆点(激活=品牌色 / 已配 key=深 / 未配=浅)、激活行带勾;触屏没有 hover 提示,
 * 所以「已配 key」直接写成行尾小字。
 */
function NarrowProviderList({
  presets,
  customs,
  presetKeyFlags,
  activeProviderId,
  activeModel,
  activeLabel,
  activeKeyed,
  onOpen,
  onAddCustom,
}: {
  presets: ProviderPresetInfo[];
  customs: CustomProvider[];
  presetKeyFlags: Record<string, boolean>;
  activeProviderId: string;
  activeModel: string;
  activeLabel: string;
  activeKeyed: boolean;
  onOpen: (id: string) => void;
  onAddCustom: () => void;
}) {
  const t = useLang();
  const [search, setSearch] = useState("");

  const q = search.trim().toLowerCase();
  const filteredPresets = q
    ? presets.filter((p) => p.label.toLowerCase().includes(q) || p.id.toLowerCase().includes(q) || (p.note ?? "").toLowerCase().includes(q))
    : presets;
  const filteredCustoms = q ? customs.filter((c) => c.label.toLowerCase().includes(q)) : customs;

  const dotCls = (active: boolean, keyed: boolean) =>
    `w-2 h-2 rounded-full shrink-0 ${active ? "bg-brand" : keyed ? "bg-ink/40" : "bg-ink/15"}`;
  const rowCls = "w-full min-h-12 flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors active:bg-ink/[0.06]";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain" data-testid="mm-narrow-scroll">
      {/* 正在使用:新用户一眼知道「该去哪填 key」(点 = 进它的详情);搜索时让位给结果 */}
      {q === "" && (
        <button
          type="button"
          onClick={() => onOpen(activeProviderId)}
          data-testid="mm-active-card"
          className="surface-card w-[calc(100%-2rem)] mx-4 mt-3 px-4 py-3 flex items-center gap-3 text-left active:opacity-80 transition-opacity"
        >
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 min-w-0">
              <span className={dotCls(true, activeKeyed)} aria-hidden />
              <span className="text-body font-bold text-ink-strong truncate">{activeLabel}</span>
              <span className="text-caption font-bold text-brand shrink-0">{t("model.manager.active")}</span>
            </span>
            {/* 第二行与名称对齐:缩进 = 圆点宽 + 间距 */}
            <span className="block mt-0.5 pl-4 text-label text-ink-muted font-mono truncate">
              {activeModel || t("model.manager.model_unselected")}
              {activeKeyed ? "" : ` · ${t("model.manager.no_key")}`}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-ink-faint shrink-0" aria-hidden />
        </button>
      )}

      {/* 吸顶搜索:列表再长,搜索框始终在手边 */}
      <div className="sticky top-0 bg-surface-0 px-4 pt-3 pb-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("model.manager.search")}
            data-testid="model-manager-search"
            className="w-full h-11 bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none pl-10 pr-3 placeholder:text-ink-faint"
          />
        </div>
      </div>

      <div className="px-2 pb-3 flex flex-col gap-0.5" data-testid="model-manager-list">
        {filteredPresets.length > 0 && (
          <div className="px-3 pt-1 pb-1 text-caption font-bold text-ink-faint">{t("model.manager.group_presets")}</div>
        )}
        {filteredPresets.map((p) => {
          const active = p.id === activeProviderId;
          const keyed = !!presetKeyFlags[p.id];
          return (
            <button key={p.id} type="button" onClick={() => onOpen(p.id)} className={rowCls} data-testid={`mm-provider-${p.id}`}>
              <span className={dotCls(active, keyed)} aria-hidden />
              <span className="truncate flex-1 text-body text-ink-strong">{p.label}</span>
              {active ? (
                <Check className="w-4 h-4 text-brand shrink-0" aria-label={t("model.manager.active")} />
              ) : keyed ? (
                <span className="text-caption text-ink-muted shrink-0">{t("model.manager.key_set")}</span>
              ) : null}
              <ChevronRight className="w-4 h-4 text-ink-faint shrink-0" aria-hidden />
            </button>
          );
        })}
        {filteredCustoms.length > 0 && (
          <div className="px-3 pt-3 pb-1 text-caption font-bold text-ink-faint">{t("model.manager.group_custom")}</div>
        )}
        {filteredCustoms.map((c) => {
          const active = c.id === activeProviderId;
          return (
            <button key={c.id} type="button" onClick={() => onOpen(c.id)} className={rowCls} data-testid={`mm-provider-${c.id}`}>
              <span className={dotCls(active, c.hasApiKey)} aria-hidden />
              <Wrench className="w-3.5 h-3.5 shrink-0 text-ink-faint" aria-hidden />
              <span className="truncate flex-1 text-body text-ink-strong">{c.label}</span>
              {active ? (
                <Check className="w-4 h-4 text-brand shrink-0" aria-label={t("model.manager.active")} />
              ) : c.hasApiKey ? (
                <span className="text-caption text-ink-muted shrink-0">{t("model.manager.key_set")}</span>
              ) : null}
              <ChevronRight className="w-4 h-4 text-ink-faint shrink-0" aria-hidden />
            </button>
          );
        })}
        {/* 筛空提示:与桌面同一条文案(同 testid,两处只渲染其一) */}
        {filteredPresets.length === 0 && filteredCustoms.length === 0 && (
          <div className="w-full px-2 py-6 text-center text-label text-ink-muted shrink-0" data-testid="model-manager-empty">
            {t("model.manager.empty")}
          </div>
        )}
        <button
          type="button"
          onClick={onAddCustom}
          data-testid="mm-add-custom"
          className="mt-2 w-full min-h-12 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-dashed border-[var(--border)] text-ink-muted hover:border-ink-muted hover:text-ink-strong text-label transition-colors active:bg-ink/[0.06]"
        >
          <Plus className="w-4 h-4" aria-hidden />
          {t("model.manager.add_custom")}
        </button>
      </div>
    </div>
  );
}

/* ---------- 预设详情 ---------- */

function PresetDetail({
  preset,
  keyConfigured,
  isActive,
  shownModel,
  overlayEntry,
  onActivate,
  onReload,
}: {
  preset: ProviderPresetInfo;
  keyConfigured: boolean;
  isActive: boolean;
  shownModel: string;
  overlayEntry?: { added: CustomProvider["models"]; fetchedAt?: string };
  onActivate: (providerId: string, modelId: string) => void;
  onReload: () => Promise<void>;
}) {
  const t = useLang();
  const [keyInput, setKeyInput] = useState("");
  const [keySavedAt, setKeySavedAt] = useState(0);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);
  const [showDiscovery, setShowDiscovery] = useState(false);

  const selectedEntry = preset.models.find((m) => m.id === shownModel) ?? null;
  const note = modelMetaNote(selectedEntry);

  const saveKey = async () => {
    const v = keyInput.trim();
    if (!v) return;
    try {
      await api.setSetting(preset.apiKeySetting as SettingKey, v);
      setKeyInput("");
      setKeySavedAt(Date.now());
      window.dispatchEvent(new Event("llm-config-changed"));
      await onReload();
    } catch {
      /* 保存失败静默(输入保留) */
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.testProvider(preset.id, shownModel);
      setTestResult(r);
    } catch (e) {
      setTestResult({ ok: false, detail: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`w-2 h-2 rounded-full shrink-0 ${isActive ? "bg-brand" : keyConfigured ? "bg-ink/40" : "bg-ink/15"}`} aria-hidden />
        {/* 窄屏子页标题栏已经写着名字:这里只在 md 起再显示一遍 */}
        <span className="hidden md:inline text-body font-bold text-ink-strong">{preset.label}</span>
        {preset.note && <span className="text-caption text-ink-faint">{preset.note}</span>}
      </div>

      {preset.baseUrl && (
        <div>
          <div className={SECTION_HEADING_CLS}>Base URL</div>
          <div className={NARROW_CARD_CLS}>
            <code className="text-label text-ink-muted font-mono break-all">{preset.baseUrl}</code>
          </div>
        </div>
      )}

      {/* key 行:password 输入,失焦即存;已配置态只显布尔芯片,永不回显明文。
          窄屏(<md)整组是一张卡片、输入框全宽 44px;md 起回到平铺——窄屏类不带前缀、桌面类带 md: 前缀 */}
      <section>
        <div className={SECTION_HEADING_CLS}>{t("settings.apikey")}</div>
        <div className={NARROW_CARD_CLS}>
        <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2">
          {keyConfigured && (
            <span className="text-label text-brand inline-flex items-center gap-1 shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {t("settings.key.configured")}
            </span>
          )}
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onBlur={() => void saveKey()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveKey();
              }
            }}
            placeholder={keyConfigured ? t("settings.key.overwrite_ph") : t("settings.key.paste_ph")}
            data-testid="mm-key-input"
            className="w-full min-h-11 md:w-auto md:min-h-0 md:flex-1 md:min-w-[10rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none transition-colors placeholder:text-ink-faint px-2.5 py-1.5"
          />
          <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 md:min-h-0 md:inline items-center text-label text-brand hover:underline md:whitespace-nowrap">
            {t("settings.key.get")}
          </a>
          {keySavedAt > 0 && (
            <span className="text-caption text-brand inline-flex items-center gap-0.5 shrink-0">
              <Check className="w-3 h-3" aria-hidden />
              {t("model.manager.key_saved")}
            </span>
          )}
        </div>
        </div>
      </section>

      {/* 模型行:选定即激活。窄屏:下拉 / 测试钮 / 拉取 纵向全宽,拉取面板由分隔线引出 */}
      <section>
        <div className={SECTION_HEADING_CLS}>{t("settings.model")}</div>
        <div className={NARROW_CARD_CLS}>
        <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2">
          <select
            value={shownModel}
            onChange={(e) => onActivate(preset.id, e.target.value)}
            data-testid="mm-model-select"
            aria-label={t("settings.model")}
            className="w-full min-h-11 md:w-auto md:min-h-0 md:flex-1 md:min-w-[12rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none px-2.5 py-1.5"
          >
            {preset.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
                {m.status === "deprecated" ? " (deprecated)" : ""}
              </option>
            ))}
          </select>
          <button
            onClick={() => void handleTest()}
            disabled={testing}
            data-testid="mm-test-btn"
            className="btn-3d-neutral w-full min-h-11 md:w-auto md:min-h-0 px-3 py-1.5 text-label disabled:opacity-40 shrink-0"
          >
            {testing ? t("settings.testing") : t("settings.test")}
          </button>
          <button
            onClick={() => setShowDiscovery((s) => !s)}
            data-testid="mm-discover-toggle"
            className="inline-flex min-h-11 md:min-h-0 md:inline items-center text-label text-accent hover:underline md:whitespace-nowrap shrink-0"
          >
            {t("settings.models.discover")}
          </button>
        </div>
        {note && <div className="text-caption text-ink-faint mt-1 tabular-nums">{note}</div>}
        {testResult && (
          <div className={`text-label mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 ${testResult.ok ? "text-brand" : "text-warning"}`}>
            {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> : <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {testResult.detail}
          </div>
        )}
        {showDiscovery && (
          <div className="mt-3 border-t border-[var(--border-faint)] pt-3 md:mt-0 md:rounded-lg md:border md:bg-surface-1 md:p-3">
            <ModelDiscoveryPanel
              providerId={preset.id}
              existingModels={preset.models}
              removableModels={overlayEntry?.added ?? []}
              customProvider={null}
              onApplied={() => void onReload()}
            />
          </div>
        )}
        </div>
      </section>
    </div>
  );
}

/* ---------- 自定义 provider 详情 ---------- */

function CustomDetail({
  custom,
  isActive,
  activeModel,
  onActivate,
  onReload,
  onAskDelete,
}: {
  custom: CustomProvider;
  isActive: boolean;
  activeModel: string;
  onActivate: (providerId: string, modelId: string) => void;
  onReload: () => Promise<void>;
  onAskDelete: (rect: DOMRect) => void;
}) {
  const t = useLang();
  const [keyInput, setKeyInput] = useState("");
  const [keySavedAt, setKeySavedAt] = useState(0);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);
  const [showDiscovery, setShowDiscovery] = useState(false);
  /** 自由文本模型草稿(null=受控显示 derived 值;输入中走 draft,blur 提交) */
  const [freeModelDraft, setFreeModelDraft] = useState<string | null>(null);
  /** 上下文窗口编辑(仅当前展示模型条目) */
  const shownModelId = isActive ? activeModel || custom.defaultModel : custom.defaultModel;
  const shownEntry = custom.models.find((m) => m.id === shownModelId) ?? null;
  const [windowDraft, setWindowDraft] = useState<string>(shownEntry?.contextWindow ? String(shownEntry.contextWindow) : "");
  const [windowSaving, setWindowSaving] = useState(false);
  const note = modelMetaNote(shownEntry);

  const saveKey = async () => {
    const v = keyInput.trim();
    if (!v) return;
    try {
      await api.updateCustomProvider(custom.id, { apiKey: v });
      setKeyInput("");
      setKeySavedAt(Date.now());
      window.dispatchEvent(new Event("llm-config-changed"));
      await onReload();
    } catch {
      /* 忽略 */
    }
  };

  const commitFreeModel = async () => {
    if (freeModelDraft === null) return;
    const v = freeModelDraft.trim();
    setFreeModelDraft(null);
    if (!v || v === shownModelId) return;
    onActivate(custom.id, v);
  };

  /** 上下文窗口保存(写回该模型条目;128k/1m 后缀解析与旧抽屉同款) */
  const saveWindow = async () => {
    const raw = windowDraft.trim().replace(/[,\s_]/g, "");
    const m = /^(\d+)([km]?)$/i.exec(raw);
    if (raw !== "" && !m) return;
    const mult = m?.[2]?.toLowerCase() === "k" ? 1000 : m?.[2]?.toLowerCase() === "m" ? 1_000_000 : 1;
    const parsed = raw === "" || !m ? null : Math.max(1, Math.round(parseInt(m[1]!, 10) * mult));
    setWindowSaving(true);
    try {
      const models = custom.models.map((en) => (en.id === shownModelId ? { ...en, contextWindow: parsed } : en));
      await api.updateCustomProvider(custom.id, { models });
      await onReload();
      window.dispatchEvent(new Event("llm-config-changed"));
    } catch {
      /* 忽略 */
    } finally {
      setWindowSaving(false);
    }
  };

  const toggleVision = async (vision: boolean) => {
    try {
      await api.updateCustomProvider(custom.id, { vision });
      await onReload();
      window.dispatchEvent(new Event("llm-config-changed"));
    } catch {
      /* 忽略 */
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.testProvider(custom.id, shownModelId);
      setTestResult(r);
    } catch (e) {
      setTestResult({ ok: false, detail: e instanceof Error ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`w-2 h-2 rounded-full shrink-0 ${isActive ? "bg-brand" : custom.hasApiKey ? "bg-ink/40" : "bg-ink/15"}`} aria-hidden />
        <Wrench className="w-3.5 h-3.5 text-ink-faint shrink-0" aria-hidden="true" />
        <span className="hidden md:inline text-body font-bold text-ink-strong">{custom.label}</span>
        <button
          onClick={(e) => onAskDelete((e.currentTarget as HTMLElement).getBoundingClientRect())}
          data-testid="mm-delete-custom"
          className="inline-flex min-h-11 md:min-h-0 md:inline items-center text-label text-ink-muted hover:text-warning ml-auto"
        >
          {t("action.delete")}
        </button>
      </div>

      <div>
        <div className={SECTION_HEADING_CLS}>Base URL</div>
        <div className={NARROW_CARD_CLS}>
          <code className="text-label text-ink-muted font-mono break-all">{custom.baseUrl}</code>
        </div>
      </div>

      <section>
        <div className={SECTION_HEADING_CLS}>{t("settings.apikey")}</div>
        <div className={NARROW_CARD_CLS}>
        <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2">
          {custom.hasApiKey && (
            <span className="text-label text-brand inline-flex items-center gap-1 shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {t("settings.key.configured")}
            </span>
          )}
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onBlur={() => void saveKey()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void saveKey();
              }
            }}
            placeholder={custom.hasApiKey ? t("settings.key.overwrite_ph") : t("settings.custom.apikey_ph")}
            data-testid="mm-key-input-custom"
            className="w-full min-h-11 md:w-auto md:min-h-0 md:flex-1 md:min-w-[10rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none transition-colors placeholder:text-ink-faint px-2.5 py-1.5"
          />
          {keySavedAt > 0 && (
            <span className="text-caption text-brand inline-flex items-center gap-0.5 shrink-0">
              <Check className="w-3 h-3" aria-hidden />
              {t("model.manager.key_saved")}
            </span>
          )}
        </div>
        </div>
      </section>

      {/* 模型行:多模型下拉 / 单模型自由文本;提交即激活。窄屏纵向全宽(模型 id 长,不与按钮抢一行) */}
      <section>
        <div className={SECTION_HEADING_CLS}>{t("settings.model")}</div>
        <div className={NARROW_CARD_CLS}>
        <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2">
          {custom.models.length > 1 ? (
            <select
              value={shownModelId}
              onChange={(e) => onActivate(custom.id, e.target.value)}
              data-testid="mm-model-select-custom"
              aria-label={t("settings.model")}
              className="w-full min-h-11 md:w-auto md:min-h-0 md:flex-1 md:min-w-[12rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none px-2.5 py-1.5"
            >
              {custom.models.map((m) => (
                <option key={m.id} value={m.id}>{m.id}</option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={freeModelDraft ?? shownModelId}
              onChange={(e) => setFreeModelDraft(e.target.value)}
              onBlur={() => void commitFreeModel()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitFreeModel();
                }
              }}
              placeholder={t("settings.custom.model_ph")}
              data-testid="mm-model-input-custom"
              className="w-full min-h-11 md:w-auto md:min-h-0 md:flex-1 md:min-w-[12rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none transition-colors placeholder:text-ink-faint px-2.5 py-1.5 font-mono"
            />
          )}
          <button
            onClick={() => void handleTest()}
            disabled={testing}
            data-testid="mm-test-btn-custom"
            className="btn-3d-neutral w-full min-h-11 md:w-auto md:min-h-0 px-3 py-1.5 text-label disabled:opacity-40 shrink-0"
          >
            {testing ? t("settings.testing") : t("settings.test")}
          </button>
          {custom.protocol === "openai-compatible" && (
            <button
              onClick={() => setShowDiscovery((s) => !s)}
              data-testid="mm-discover-toggle-custom"
              className="inline-flex min-h-11 md:min-h-0 md:inline items-center text-label text-accent hover:underline md:whitespace-nowrap shrink-0"
            >
              {t("settings.models.discover")}
            </button>
          )}
        </div>
        {note && <div className="text-caption text-ink-faint mt-1 tabular-nums">{note}</div>}
        {testResult && (
          <div className={`text-label mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 ${testResult.ok ? "text-brand" : "text-warning"}`}>
            {testResult.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> : <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {testResult.detail}
          </div>
        )}
        </div>
      </section>

      {/* 上下文窗口编辑(写回模型条目;目录回填有值的场景一般无需手填)。窄屏:数字短,输入框与保存钮同行、都 44px */}
      <section>
        <div className={SECTION_HEADING_CLS}>{t("settings.custom.windowLabel")}</div>
        <div className={NARROW_CARD_CLS}>
        <div className="flex md:flex-wrap md:items-center gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={windowDraft}
            onChange={(e) => setWindowDraft(e.target.value)}
            placeholder={t("settings.custom.windowPh")}
            data-testid="mm-context-window-input"
            className="min-w-0 flex-1 min-h-11 md:min-h-0 md:min-w-[10rem] bg-surface-0 md:bg-surface-1 text-ink text-body rounded-lg border border-[var(--border)] focus:border-brand focus:outline-none transition-colors placeholder:text-ink-faint px-2.5 py-1.5 font-mono tabular-nums"
          />
          <button onClick={() => void saveWindow()} disabled={windowSaving} data-testid="mm-context-window-save" className="btn-3d-neutral shrink-0 min-h-11 md:min-h-0 px-3 py-1.5 text-label disabled:opacity-40">
            {t("settings.custom.save")}
          </button>
        </div>
        <div className="text-caption text-ink-faint mt-1">{t("settings.custom.windowHint")}</div>
        </div>
      </section>

      {/* vision 能力勾选(kind=llm 行声明看图)。勾选框 + 「标题 / 说明」上下两行,窄屏不挤成窄竖栏 */}
      <label className="flex min-h-11 md:min-h-0 items-start gap-2.5 py-1 text-label cursor-pointer select-none" data-testid="mm-vision-toggle">
        <input
          type="checkbox"
          checked={custom.vision}
          onChange={(e) => void toggleVision(e.target.checked)}
          className="mt-0.5 w-4 h-4 shrink-0 rounded accent-brand"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-ink-strong">{t("settings.custom.vision")}</span>
          <span className="block mt-0.5 text-ink-faint">{t("settings.custom.visionHint")}</span>
        </span>
      </label>

      {showDiscovery && (
        <div className="rounded-xl bg-surface-1 border border-[var(--border-faint)] p-3 md:rounded-lg">
          <ModelDiscoveryPanel
            providerId={custom.id}
            existingModels={custom.models}
            removableModels={custom.models}
            customProvider={custom}
            onApplied={() => void onReload()}
          />
        </div>
      )}
    </div>
  );
}
