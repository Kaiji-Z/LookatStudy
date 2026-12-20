# LookatStudy — Product Definition

## What
Local-first AI learning platform. Turns any GitHub documentation repository into a Duolingo-style course you can actually finish: gated skill-tree map, AI tutor with mastery tracking, spaced repetition, streaks. Electron desktop app, BYO LLM key, all data local.

## Who
Self-directed learners studying from open-source learning repos (e.g. Microsoft AI-For-Beginners, system-design-primer). People who find raw documentation hard to follow and want guided, interactive learning with progress tracking — and who stay motivated by game-like feedback (stars, crowns, streaks) without crossing into gambling-style dark patterns.

## Register
**Playful Product** — design serves the task of learning AND the emotion of wanting to learn. Familiarity is a feature; so is delight. Earned trust, earned joy.

This is a hybrid register. It inherits Product's discipline (state semantics, consistency, no decorative noise that obscures function) and adds the game-like layer that turns "I should study" into "I want to do one more lesson":

- **From Product**: consistent component vocabulary, full state coverage (hover/focus/active/disabled/loading/error), 150-250ms state-conveying motion, density when users need it, accuracy over surprise.
- **From Game**: 3D depth on the skill-tree nodes, stars and crowns as earned achievement, a restrained pulse on the "your turn" node, color-coded mastery, immediate feedback on answers.

The line we hold: **game-like feedback serves learning motivation, not engagement extraction.** No gems shop, no loot-box animations, no loss-aversion streaks, no leaderboards that punish. Streaks use free monthly freezes, not virtual currency. Stars reflect real mastery (BKT-driven), not grinding.

## Color strategy
**Full palette** — six named roles, each used deliberately. Playful and purposeful on dark surfaces.

| Role | Color | Token | Used for | Never for |
|------|-------|-------|----------|-----------|
| **Progress** | `#58CC01` | `brand` | advancing / correct / primary action / current selection / "your turn" pulse | decoration, links, warnings |
| **Interact** | `#1DB0F6` | `accent` | clickable text, secondary actions, links, in-progress state | progress, mastery, errors |
| **Mastery** | `#FFC801` | `gold` | crowns, mastered nodes, achieved daily goal, stars filled | progress, interaction |
| **Error** | `#FF4B4B` | `warning` | wrong answers, destructive actions, errors | progress, mastery, streak |
| **Review** | `#FA6E1D` | `review` | overdue SRS items, streak flame, "due" badges (warm, non-error) | errors, progress |
| **Exam** | `#a855f7` | `exam` | chapter-exam boss nodes (6th role) | normal lessons, progress |
| **Neutral** | neutral-50 → 950 | `neutral` | surfaces, text, borders, disabled, locked | semantic emphasis |
| **Surface tiers** | `--surface-rail/0/1/2/3` | `surface` | pane backgrounds by depth (see below) | semantic emphasis |

The single source of truth is `:root` in `src/renderer/index.css` (OKLCH variables). Tailwind colors reference them via `rgb(var(--xxx-rgb) / <alpha-value>)`. To change a color, edit only the `:root` variable — all utilities (`text-brand`, `bg-exam`, `border-review`) and component classes update automatically. `scripts/verify-color-semantics.mjs` enforces the semantic rules (no raw `red`/`orange`/`green`/`purple` in classNames).

**Dual theme (auto / light / dark)** via `useTheme` (`src/renderer/lib/useTheme.ts`): matchMedia listens to system preference, localStorage persists manual choice, anti-FOUC inline script in `index.html` sets the class before React mounts. Dark is the default/anchor. The **left rail (MapRail) is a gamified dark scene** — it does NOT participate in light switching (`map-rail-scope` class locks its tokens to dark under `html.light`); only middle chat / right notebook / header / modals switch. Semantic colors drop L in `html.light` (e.g. brand 0.748→0.55) to keep ≥4.5:1 contrast on white.

### Pane separation = depth-tiered surfaces, no dividers (v0.6)

