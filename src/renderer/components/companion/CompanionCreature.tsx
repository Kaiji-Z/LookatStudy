/**
 * CompanionCreature —— v3/v4 单生物:全应用唯一一只伴学,跨栏连续行动。
 *
 * 三重世界:
 *   rail(左栏原生物理世界)—— Matter 飞行体:悬浮巡航(中部空地) + 球避让 +
 *     跨引擎碰撞(可被球拍翻滚) + 天风吹斜/雨中抖水 + 纱帘时落绳栖息;
 *     可被抓住拖拽、扔出去晕眩翻滚再飞回来。
 *   chat(中栏宠物世界)—— 输入框聚焦时落在 composer 上缘右侧(Bongo Cat
 *     逐键拍臂),位置避开文字。
 *   notebook(右栏助教世界)—— 朗读口型同步 + 划线记笔记动作,栖标签行下右上。
 *
 * v4:情境反应(exam/import/review/dayWelcome 由 bus 事件驱动,这里只管
 * 落位)、记忆联动(课程切换后飞到 friction 卡点球旁)、等级徽标(皇冠/光环,
 * 壳层渲染)、宠物音效钩子。触屏=鼠标同款(全部 pointer events)。
 * reduced-motion:物理与跟随旁路,静态贴锚。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Matter from "matter-js";

import {
  companionGrab,
  companionLandSfx,
  companionNodePoint,
  companionNoteTick,
  companionPoke,
  companionSwat,
  getCompanionSnapshot,
  getLastBallTap,
  getLastWhistle,
  getRailWorld,
  subscribeCompanion,
} from "../../lib/companion/bus.ts";
import { useSpeechMouth } from "../../lib/companion/use-mouth.ts";
import {
  bankAngle,
  createFlightWorld,
  pickPerchBase,
  pickRestSpot,
  type BallProbe,
  type FlightWorld,
} from "../../lib/companion/companion-flight.ts";
import { BALL_RADIUS, WIND_STRENGTH, swirlAt, weatherPhysFor } from "../../lib/mapPhysics.js";
import {
  type CompanionPane,
  type CompanionZone,
  type RoamIntentKind,
  CRUISE_OP,
  CRUISE_READ,
  CRUISE_ROAM,
  CRUISE_HOME,
  INTENT_HOLD_MS,
  ROAM_BUCKET_MS,
  celebrationPerch,
  edgeHomeAnchor,
  glideTo,
  manualHomeWander,
  nextRoamPane,
  pickRoamIntent,
  readingAnchorFlex,
  titlebarRoam,
  zoneDrift,
  wanderInPanel,
} from "../../lib/companion/companion-core.js";
import { getReadingRange, getReadingSentenceRange, getLastNoteMarkAnchor } from "../../lib/highlightText.js";
import { onCelebration } from "../../lib/celebration.js";
import { usePrefersReducedMotion } from "../../lib/usePrefersReducedMotion.js";

import { Mascot } from "./Mascot.tsx";

/** 各世界体型(v5 放大:chat 76 / notebook 88 看清口型;rail 天空居民不变)。 */
// v7 近大远小:左栏=远距离(小),中栏=中距离,右栏=近距离(最大,看清口型细节)。
// 跨栏时 Mascot 尺寸带过渡动画(CSS width/height transition),飞行途中就是"变大/变小"本身。
// v13 titlebar=标题栏栖息地专用小形态(44px 适配 T3 51px 窄栏/桌面标题栏)。
const SIZE: Record<"rail" | "chat" | "notebook" | "titlebar", number> = { rail: 76, chat: 96, notebook: 120, titlebar: 44 };

/** 栏内锚点(视口坐标)。 */
type ZoneAnchor = { x: number; y: number };

/** chat 锚点:输入卡上缘右侧上空悬浮(v6 撤掉半身藏卡:拍键手臂全程可见,附近轻漂)。 */
function chatAnchor(): ZoneAnchor | null {
  const card = document.querySelector<HTMLElement>('[data-testid="composer-card"]');
  const el =
    card ??
    document.querySelector<HTMLElement>('[data-testid="composer"]') ??
    document.querySelector<HTMLElement>('[data-testid="composer-nokey"]');
  if (el) {
    const r = el.getBoundingClientRect();
    // 悬在卡片上缘之上(完整可见),右侧避开文字;无卡(nokey 横幅)同款悬停
    return { x: r.right - 78, y: r.top - 44 };
  }
  // v0.36 开屏导师:未选课态没有输入卡 → 兜底锚到引导卡列(BootGuidePanel
  // 挂载即 companionZoneFocus 召唤,生物坐镇中栏当冷启动主持人;卸载即放手回家)
  const boot = document.querySelector<HTMLElement>('[data-companion-anchor="boot-guide"]');
  if (boot) {
    const r = boot.getBoundingClientRect();
    return { x: r.right - 64, y: r.top + 96 };
  }
  return null;
}

/** notebook 锚点:面板右上、标签行之下(正文列居中,右上肩是留白)。朗读跟句时会被
 *  .cp-reading-mark 实时位置覆盖(见 rAF),这是无朗读时的默认栖位。 */
function notebookAnchor(): ZoneAnchor | null {
  const el = document.querySelector<HTMLElement>('[data-testid="notebook-panel"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.right - 64, y: r.top + 84 };
}

export function CompanionCreature({ courseId }: { courseId: string | null }) {
  const snap = useSyncExternalStore(subscribeCompanion, getCompanionSnapshot);
  const mouth = useSpeechMouth(snap.state.talking);
  const reduced = usePrefersReducedMotion();
  const [inTransit, setInTransit] = useState(false);
  /** v6 朗读跟句:正在指句时非 null。side=手指方向(left=生物在句右指左);
   *  pane=mark 所在栏(决定体型:chat 76/notebook 88)。rAF 写 ref,变化才 setState。 */
  const [reading, setReading] = useState<{ dir: "left" | "right" | "up" | "down"; pane: "chat" | "notebook" } | null>(null);
  /** v8 实际栖身栏(rAF 写 ref 变化才 setState):手机回退家/景深尺寸按它,不只看 zone 状态机。
   *  v13 含 titlebar(标题栏栖息地,小形态)。 */
  const [dispZone, setDispZone] = useState<CompanionPane>("rail");
  const dispZoneRef = useRef<CompanionPane>("rail");
  const readingRef = useRef<{ dir: "left" | "right" | "up" | "down"; pane: "chat" | "notebook" } | null>(null);
  // v11.5 整句零遮挡:所有锚点候选都压句(极端窄屏)时半透明让出可读性
  const [occluding, setOccluding] = useState(false);
  const occludeRef = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const flightRef = useRef<FlightWorld | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  /** v0.18 上一帧位置(喷焰速度/方向计算) */
  const prevPosRef = useRef<{ x: number; y: number } | null>(null);
  // v13 起可能记 titlebar(起飞检测只比前后值,类型放宽到栏并集)
  const zoneRef = useRef<CompanionZone | CompanionPane>(snap.state.zone);
  const swatLatchRef = useRef(false);
  /** v13 用户手放落点(拖出标题栏松手):{x,y}+pane,留在原地小范围徘徊;
   *  rail 回场(上升沿)时清空——左栏在场时家=左栏,手放落点只在无栏可归时生效 */
  const manualHomeRef = useRef<{ x: number; y: number; pane: "chat" | "notebook" } | null>(null);
  const railOkPrevRef = useRef(false);
  /** v0.18 点球互动:消费过的 ballTap seq(去重)+ 当前生效的应答(飞去/朝左注目) */
  const ballTapSeqRef = useRef(0);
  const ballAckRef = useRef<{ nodeId: string; x: number; y: number; until: number; fired: boolean; fly: boolean } | null>(null);
  const [ballAck, setBallAck] = useState<{ until: number } | null>(null);
  /** v0.18 吹哨召唤:消费过的 whistle seq(去重)+ 当前生效的哨点(rail 局部坐标) */
  const whistleSeqRef = useRef(0);
  const whistleAckRef = useRef<{ x: number; y: number; until: number } | null>(null);
  /** v12 庆祝召唤:答对/解锁带 origin 时飞到事件源(题卡/复习卡/解锁球)旁庆祝,
   *  挂 ~3s 后回落常规链(回家)。pane 由触发瞬间 elementFromPoint 判定。 */
  const celebAckRef = useRef<{ x: number; y: number; until: number; pane: CompanionPane } | null>(null);
  /** 左栏待机空地(中部带,周期重选/记忆卡点覆盖)与下次重选时刻 */
  const perchRef = useRef<{ x: number; y: number } | null>(null);
  const perchDueRef = useRef(0);
  /** 抓取:指针位置/速度采样(最近两帧),rAF 直读 */
  const grabRef = useRef<{ x: number; y: number; vx: number; vy: number; t: number } | null>(null);
  /** 雨天抖水节流 */
  const nextShiverRef = useRef(0);
  /** v10 roam 跨栏游走调度:当前栖身栏 + 决策时间桶(桶切换时决定 留/跨栏) */
  const roamRef = useRef<{ pane: CompanionPane; bucket: number }>({ pane: "rail", bucket: -1 });
  /** v11 roam 目的性意图:复习指点/打量下一课/回访卡点(限时,materials 位置视口坐标) */
  const intentRef = useRef<{ kind: RoamIntentKind; until: number; pos: { x: number; y: number }; fired: boolean } | null>(null);
  /** v11 卡点毕业判定:记忆联动聚焦的卡点节点 id(掌握后从 friction 榜消失→打金勾) */
  const frictionNodeIdRef = useRef<string | null>(null);

  // v10 起飞动效挂**实际栖身栏**(dispZone):操作切栏/roam 跨栏都触发翻越感
  useEffect(() => {
    if (dispZone === zoneRef.current) return;
    zoneRef.current = dispZone;
    if (reduced) return;
    setInTransit(true);
    // v7 起飞:压缩蓄力→弹射 stretch(WAAPI additive),喷焰增强 class 同步 600ms
    wrapRef.current?.animate?.(
      [
        { transform: "scale(1, 1)" },
        { transform: "scale(1.08, 0.86)", offset: 0.3 },
        { transform: "scale(0.96, 1.1)", offset: 0.65 },
        { transform: "scale(1, 1)" },
      ],
      { duration: 620, easing: "cubic-bezier(0.2, 1.4, 0.4, 1)", composite: "add" },
    );
    wrapRef.current?.classList.add("cp-takeoff");
    setTimeout(() => wrapRef.current?.classList.remove("cp-takeoff"), 650);
    const timers = [
      setTimeout(() => setInTransit(false), 950),
      setTimeout(() => {
        const el = wrapRef.current;
        if (!el || dispZone === "rail") return;
        companionLandSfx();
        el.animate?.(
          [
            { transform: "scale(1, 1)" },
            { transform: "scale(1.07, 0.88)", offset: 0.42 },
            { transform: "scale(0.98, 1.03)", offset: 0.72 },
            { transform: "scale(1, 1)" },
          ],
          { duration: 280, easing: "ease-out", composite: "add" },
        );
      }, 940),
    ];
    return () => { for (const t of timers) clearTimeout(t); };
  }, [dispZone, reduced]);

  // 记忆联动:课程切换后查 friction 卡点 → 把待机空地临时钉到卡点球旁 + 指向反应
  useEffect(() => {
    if (!courseId) return;
    let alive = true;
    void window.api
      .getDashboard(courseId)
      .then((d) => {
        if (!alive) return;
        const weak = d?.frictionByNode?.[0];
        if (!weak?.nodeId) return;
        frictionNodeIdRef.current = weak.nodeId;
        const rw = getRailWorld();
        const navRect = rw.nav?.getBoundingClientRect();
        if (!navRect) return;
        for (const { island, container } of rw.sections.values()) {
          const b = island.ball(weak.nodeId);
          if (!b) continue;
          const cr = container.getBoundingClientRect();
          const lx = cr.left - navRect.left + b.body.position.x;
          const ly = cr.top - navRect.top + b.body.position.y;
          perchRef.current = { x: lx, y: Math.max(40, ly - 92) };
          perchDueRef.current = performance.now() + 8000;
          setTimeout(() => { if (alive) companionNodePoint(); }, 1200);
          return;
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [courseId]);

  // v11 卡点毕业:掌握事件(mastery 变化)后查 friction 榜,聚焦节点已消失 → 掏本打金勾
  useEffect(() => {
    const onChanged = (e: Event) => {
      const kind = (e as CustomEvent<string>).detail;
      const nodeId = frictionNodeIdRef.current;
      if (kind !== "mastery" || !nodeId || !courseId) return;
      void window.api
        .getDashboard(courseId)
        .then((d) => {
          const still = d?.frictionByNode?.some((f) => f.nodeId === nodeId);
          if (!still) {
            frictionNodeIdRef.current = null;
            perchDueRef.current = 0; // 解除卡点驻留
            companionNoteTick();
          }
        })
        .catch(() => {});
    };
    window.addEventListener("companion-state-changed", onChanged);
    return () => window.removeEventListener("companion-state-changed", onChanged);
  }, [courseId]);

  // v12 庆祝召唤:答对/解锁(带事件源 origin)→ 飞到源旁庆祝 ~3s 再回落。
  // 答错/其他高光时刻不召唤(wrong 只是原地柔红闪);考试答题中不抢陪考位。
  useEffect(() => {
    return onCelebration((e) => {
      if ((e.kind !== "correct" && e.kind !== "unlock") || !e.origin) return;
      if (getCompanionSnapshot().state.examActive) return;
      const hit = document.elementFromPoint(e.origin.x, e.origin.y);
      if (!hit) return; // 落点取不到元素(锚点屏外/尚未布局)→ 归属不明,不召唤
      const host = hit.closest<HTMLElement>('[data-testid="map-rail"]');
      celebAckRef.current = {
        x: e.origin.x,
        y: e.origin.y,
        until: performance.now() + 3000,
        pane: host ? "rail" : "chat", // map 宿主=rail 世界(解锁球);题卡/复习卡=内容栏
      };
    });
  }, []);

  // 抓取:抓住后全局跟踪指针(不依赖 setPointerCapture,触屏同款);松手算速度
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const g = grabRef.current;
      if (!g) return;
      const t = performance.now();
      const dtms = Math.max(8, t - g.t);
      grabRef.current = {
        x: e.clientX,
        y: e.clientY,
        vx: ((e.clientX - g.x) / dtms) * 16.7,
        vy: ((e.clientY - g.y) / dtms) * 16.7,
        t,
      };
    };
    const onUp = () => {
      const g = grabRef.current;
      if (!g) return;
      grabRef.current = null;
      const speed = Math.hypot(g.vx, g.vy);
      // 扔出:给物理体真实初速 + 晕眩(控制器断开翻滚);慢放=温柔落回
      const flight = flightRef.current;
      if (flight) {
        // v12 松手同步:抓取期间物理停摆,body 还停在**拖拽前**的旧坐标——
        // 不同步的话松手后滑翔目标是旧位置,观感="回原点"。先把刚体搬到
        // 落点(rail 局部坐标,栏内钳制),之后无论去 duty 锚还是回家都是
        // 从落点出发的连续飞行
        const nr = getRailWorld().nav?.getBoundingClientRect();
        if (nr) {
          Matter.Body.setPosition(flight.body, {
            x: Math.min(nr.width - 24, Math.max(24, g.x - nr.left)),
            y: Math.min(nr.height - 24, Math.max(24, g.y - nr.top)),
          });
        }
        if (speed >= 2.5) {
          Matter.Body.setVelocity(flight.body, { x: g.vx * 0.9, y: g.vy * 0.9 });
          flight.throwDizzy(performance.now());
        }
      }
      // v13 手放落点(仅左栏不在场时生效;栏在场时 v12 契约不变=从落点飞回
      // 职责锚/左栏家):松手在标题栏内 → 栖栏游走(清手放落点);松手在栏外
      // → 记为手放落点,原地小范围徘徊,拖回标题栏或栏回场即恢复常规
      const rw = getRailWorld();
      const navR = rw.nav?.getBoundingClientRect() ?? null;
      const railOkNow = !!navR && navR.width > 40 && (rw.visible || getCompanionSnapshot().state.importing);
      if (!railOkNow) {
        const hdr = document.querySelector("header.app-header")?.getBoundingClientRect() ?? null;
        const inTitlebar = !!hdr && g.y >= hdr.top && g.y <= hdr.bottom;
        if (inTitlebar) {
          manualHomeRef.current = null;
        } else {
          const nb = document.querySelector<HTMLElement>('[data-testid="notebook-panel"]')?.getBoundingClientRect() ?? null;
          const pane: "chat" | "notebook" =
            nb && g.x >= nb.left && g.x <= nb.right && g.y >= nb.top && g.y <= nb.bottom ? "notebook" : "chat";
          const ceil = (hdr?.bottom ?? 0) + 80;
          manualHomeRef.current = {
            x: Math.min(Math.max(g.x, 60), window.innerWidth - 60),
            y: Math.min(Math.max(g.y, ceil), window.innerHeight - 60),
            pane,
          };
        }
      }
      companionGrab(false, speed);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  useEffect(() => {
    if (!snap.enabledLoaded || !snap.enabled || snap.petMode) return;
    const wrap = wrapRef.current;
    if (!wrap) return;

    let raf = 0;
    let last = performance.now();
    let navW = 0;
    let navH = 0;
    let angle = 0;
    // 栏矩形缓存:DOM 锚点 60fps 查询太贵(强制布局),150ms 刷新足够跟手
    let rectCacheAt = -1e9;
    let nbRectCache: DOMRect | null = null;
    let hdrBottomCache = 0;
    let railBarBottomCache = 0;
    // v13 标题栏栖息地:header 全矩形(游走轨道)+ 栏内可交互元素矩形集(重叠切透明)
    let hdrRectCache: { left: number; right: number; top: number; bottom: number } | null = null;
    let hdrBtnRectsCache: Array<{ left: number; right: number; top: number; bottom: number }> = [];

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(50, now - last);
      last = now;
      const rw = getRailWorld();
      const nav = rw.nav;
      const navRect = nav?.getBoundingClientRect() ?? null;
      const st = getCompanionSnapshot().state;
      const grabbed = !!grabRef.current;

      // 导入监工:importing 期间即使地图面板隐去也在左栏值守
      const railOk = !!navRect && navRect.width > 40 && (rw.visible || st.importing);
      // v13 手放落点的生存期:左栏回场(上升沿)即失效——有栏可归时家=左栏
      if (railOk && !railOkPrevRef.current) manualHomeRef.current = null;
      railOkPrevRef.current = railOk;

      // ── 栏矩形(duty 栏存在性判定 + 跟句宿主;150ms 节流缓存;v12 起
      //    roam 不再跨栏,chat 矩形仅留作缓存键一致性,nbRect 供 notebook 停靠) ──
      if (now - rectCacheAt > 150) {
        rectCacheAt = now;
        nbRectCache = document.querySelector<HTMLElement>('[data-testid="notebook-panel"]')?.getBoundingClientRect() ?? null;
        // v0.18 标题栏禁入带:应用标题栏(T1/T2 与 T3 窄版同元素)全局生效;
        // v13 同源加挂 header 全矩形(标题栏栖息轨道)与栏内可交互矩形集(重叠透明)
        const hdrRect = document.querySelector("header.app-header")?.getBoundingClientRect() ?? null;
        hdrRectCache = hdrRect
          ? { left: hdrRect.left, right: hdrRect.right, top: hdrRect.top, bottom: hdrRect.bottom }
          : null;
        hdrBottomCache = hdrRect?.bottom ?? 0;
        hdrBtnRectsCache = hdrRect
          ? Array.from(
              document.querySelectorAll<HTMLElement>(
                'header.app-header button, header.app-header [role="button"], header.app-header a, header.app-header input, header.app-header select',
              ),
            ).map((el) => {
              const r = el.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            })
          : [];
        // 左栏另有 tab/课名悬浮条(仅栏内 x 范围),rail 分支单独取 max
        railBarBottomCache = document.querySelector<HTMLElement>('[data-testid="map-rail-topbar"]')?.getBoundingClientRect().bottom ?? 0;
      }
      const nbRect = nbRectCache;
      /** rail 局部坐标的禁入带底线(标题栏与 tab/课名条取深者;-navRect.top 转局部) */
      const railCeilLocal = () => Math.max(hdrBottomCache, railBarBottomCache) - (navRect?.top ?? 0);

      // ── roam 调度:时间桶切换时重估待机地(v12 召回制:nextRoamPane 恒 rail,
      //    桶逻辑保留为意图/素材的触发节拍) ──
      const bucket = Math.floor(now / ROAM_BUCKET_MS);
      if (roamRef.current.bucket !== bucket) {
        roamRef.current = { pane: nextRoamPane(roamRef.current.pane, bucket, railOk ? ["rail"] : []), bucket };
        // v11 目的性:低概率产生"有想法"的意图(素材在场才挑;全在左栏地图上)
        if (railOk && st.zone === "roam") {
          const badge = document.querySelector<HTMLElement>('[data-testid="map-review-badge"]');
          const hasReview = !!badge && badge.className.includes("bg-review/20");
          let nextBall: { x: number; y: number } | null = null;
          for (const { island, container } of rw.sections.values()) {
            const b = island.balls.find((bb) => !bb.body.isStatic); // 锁定球=static
            if (b) {
              const cr = container.getBoundingClientRect();
              nextBall = { x: cr.left + b.body.position.x, y: cr.top + b.body.position.y };
              break;
            }
          }
          const friction = perchDueRef.current > now ? perchRef.current : null;
          const kind = pickRoamIntent(bucket, { hasReview, hasNext: !!nextBall, hasFriction: !!friction });
          if (kind === "review" && badge) {
            const r = badge.getBoundingClientRect();
            intentRef.current = { kind, until: now + INTENT_HOLD_MS, pos: { x: r.right + 44, y: r.bottom + 64 }, fired: false };
            roamRef.current.pane = "rail";
          } else if (kind === "inspect" && nextBall) {
            intentRef.current = { kind, until: now + INTENT_HOLD_MS, pos: { x: nextBall.x + 34, y: nextBall.y - 66 }, fired: false };
            roamRef.current.pane = "rail";
          } else if (kind === "friction" && friction) {
            intentRef.current = { kind, until: now + INTENT_HOLD_MS, pos: { x: friction.x, y: friction.y }, fired: false };
            roamRef.current.pane = "rail";
          }
        }
      }
      const intent = intentRef.current && now < intentRef.current.until ? intentRef.current : null;
      if (intentRef.current && !intent) intentRef.current = null;

      // ── v0.18 点球互动:点课程球 → rail 在场则飞到球旁指向+轻顶;T3 无 rail
      //    → 原地朝左"注目礼"(表情爆发由 bus 的 nodePoint dispatch 负责) ──
      const bt = getLastBallTap();
      if (bt && bt.seq !== ballTapSeqRef.current && !st.examActive) {
        ballTapSeqRef.current = bt.seq;
        let tx: number | null = bt.x;
        let ty: number | null = bt.y;
        if ((tx == null || ty == null) && railOk) {
          // 坐标缺(搜索跳转):从物理岛按 nodeId 定位球
          for (const { island, container } of rw.sections.values()) {
            const b = island.ball(bt.nodeId);
            if (b) {
              const cr = container.getBoundingClientRect();
              tx = cr.left + b.body.position.x;
              ty = cr.top + b.body.position.y;
              break;
            }
          }
        }
        if (railOk && tx != null && ty != null) {
          ballAckRef.current = { nodeId: bt.nodeId, x: tx, y: ty, until: now + 2400, fired: false, fly: true };
          setBallAck({ until: now + 2400 });
        } else {
          ballAckRef.current = { nodeId: bt.nodeId, x: 0, y: 0, until: now + 1600, fired: true, fly: false };
          setBallAck({ until: now + 1600 });
        }
      }
      const ballOk = !!ballAckRef.current && now < ballAckRef.current.until;
      if (ballAckRef.current && !ballOk) {
        ballAckRef.current = null;
        setBallAck(null);
      }
      if (ballOk && ballAckRef.current && !ballAckRef.current.fired) {
        const a = ballAckRef.current;
        a.fired = true;
        // 轻顶一下被点的球(只顶非锁定球;力很小,纯庆祝性拨弄)
        if (a.fly && navRect) {
          for (const { island } of rw.sections.values()) {
            const b = island.ball(a.nodeId);
            if (b && !b.body.isStatic) {
              Matter.Body.applyForce(b.body, b.body.position, { x: 0.0035, y: -0.005 });
              break;
            }
          }
        }
      }

      // ── v0.18 吹哨召唤:点左栏空白处 → 飞到哨点上空挥手应答(爆发由 bus 的
      //    whistle dispatch 负责);坐标转 rail 局部并钳进禁入带之下,防哨点落进标题栏 ──
      const ws = getLastWhistle();
      if (ws && ws.seq !== whistleSeqRef.current && !st.examActive) {
        whistleSeqRef.current = ws.seq;
        if (railOk && navRect) {
          const ceilLocal = railCeilLocal(); // 标题栏禁入带(含轨道 tab/课名条),哨点必须在其下
          whistleAckRef.current = {
            x: Math.min(navRect.width - 44, Math.max(44, ws.x - navRect.left)),
            y: Math.min(navRect.height - 44, Math.max(ceilLocal + 52, ws.y - navRect.top)),
            until: now + 3200,
          };
        }
      }
      const whistleOk = !!whistleAckRef.current && now < whistleAckRef.current.until;
      if (whistleAckRef.current && !whistleOk) whistleAckRef.current = null;
      const celebOk = !!celebAckRef.current && now < celebAckRef.current.until;
      if (celebAckRef.current && !celebOk) celebAckRef.current = null;

      // ── karaoke 跟句(朗读时的语义位置,最高优先) ──
      const readRange = getReadingRange();
      const readMarkEl = readRange ? (readRange.startContainer.parentElement ?? null) : null;
      let target: { x: number; y: number } | null = null;
      let pane: CompanionPane = roamRef.current.pane;
      // v0.19 考试静栖锚:答题阶段才有 exam-timer(不在场时走常规链,绝不隐匿)
      const examTimerRect = st.examActive
        ? document.querySelector<HTMLElement>('[data-testid="exam-timer"]')?.getBoundingClientRect()
        : undefined;

      if (examTimerRect) {
        // ── v0.19 考试静栖:开考钉住计时区陪考(在场但安静,不漫游不物理)。
        //    计时条只在答题阶段挂载;生成中/就绪页探测不到 → 继续常规链,绝不隐匿。
        //    优先级高于抓取:考试中拖伴学无意义,也防 ui-test/真实指针遗留的
        //    stale grab 把陪考位钉死在旧指针坐标 ──
        flightRef.current = null;
        grabRef.current = null; // 陪考期接管,交卷后自然恢复
        pane = "chat";
        // 宽屏:计时条右侧空边距陪考(原行为)。窄屏没有这块边距——x 被钳到屏幕
        // 右缘、y 落进题干区,实测压住题目(2026-09-19 手机端反馈)。改骑总进度条:
        // 考试顶栏是固定条不随题干滚动,锚点钉在进度条填充前沿(答完一题滑一截),
        // 横向钳进"进度文字…计时"之间的空带,永不进题干区。
        let anchor: { x: number; y: number };
        const sideX = examTimerRect.right + 64;
        const barRect =
          sideX <= window.innerWidth - 70
            ? undefined
            : document.querySelector<HTMLElement>('[data-testid="exam-progress-bar"]')?.getBoundingClientRect();
        if (barRect && barRect.width > 0) {
          const fillRight =
            document.querySelector<HTMLElement>('[data-testid="exam-progress-fill"]')?.getBoundingClientRect().right ??
            barRect.left + barRect.width / 2;
          // 行内两元素:左"第N/M题"文字、右计时——骑条横向钳进两者之间的空带
          const timerEl = document.querySelector<HTMLElement>('[data-testid="exam-timer"]');
          const labelEl = timerEl?.previousElementSibling as HTMLElement | null;
          const labelRight = labelEl ? labelEl.getBoundingClientRect().right : barRect.left + 90;
          const minX = labelRight + 46; // 生物半宽 ~38 + 余量
          const maxX = examTimerRect.left - 46;
          const cx = Math.max(minX, Math.min(maxX, fillRight));
          anchor = {
            x: minX <= maxX ? cx : barRect.left + barRect.width / 2, // 极窄兜底:条中央
            y: Math.max(60, barRect.top - 16),
          };
        } else {
          anchor = {
            x: Math.min(sideX, window.innerWidth - 70),
            y: Math.min(examTimerRect.bottom + 56, window.innerHeight - 90),
          };
        }
        const cur = posRef.current ?? anchor;
        target = glideTo(cur, anchor, dt, CRUISE_OP);
        angle = Math.max(-0.15, Math.min(0.15, (target.x - cur.x) * 0.008));
      } else if (grabbed) {
        // ── 抓取中:指针就是全世界(任何 zone 都直接拖拽) ──
        const g = grabRef.current!;
        flightRef.current = null; // 物理旁路,松手再按 zone 重建
        target = { x: g.x, y: g.y };
        angle = Math.max(-0.5, Math.min(0.5, g.vx * 0.04));
        pane = dispZoneRef.current;
      } else if (readMarkEl && readRange) {
        // v10 句尾右下角跟随:mark = 高亮句最后一行片段(Range.getClientRects 末位
        // 非零矩形)——生物栖在最后一个字的右下方,指住它;窄屏也全程钳在面板内
        const host = readMarkEl.closest<HTMLElement>('[data-testid="notebook-panel"], [data-testid="chat-stream"]');
        const pr = host?.getBoundingClientRect();
        // v0.28 避让范围=**整条显示句**的行盒(readingSentenceRange):v11.4 起
        // mark 只覆盖"已播前缀",长句被强断成多块时若只让开前缀,身体会压住同一句
        // 的已高亮未读行(实测踩过:occluding=false 却整个盖住两句正文)。句组
        // Range 未登记(旧锚残留清理窗口)时回退前缀 Range,行为同旧版。
        const avoidRange = getReadingSentenceRange() ?? readRange;
        const rects = avoidRange.getClientRects();
        // v11.5 障碍物=高亮句**全部行盒**(多行句每行都算,只取首末会被上半身压住中间行)
        const sentLines: Array<{ left: number; right: number; top: number; bottom: number }> = [];
        for (let i = 0; i < rects.length; i++) {
          const r = rects[i]!;
          if (r.width > 1 && r.height > 1) {
            sentLines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
          }
        }
        const tail = sentLines.length ? sentLines[sentLines.length - 1]! : null;
        const head = sentLines.length ? sentLines[0]! : null;
        const fb = avoidRange.getBoundingClientRect();
        const inChat = !!host?.closest('[data-testid="chat-stream"]');
        const zoneSize = inChat ? SIZE.chat : SIZE.notebook;
        pane = inChat ? "chat" : "notebook";
        if (pr && (tail || fb.width > 0)) {
          // v11.5 整句零遮挡:候选(右侧/左侧/正下/正上)逐一 vs **全部行盒**校验,
          // 指向 dir 随方位(下方→指上);全撞时最小遮挡+半透明(occluding)
          const pos = readingAnchorFlex(
            { left: fb.left, right: fb.right, top: fb.top, bottom: fb.bottom },
            pr,
            zoneSize,
            { first: head ?? undefined, last: tail ?? undefined },
            sentLines,
          );
          const next = { dir: pos.dir, pane };
          if (readingRef.current?.dir !== next.dir || readingRef.current?.pane !== next.pane) {
            readingRef.current = next;
            setReading(next);
          }
          if (occludeRef.current !== pos.occluding) {
            occludeRef.current = pos.occluding;
            setOccluding(pos.occluding);
          }
          if (reduced) {
            target = pos;
            angle = 0;
          } else {
            // 限速滑翔跟句:换句/滚动都是看得见的飞行,不闪现
            const cur = posRef.current ?? { x: pos.x, y: pos.y };
            target = glideTo(cur, pos, dt, CRUISE_READ, 110);
            angle = pos.dir === "left" ? -0.07 : pos.dir === "right" ? 0.07 : 0; // 侧向微倾,竖向不倾
          }
        } else {
          // v0.18 跟句悬空兜底(永不隐身):mark 节点被卸载/换掉(切课/切线程/
          // T3 换栏/ReactMarkdown 重渲染)后,全局 readingRange 可能残留 detached
          // Range——面板卸载清理曾因"cleanup 前 ref 已被置空"而自废(v0.18 已在
          // 两面板修),mark 节点被换且无人重标的路径仍可能短暂悬空。本分支若不
          // 兜底,target 滞留 null → opacity 0 隐身(v9"常驻绝不隐匿"在此被旁路;
          // 记笔记分支 v11.1 已有同款守卫)。处置:清跟句视觉态,在宿主面板(或
          // 整窗)游弋,等 karaoke 层自愈。
          if (readingRef.current !== null) {
            readingRef.current = null;
            setReading(null);
          }
          if (occludeRef.current) {
            occludeRef.current = false;
            setOccluding(false);
          }
          // v12:跟句悬空兜底不再游进面板正文(wander 会压阅读文字),退到
          // 宿主面板右上肩停靠等 karaoke 层自愈;宿主也没有 → 左缘停靠
          const dock = pr
            ? { x: pr.right - 70, y: Math.max(pr.top + 96, hdrBottomCache + zoneSize * 0.8) }
            : edgeHomeAnchor(window.innerHeight, zoneSize, hdrBottomCache);
          const cur = posRef.current ?? { x: dock.x, y: dock.y };
          target = glideTo(cur, dock, dt, CRUISE_OP);
          angle = Math.max(-0.25, Math.min(0.25, (target.x - cur.x) * 0.01));
        }
      } else {
        if (readingRef.current !== null) {
          readingRef.current = null;
          setReading(null);
        }
        if (occludeRef.current) {
          occludeRef.current = false;
          setOccluding(false);
        }
        // v10 记笔记:pose=writing 期间,锚点=用户刚画的那条线(飞到线旁拿出本笔记录)
        // v0.35.1:画线主通道迁 Highlight API(无 DOM mark),锚点改 anchor 结构
        // {range, host, block}(host/block 由线起点元素推导,Range 提供 rect)。
        const noteAnchor = st.pose === "writing" ? getLastNoteMarkAnchor() : null;
        const zone = st.zone;
        // 锚点有效性先判定:Range 重渲染悬空(无宿主/零宽)时不再消费分支链,
        // 让下方 zone 分支接住栏内游弋——修复"加笔记时伴学隐身"(target 空=opacity 0)
        const noteHost = noteAnchor?.host ?? null;
        const noteRect = noteAnchor?.range.getBoundingClientRect();
        const noteAnchored = !!(noteHost && noteRect && noteRect.width > 0);
        if (noteAnchor && noteAnchored) {
          const host = noteHost;
          const pr = host.getBoundingClientRect();
          const mr = noteRect;
          const inChat = !!host.closest('[data-testid="chat-stream"]');
          pane = inChat ? "chat" : "notebook";
          {
            // v0.28 障碍=画线所在**段落**的全部行盒(Range.getClientRects 逐行):
            // 旧版只让开画线本身,身体会盖住同行/邻行正文(实测踩过)。段落盒
            // (Element.getClientRects 对块级只回一个巨盒)不行,要用 Range 逐行。
            const block = noteAnchor.block;
            const paraLines: Array<{ left: number; right: number; top: number; bottom: number }> = [];
            if (block) {
              const rg = document.createRange();
              rg.selectNodeContents(block);
              const rects = rg.getClientRects();
              for (let i = 0; i < rects.length; i++) {
                const r = rects[i]!;
                if (r.width > 1 && r.height > 1) {
                  paraLines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                }
              }
            }
            const pos = readingAnchorFlex(
              mr,
              pr,
              inChat ? SIZE.chat : SIZE.notebook,
              { first: mr, last: mr },
              paraLines.length ? paraLines : undefined,
            );
            flightRef.current = null;
            if (reduced) {
              target = pos;
              angle = 0;
            } else {
              const cur = posRef.current ?? { x: pos.x, y: pos.y };
              target = glideTo(cur, pos, dt, CRUISE_OP);
              angle = 0.08; // 伏案微倾
            }
          }
        } else if (celebOk && celebAckRef.current && celebAckRef.current.pane !== "rail") {
          // ── v12 庆祝召唤(内容栏):答对/解锁 → 飞到事件源(题卡/复习卡)右上
          //    上空庆祝 ~3s(表情爆发由 celebration→bus 链负责),挂完回落回家 ──
          flightRef.current = null;
          const ack = celebAckRef.current;
          pane = ack.pane === "notebook" ? "notebook" : "chat";
          const size = pane === "notebook" ? SIZE.notebook : SIZE.chat;
          const pos = celebrationPerch({ x: ack.x, y: ack.y }, size, window.innerWidth, Math.max(hdrBottomCache, railBarBottomCache));
          if (reduced) {
            target = pos;
            angle = 0;
          } else {
            const cur = posRef.current ?? { x: pos.x, y: pos.y };
            target = glideTo(cur, pos, dt, CRUISE_OP);
            angle = Math.max(-0.2, Math.min(0.2, (target.x - cur.x) * 0.01));
          }
        } else if (zone === "chat" && chatAnchor()) {
          // ── 操作:输入框聚焦 → 从当前位置限速飞到输入卡上空(叠轻漂移) ──
          flightRef.current = null;
          pane = "chat";
          const a = chatAnchor()!;
          if (reduced) {
            target = a;
            angle = 0;
          } else {
            const d = zoneDrift("chat", now);
            const cur = posRef.current ?? { x: a.x, y: a.y };
            target = glideTo(cur, { x: a.x + d.x, y: a.y + d.y }, dt, CRUISE_OP);
            angle = Math.max(-0.35, Math.min(0.35, (target.x - cur.x) * 0.014));
          }
        } else if (zone === "notebook" && nbRect) {
          // ── 操作:朗读/记笔记(无跟句锚时)→ 讲解面板右上肩停靠等待句锚
          //    (v12:不再 wanderInPanel 住进文章里——正文栏闲逛会遮挡阅读;
          //    跟句时上面的 karaoke 分支会接管语义位置) ──
          flightRef.current = null;
          pane = "notebook";
          const a = notebookAnchor() ?? { x: nbRect.right - 70, y: nbRect.top + 96 };
          if (reduced) {
            target = a;
            angle = 0;
          } else {
            const d = zoneDrift("notebook", now);
            const cur = posRef.current ?? { x: a.x, y: a.y };
            target = glideTo(cur, { x: a.x + d.x, y: a.y + d.y }, dt, CRUISE_OP);
            angle = Math.max(-0.3, Math.min(0.3, (target.x - cur.x) * 0.012));
          }
        } else if (railOk && (ballOk || whistleOk || zone === "rail" || zone === "roam")) {
          // ── 左栏原生物理世界(导入监工钉守 / roam 游走到左栏) ──
          const w = navRect!.width;
          const h = navRect!.height;
          pane = "rail";
          if (reduced) {
            target = { x: navRect!.left + w * 0.5, y: navRect!.top + h * 0.5 };
            angle = 0;
          } else {
            if (w !== navW || h !== navH) {
              navW = w;
              navH = h;
              flightRef.current?.resize(w, h);
              perchRef.current = null;
            }
            if (!flightRef.current) {
              flightRef.current = createFlightWorld({ width: w, height: h });
              const prev = posRef.current;
              if (prev) {
                Matter.Body.setPosition(flightRef.current.body, {
                  x: Math.min(w - 30, Math.max(30, prev.x - navRect!.left)),
                  y: Math.min(h - 30, Math.max(30, prev.y - navRect!.top)),
                });
              }
            }
            const flight = flightRef.current;
            // 跨引擎球探针:在场岛的球 → rail 局部坐标(拍他/被他撞都真实)。
            const probes: BallProbe[] = [];
            const restSpots: { x: number; y: number }[] = [];
            for (const { island, container } of rw.sections.values()) {
              const cr = container.getBoundingClientRect();
              if (cr.bottom < navRect!.top - 120 || cr.top > navRect!.bottom + 120) continue;
              const ox = cr.left - navRect!.left;
              const oy = cr.top - navRect!.top;
              for (const b of island.balls) {
                probes.push({
                  x: ox + b.body.position.x,
                  y: oy + b.body.position.y,
                  vx: b.body.velocity.x,
                  vy: b.body.velocity.y,
                  r: BALL_RADIUS,
                  isStatic: b.body.isStatic,
                  push: (fx, fy) => Matter.Body.applyForce(b.body, b.body.position, { x: fx, y: fy }),
                });
                restSpots.push({ x: ox + b.body.position.x, y: oy + b.body.position.y - BALL_RADIUS - 20 });
              }
              for (const link of island.links) {
                for (const p of link.particles) {
                  restSpots.push({ x: ox + p.position.x, y: oy + p.position.y - 8 });
                }
              }
            }
            const roaming = zone === "roam";
            // 待机位:意图(打量/指点)> roam 游走利萨茹航点 > 监工中部空地周期重选;
            // 纱帘 = 最近绳/球顶栖息(仅非 roam:roam 时帘后照常游)
            let base = perchRef.current;
            let settle = false;
            if (whistleOk && whistleAckRef.current) {
              // v0.18 吹哨应答:悬停在哨点右上上空挥手(爆发由 bus 派发;哨点已在
              // 禁入带之下,再抬 -52 仍在带下)。最新召唤优先于点球/意图/待机。
              base = { x: whistleAckRef.current.x + 28, y: whistleAckRef.current.y - 52 };
              settle = false;
            } else if (ballOk && ballAckRef.current && ballAckRef.current.fly) {
              // v0.18 点球应答:栖在被点球的右肩位,指住它(优先级高于意图/待机)
              base = { x: ballAckRef.current.x - navRect!.left + 34, y: ballAckRef.current.y - navRect!.top - 46 };
              settle = false;
            } else if (celebOk && celebAckRef.current && celebAckRef.current.pane === "rail") {
              // v12 庆祝召唤(左栏):解锁球旁右上上空庆祝 ~3s(表情爆发走 celebration→bus)
              base = { x: celebAckRef.current.x - navRect!.left + 34, y: celebAckRef.current.y - navRect!.top - 46 };
              settle = false;
            } else if (intent) {
              base = { x: intent.pos.x - navRect!.left, y: intent.pos.y - navRect!.top };
              if (!intent.fired) {
                intent.fired = true;
                companionNodePoint(); // "就是这里"的托脾指向反应
              }
            } else if (roaming) {
              const wp = wanderInPanel(navRect, SIZE.rail, now);
              base = { x: wp.x - navRect!.left, y: wp.y - navRect!.top };
            } else {
              if (st.mode === "veil") {
                const rest = pickRestSpot({ x: flight.body.position.x, y: flight.body.position.y }, restSpots, 220);
                if (rest) {
                  base = rest;
                  settle = true;
                }
              }
              if (!base || now > perchDueRef.current) {
                perchRef.current = pickPerchBase(w, h, probes, Math.floor(now / 1000));
                perchDueRef.current = now + 3000;
                base = perchRef.current;
              }
            }
            const swatted = flight.step(dt, base, st.mode === "veil" && !roaming ? [] : probes, now, { settle, ceilY: railCeilLocal() });
            if (swatted && !swatLatchRef.current) companionSwat();
            swatLatchRef.current = swatted || flight.dizzyRemaining(now) > 0;
            if (flight.dizzyRemaining(now) === 0) {
              const env = weatherPhysFor(rw.weather);
              if (env.wind >= 0.3) {
                const m = flight.body.mass;
                Matter.Body.applyForce(flight.body, flight.body.position, {
                  x: swirlAt(flight.body.position.x, flight.body.position.y, now) * env.wind * WIND_STRENGTH * m * 2.2,
                  y: 0,
                });
              }
              if ((rw.weather === "rain" || rw.weather === "storm") && st.mode !== "veil" && now > nextShiverRef.current) {
                nextShiverRef.current = now + 6000 + Math.random() * 4000;
                wrap.classList.add("cp-shiver");
                setTimeout(() => wrap.classList.remove("cp-shiver"), 460);
              }
            }
            const p = flight.body.position;
            // v11 修瞬移到左栏:不再直跳物理体位置——先按巡航限速滑翔趋近,
            // 跨栏进入(如 chat/notebook→rail)是连续飞行;栏内 cur≈body 时 glide 无感
            const bodyPos = { x: navRect!.left + p.x, y: navRect!.top + p.y };
            const curPos = posRef.current ?? bodyPos;
            target = glideTo(curPos, bodyPos, dt, CRUISE_OP);
            angle = flight.body.angle + bankAngle(flight.body.velocity.x, flight.body.velocity.y);
          }
        } else {
          // ── v12 召回制 · 左栏不在场时的家:左缘停靠(手机 T3/左栏收起/空态)。
          //    半身探出门框等事,召唤事件(duty)从这里飞入,办完飞回;
          //    替代旧版"整窗游走"——无栏可游时满屏飘本身就是阅读干扰。
          //    rail 在场时上面的 rail 分支已接住(zone=roam/rail),这里只在
          //    duty 信号滞留(zone=chat/notebook)但栏已卸载的换栏瞬间兜底;
          //    左栏真不在场时:用户手放落点优先(原地小徘徊),否则标题栏栖息(v13,
          //    替代 v12 左缘停靠——标题栏也是居住空间,缩小游走遇按钮变透明) ──
          flightRef.current = null;
          if (railOk && navRect) {
            pane = "rail";
            const wp = wanderInPanel(navRect, SIZE.rail, now);
            const cur = posRef.current ?? { x: wp.x, y: wp.y };
            target = glideTo(cur, wp, dt, CRUISE_ROAM, 140);
            angle = Math.max(-0.25, Math.min(0.25, (target.x - cur.x) * 0.01));
          } else if (manualHomeRef.current) {
            // ── v13 手放落点:拖出标题栏松手后留在放置处小范围徘徊(不回家、
            //    不满屏游走,用户觉得遮挡自然会再挪);栏回场时上升沿已清空 ──
            pane = manualHomeRef.current.pane;
            if (reduced) {
              target = { x: manualHomeRef.current.x, y: manualHomeRef.current.y };
              angle = 0;
            } else {
              const wp = manualHomeWander(manualHomeRef.current, now);
              const cur = posRef.current ?? wp;
              target = glideTo(cur, wp, dt, CRUISE_HOME);
              angle = Math.max(-0.2, Math.min(0.2, (target.x - cur.x) * 0.01));
            }
          } else if (hdrRectCache) {
            // ── v13 标题栏栖息地:缩小到栏高沿栏横向缓游(纯函数轨迹);
            //    按钮重叠透明态在链尾统一判定 ──
            pane = "titlebar";
            if (reduced) {
              target = { x: (hdrRectCache.left + hdrRectCache.right) / 2, y: (hdrRectCache.top + hdrRectCache.bottom) / 2 };
              angle = 0;
            } else {
              const wp = titlebarRoam(hdrRectCache, SIZE.titlebar, now);
              const cur = posRef.current ?? wp;
              target = glideTo(cur, wp, dt, CRUISE_HOME);
              angle = 0; // 贴栏平移,不倾斜
            }
          }
          // hdrRectCache 缺失(app 无 header,几乎不可能)→ target null → 隐匿兜底
        }
      }

      // v13 标题栏模式:与栏内可交互元素(按钮/输入)重叠 → 半透明+点击穿透
      // (不遮按钮);离开重叠区恢复常态。其余模式确保清掉标记。
      if (pane === "titlebar" && target) {
        const half = SIZE.titlebar / 2;
        const bl = target.x - half;
        const br = target.x + half;
        const bt = target.y - half;
        const bb = target.y + half;
        const hit = hdrBtnRectsCache.some((b) => bl < b.right && br > b.left && bt < b.bottom && bb > b.top);
        wrap.classList.toggle("cp-titlebar-dim", hit);
      } else if (wrap.classList.contains("cp-titlebar-dim")) {
        wrap.classList.remove("cp-titlebar-dim");
      }

      if (dispZoneRef.current !== pane) {
        dispZoneRef.current = pane;
        setDispZone(pane);
      }

      if (!target) {
        wrap.style.opacity = "0";
        posRef.current = null;
        prevPosRef.current = null;
        return;
      }
      posRef.current = target;
      const w = wrap.offsetWidth || SIZE[pane];
      // v0.18 标题栏禁入带(全分支兜底):中心不许高于 带底+半身+余量(旋转/晕眩
      // 摆角不至于扫进标题栏)。rail 分支物理层已有 ceilY 硬天花板,这里是视觉带
      // 的统一收口(整窗游走/跟句锚点在首行等边缘路径)。
      const ceilBand = pane === "rail" ? Math.max(hdrBottomCache, railBarBottomCache) : hdrBottomCache;
      // v13 豁免:标题栏栖息模式的家就在禁入带里(半透明+穿透已保证不碍事)
      if (pane !== "titlebar" && target.y < ceilBand + w / 2 + 10) target.y = ceilBand + w / 2 + 10;
      wrap.style.transform = `translate3d(${(target.x - w / 2).toFixed(1)}px, ${(target.y - w / 2).toFixed(1)}px, 0) rotate(${(angle * 57.2958).toFixed(1)}deg)`;
      // v0.18 速度驱动喷焰(推进质感):速度→焰不透明度,方向→焰朝向(尾部指向
      // 运动反方向,CSS rotate 消费)。CSS 变量直写,零重渲染;静止时速度归零焰熄。
      const pv = prevPosRef.current;
      if (pv) {
        const pdx = target.x - pv.x;
        const pdy = target.y - pv.y;
        const dist = Math.hypot(pdx, pdy);
        const spd = dist / Math.max(1, dt);
        wrap.style.setProperty("--cp-speed", Math.min(1, spd / 0.45).toFixed(3));
        if (spd > 0.02) {
          const deg = (Math.atan2(pdy, pdx) * 57.2958 + 90 + 360) % 360;
          wrap.style.setProperty("--cp-thrust-deg", deg.toFixed(1) + "deg");
        }
      }
      prevPosRef.current = { x: target.x, y: target.y };
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      flightRef.current?.dispose();
      flightRef.current = null;
    };
  }, [snap.enabledLoaded, snap.enabled, snap.petMode, reduced]);

  // v0.18 击键 squash:每次按键整机微压缩(shiver 同款 add/remove;强制
  // reflow 让连续击键也逐键重触发,而不是动画只在第一次播)
  const keySeqPrevRef = useRef(0);
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || snap.state.keySeq === keySeqPrevRef.current || snap.state.examActive) return;
    keySeqPrevRef.current = snap.state.keySeq;
    wrap.classList.remove("cp-keypress");
    void wrap.offsetWidth;
    wrap.classList.add("cp-keypress");
    const t = setTimeout(() => wrap.classList.remove("cp-keypress"), 160);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snap.state.keySeq 即依赖
  }, [snap.state.keySeq]);

  if (!snap.enabledLoaded || !snap.enabled || snap.petMode) return null;

  const pose = inTransit
    ? "flying"
    : snap.state.typing
      ? "typing" // 用户正在打字=进行中活动,优先于点球应答/跟读的指向姿势
      : ballAck
        ? "point" // v0.18 点球应答:指住球(桌面=球旁指左;T3=朝离屏的左栏注目)
        : reading?.dir === "left"
          ? "point"
          : reading?.dir === "right"
            ? "pointr"
            : reading?.dir === "up"
              ? "pointu"
              : reading?.dir === "down"
                ? "pointd"
                : snap.state.pose;
  // 跟句时体型随 mark 所在栏(中栏对话 96/讲解栏 120,同 SIZE 表),否则随 zone
  const mascotSize = reading ? SIZE[reading.pane] : SIZE[dispZone];
  return (
    <div
      ref={wrapRef}
      className={`cp-creature fixed left-0 top-0 z-[var(--z-rail)] will-change-transform ${snap.state.mode === "veil" ? "cp-veil" : ""} ${occluding ? "cp-occluding" : ""} ${snap.state.grabbed ? "cp-grabbed" : ""}`}
      data-testid="companion-creature"
      data-zone={snap.state.zone === "roam" ? dispZone : snap.state.zone}
      data-mode={snap.state.mode}
    >
      <Mascot
        form={snap.form}
        expression={snap.state.expression}
        screenKey={
          snap.state.typing
            ? (snap.state.lastKey ?? (snap.state.lastKeyKind === "enter" ? "→" : snap.state.lastKeyKind === "back" ? "⌫" : null))
            : null
        }
        keyFlash={snap.state.typing && snap.state.lastKey == null && (snap.state.lastKeyKind === "enter" || snap.state.lastKeyKind === "back")}
        coreLit={snap.state.correctStreak >= 3}
        noteTick={Date.now() < snap.state.noteTickUntil}
        pose={pose}
        viseme={mouth.viseme}
        openScale={mouth.open}
        energyRatio={snap.energyRatio}
        streakLit={snap.streakLit}
        size={mascotSize}
        interactive
        ariaLabel="companion"
        onPoke={companionPoke}
        onGrab={(px, py) => {
          if (!grabRef.current) {
            grabRef.current = { x: px, y: py, vx: 0, vy: 0, t: performance.now() };
            companionGrab(true);
          }
        }}
        haloBadge={snap.halo}
        testid="companion-mascot"
        keySeq={snap.state.keySeq}
        keySide={snap.state.keySide}
      />
    </div>
  );
}