Panes are separated by **background lightness contrast**, never by 1px border lines. The flat-neutral-800-divider-everywhere look is banned (SaaS-dashboard default, reads as "土"). Four surface tiers, L 0.14 → 0.32 in OKLCH:

| Tier | L | Tailwind | Used for |
|------|---|----------|----------|
| `surface-rail` | 0.14 | `bg-surface-rail` | Left MapRail — deepest, sky canvas + balloons pop |
| `surface-0` | 0.16 | `bg-surface-0` | Modals / drawers (overlay floats) |
| `surface-1` | 0.18 | `bg-surface-1` | Middle chat pane |
| `surface-2` | 0.22 | `bg-surface-2` | Right notebook pane — brightest reading area |
| `surface-3` | 0.32 | `bg-surface-3` | Hover / elevated elements |

L step is **0.04+**, not 0.02. Weber-Fechner: at low luminance, perceived brightness compresses, so an RGB delta of ~9 (L step 0.02) is invisible. 0.04+ (RGB delta 12-14) is the实测 threshold for visible separation on dark backgrounds. When in doubt, compute the RGB delta via the OKLCH→sRGB pipeline, don't trust the L number alone.

## Typography
Single sans family (system-ui stack). No display fonts — this is a tool, not a magazine.

### 6-tier semantic font scale (v0.7)

All text uses rem-based semantic classes (defined in `index.css`), never hardcoded `text-[Npx]`. The whole app follows one html `font-size` base, controlled by **A-/A+ in the header** (global, not per-pane). Three bases: small(16px) / medium(17px, default) / large(18px). 16px floor ensures the smallest tier stays readable (12px @small).

| Tier | rem | @small(16) | @medium(17) | @large(18) | Used for |
|------|-----|-----------|-------------|-----------|----------|
| `text-caption` | 0.75 | 12.0px | 12.8px | 13.5px | badge / count / logo (readability floor) |
| `text-label` | 0.825 | 13.2px | 14.0px | 14.8px | form label / timestamp / subtitle |
| `text-body` | 0.875 | 14.0px | 14.9px | 15.8px | buttons / inputs / chat / tooltip (main interactive text) |
| `text-lead` | 1.0 | 16.0px | 17.0px | 18.0px | body prose (explanations / notes) |
| `text-title` | 1.125 | 18.0px | 19.1px | 20.3px | card titles |
| `text-hero` | 1.5 | 24.0px | 25.5px | 27.0px | large titles / empty states |

Banned: `text-[10px]`, `text-[11px]`, `text-xs` (all eliminated). When adding text, pick the semantic tier by role, not by eyeballing the size. Persisted to localStorage.

## Iconography
**Unified system: `lucide-react` line icons.** No emoji as primary functional icon — emoji may appear decoratively in AI-generated content and empty-state illustrations only. This is the single biggest source of visual inconsistency to fix; the codebase already depends on lucide-react but underuses it.

| Surface | Icon treatment |
|---------|---------------|
| Nav / actions | lucide line icons, 16-20px, currentColor |
| Skill-tree node states | keep emoji (👑 ⭐ 🔒 📘) — these are game-like achievement glyphs, deliberate |
| Status badges | lucide (flame for streak, target for mastery, book for review) |
| Empty states | emoji decorative (📓 🧩 📖), large + low opacity |

## Motion
游戏感 + 沉浸是 Playful Product register 的 "Game" 一半 —— 动效服务"想再学一课"的动机,而非成瘾。`motion` 库做编排(入场/退场/弹簧/stagger),CSS 做微交互,canvas 做粒子爆发。指数 ease-out 曲线(`--ease-*` 变量)。

**中央庆祝总线(v0.9)**:`celebrate(kind)` event bus(`lib/celebration.ts`)+ `<CelebrationLayer>` 根级 canvas 粒子层。7 个高光时刻统一接入(correct/wrong/unlock/mastery/streak/energy-full/exam-pass),触发与渲染解耦 —— 新增反馈点 = 一行 `celebrate()`。renderer 订阅 main 的 `state:changed` 推送(xp/streak/mastery 变化)自动重拉 + 触发庆祝。

**Allowed**: 状态指示器氛围动效(单 hero 呼吸:`energy-breathe`/`flame-flicker`/`crown-sparkle`)、庆祝高光(300-1200ms 粒子爆发)、msg-enter/tab-slide/typing-dot/bubble-active-pulse、mastered 皇冠展示氛围。

**a11y 双轨(红线,非审美)**:`prefers-reduced-motion` 是 WCAG 底线。默认丝滑游戏感;系统选"减少动效"时,`usePrefersReducedMotion`(`useSyncExternalStore`)+ 全局 CSS guard + skyCanvas 单帧降级 —— 所有动效降为淡入/瞬时,粒子层降级为静态图标淡入。这条任何升级都不能破。

**engagement-extraction 禁令(红线)**:无 loot-box/损失厌恶/赌博式反馈。游戏感服务学习动机,不服务成瘾。

**`ParticleFx.tsx` 已 deprecated**:被 `<CelebrationLayer>` + `celebrate()` 总线取代。保留文件作历史,新代码用 `celebrate()`。

## Key surfaces
1. **Skill-tree map + import** (left rail, full-height, `surface-rail`) — Duolingo-style vertical winding path of 3D circular lesson nodes (locked/available/in-progress/mastered/exam states) with scroll-driven scrollytelling sky + seasonal×weather presets. Floating glass tab bar switches between 课程地图 / 导入课程 (sliding panels, shared sky background). Course mastery % + review-due badge as floating glass header. Full-height: panes are separated by surface depth, not borders. Left pane toggle via Ctrl+B or header button.
2. **Thread tabs** (chat panel, top, ultra-thin row) — low-contrast text labels, active marked only by a 1px brand dot + semibold, no fill/border. Whole row at rest 0.8 opacity (0.85 in the light theme), hover → 100% — it was 0.7, which put the inactive labels at 4.0:1 / 3.4:1, under WCAG AA; 0.8 / 0.85 is the faintest the row can be and still read. Gear menu (rename/archive/delete) on hover per tab (always visible on touch, where there is no hover). Auto-named from first message; truncated tabs show full name via GlobalTooltip on hover.
3. **AI agent panel** (chat, middle, `surface-1`, minimal-reading-flow / claude.ai style) — content is the only protagonist, toolbars recede. Streaming chat with parts-based rendering (text / reasoning-foldable / tool-call with lucide Wrench/XCircle / proposal-apply). User messages: right-aligned faint tint, no bubble. AI messages: left-aligned, no bubble. Markdown with GFM, 80ch prose cap. Starter prompts as faint pills above input. **Soul pills inside the input box** (teaching persona 风格: 精讲/引导/实战, collapsible, `null` = off), each with lucide icon + tooltip explaining when to use. Cmd+K command palette.
4. **Notebook** (right, persistent, `surface-2`) — two tabs in **segmented control** (讲解 / 笔记, deliberately different vocabulary from thread tabs which are pill-row): 讲解 = current node markdown content with persistent highlight + quote-to-chat; 笔记 = Cornell three-zone (理解/记录/练习). Tab vocabulary matches MapRail tabs (equal-flex capsule + brand/20 active).
5. **Header** (over middle+right panes only, glass-fade) — transparent + backdrop-blur + bottom mask gradient (melts into content, no hard line). Left: layout toggles (PanelLeft/PanelRight) + logo. Right: global font A-/A+ → XP bar → settings gear → streak flame.
6. **Review drawer** (overlay from map badge, `surface-0`) — four-quadrant SRS panel (overdue / short-term / long-term / inactive), session capped at 10, self-rating on review.
7. **Settings drawer** (overlay from header gear, `surface-0`) — BYOK provider config, custom providers, AI-vision toggle, appearance & language (incl. text size — the only entry on the single-pane tier, whose header has no A-/A+).

### Component primitives (v0.6)
- **`btn-3d-brand`** = primary action everywhere (no `btn-3d-blue`, removed as orphan).
- **`btn-icon-3d-brand` / `-warning`** = circular 3D icon buttons (send/stop). `btn-3d-brand` is rectangular (`rounded-2xl`); circular icon buttons use this vocabulary to avoid distortion.
- **`ConfirmCard`** — inline confirmation popover (portal to body), replaces ALL native `confirm()`. Danger actions get a full warning-colored border; regular confirmations stay neutral (the confirm button already carries the semantic color).
- **`Toast`** with `severity` prop (success/error/warning/info/default), pill capsule with semantic lucide icon + tint, exit animation (no side-stripes — design-system ban). **Placement: anchored to the chat pane, below the top rows** (2026-12-19) — centred on the chat pane, under whichever top rows are on screen (header, thread row, notebook tab bar), always above drawers; viewport-centred only when the chat pane is absent. A toast never covers the thread tabs or the notebook tab bar, and it follows the pane if the layout changes while it is on screen (a pane toggle or resize mid-toast).
- **Panel titles: no kicker / eyebrow line.** A panel shows its title once. When lesson content opens with a heading that says the same thing, the panel's own title steps aside visually (stays in the DOM for screen readers) rather than printing the sentence twice — the content itself is never rewritten to dedupe.
- **Diagram cards fit first, zoom second.** A diagram wider than its card opens fitted to the card width (whole percent, floor 15%); zoom stays manual and reset returns to fit. The zoom controls never grow their visible box on touch (`.touch-hit`, 20px gaps on coarse pointers).
- **`GlobalTooltip`** — portal-based, follows mouse, left-bottom anchor. Any element with `data-tooltip` attribute gets hover tooltip. Use this for truncated titles, mode explanations, node names.

### Touch hit areas (coarse pointers only, 2026-12-19)
- **44px floor for every tappable target; what it looks like on desktop does not change.** Two utilities in `index.css`, both inside `@media (pointer: coarse)`: `.touch-hit` grows a transparent `::after` to 44×44 (targets with a visible fill or free space around them — layout untouched); `.touch-box` sets `min-width/height: 44px` (icon-only ghost buttons packed tightly together, where overlapping `::after`s would steal each other's taps — the icon is unchanged, only the box grows).
- **`.touch-box` only where the box is invisible.** It is for borderless icon buttons; anything with a visible border or fill keeps its size and uses `.touch-hit` with spacing instead (the diagram's bordered zoom buttons visibly jumped from 26 to 44 on touch).
- **Inside a horizontally scrolling row, only `.touch-hit`.** Growing boxes there widens the content and pushes trailing controls off-screen (the thread tabs did exactly that to the "+" button).
- **Two `.touch-hit` targets need 44px between their centres.** Where their invisible areas overlap, the one later in the DOM wins and the other silently loses hit width. The last thread tab's gear sits right next to the "+", so that one tab gets extra trailing space on touch (the others are already clear).
- **No hover-only affordances on touch.** `pointer-coarse:` / `pointer-fine:` variants are defined in `tailwind.config.ts`; anything revealed on hover carries `pointer-coarse:opacity-100` (thread gear menus, code copy, course-card actions), otherwise it is invisible on phones.
- **Safe areas.** `viewport-fit=cover`; the header pads by `env(safe-area-inset-top)`, the chat pane by `env(safe-area-inset-bottom)`. Desktop insets are 0, so nothing changes there.

### Text contrast (checked by arithmetic, not by eye — 2026-12-19)
- **Body-size text clears 4.5:1 in both themes, including the light theme.** Tertiary text is `text-ink-muted` / `text-ink-faint` only — never a raw `text-neutral-*` colour with a `dark:` twin. `verify-ui-polish` T19 recomputes WCAG contrast for the known pairs; extend it when adding a text colour instead of judging by eye.
- **`text-brand` used as text reads `brand-dark` in the light theme.** Brand green is a surface colour (buttons, progress); as text on white it needs the darker shade.
- **Semantic colours on the left rail's dark glass panels stay dark-valued in the light theme.** Panels there carry `.rail-glass`; brand / accent / gold / warning / review / exam resolve to their dark-theme values inside it, so a light-mode brand green never lands on dark glass.
- **Small bold digits get no alpha.** A count rendered with an opacity modifier loses ~0.3–0.4:1 at pixel level to anti-aliasing (the header's streak-freeze count read 4.2:1 at 80% opacity).
- **Text over the animated rail sky sits on a dark sheet.** The import panel's rows, CTA and form use `.rail-sheet` (84%) / `.rail-sheet-row` (78%); white text there is at least 60% opaque (placeholders 55%), which holds ≥5.1:1 with the moon directly underneath. The map's top-bar pills (search / review) carry their own dark base the same way (`.rail-pill`, `.rail-pill-review`): a pill that is only a tint on the glass drops to 3.5–3.8:1 when a cloud or the moon's halo passes behind it.
- **`text-brand` on the rail's dark glass stays brand green in the light theme.** The darker `brand-dark` shade is for light backgrounds; on dark glass it read 4.38:1.

### Review drawer and exam result (2026-12-19)
- **Review drawer: due lessons first.** When lessons are due, they are the primary action — brand 3D buttons with full titles — and "交错复习" steps down to the secondary button; with nothing due, interleaved review is the primary action. Every course section shows its progress bar (0% as an empty track).
- **Exam result: one alignment axis.** Title and score block on the left; section headings and question rows share that left edge; the actions sit at the right edge.

### Overlays, loading states and tab bars (2026-12-19)
- **Escape closes one layer at a time.** Escape belongs to the topmost layer: a modal over the settings drawer closes first, the drawer on the next press. Focus lands inside an overlay when it opens and returns to what opened it — from the first frame, loading state included. With nothing selected (no course, no session) Escape still closes the command palette and the settings drawer. Every dialog opened from the settings drawer (the model manager, the Shimeji import dialog, the companion wizard) obeys the same rule, and a layer that is completely covered by another overlay lets that overlay have the key.
- **Loading states are skeletons.** While a lazy chunk or a data request is in flight, the shape of what is coming is shown; a blank panel or a bare "…" never stands in for loading. A failed load says so and offers a retry — it must not look like "there is nothing to show".
- **Tab bars answer the keyboard.** Arrow keys move between tabs and select them; Home / End jump to the ends. Only the selected tab sits in the Tab order.

### Browser surface and layering (2026-12-20)
- **Selection, caret and scrollbars follow the theme.** Selected text sits on a 30% brand tint and the text caret is brand green (the darker shade in the light theme). Scrollbars are 8px rounded bars in the border colour (light theme: 18% black); engines without `::-webkit-scrollbar` use the standard `scrollbar-width: thin` / `scrollbar-color` with the same colours.
- **The first frame is already the right size.** The chosen reading size is restored together with the theme before the app paints — no jump to the default size at launch.
- **Seven stacking tiers, named.** Rail < drawers < the next-lesson card < command palette and composer popovers < toasts < dialogs (confirm card, model manager, profile) < fullscreen viewers. The next-lesson card can be clicked while the settings drawer is open; the command palette and composer popovers cover it; nothing but a fullscreen viewer sits above a dialog.

## What this is not
- Not a chat app. The AI tutor serves learning, not general conversation. Off-curriculum questions get a gentle "this isn't in the current material" redirect.
- Not a gamification casino. No virtual currency, no leaderboards that punish, no loss-aversion mechanics. Game-like feedback exists to motivate learning, full stop.
- Not a content authoring tool. Users learn from imported repos; they don't write courses (custom skills are system-prompt fragments, not authoring).

## Design system authority
This file is the authority. `src/renderer/index.css` (CSS tokens, 3D button/bubble classes, animations) and `tailwind.config.ts` (color tokens, typography plugin config) are the implementation. When they conflict, this file wins — fix the code.
