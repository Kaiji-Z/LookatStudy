import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";
import typography from "@tailwindcss/typography";

export default {
  content: ["./src/renderer/**/*.{ts,tsx,html}", "./index.html"],
  // 深色优先；多邻国式学习产品的现代观感
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // 多邻国风格的活力色 + 深色底。真源在 src/renderer/index.css :root。
        // 用 rgb(var(--xxx-rgb) / <alpha-value>) 形式让 Tailwind 的 /opacity
        // 修饰符(bg-brand/10、border-brand/30)正常工作。
        // --xxx(OKLCH)用于 CSS 渐变/发光;--xxx-rgb 用于 Tailwind 工具类。
        // v0.6 分栏语汇:surface 族三栏色阶(左 rail 最深 / 中 1 / 右 2 最亮),
        // 替代旧的均匀 bg-neutral-950 描边分栏。
        surface: {
          rail: "rgb(var(--surface-rail-rgb) / <alpha-value>)",
          0: "rgb(var(--surface-0-rgb) / <alpha-value>)",
          1: "rgb(var(--surface-1-rgb) / <alpha-value>)",
          2: "rgb(var(--surface-2-rgb) / <alpha-value>)",
          3: "rgb(var(--surface-3-rgb) / <alpha-value>)",
        },
        // ink 族:文字/前景色(深色=浅文字,浅色=深文字)。bg-ink/X 做主题感知覆盖
        // (深色模式=浅色提亮覆盖,浅色模式=深色加深覆盖),替代写死的 bg-white/X。
        ink: {
          DEFAULT: "rgb(var(--ink-rgb) / <alpha-value>)",
          strong: "rgb(var(--ink-strong-rgb) / <alpha-value>)",
          muted: "rgb(var(--ink-muted-rgb) / <alpha-value>)",
          faint: "rgb(var(--ink-faint-rgb) / <alpha-value>)",
        },
        brand: {
          DEFAULT: "rgb(var(--brand-rgb) / <alpha-value>)",
          dark: "rgb(var(--brand-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--brand-light-rgb) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--accent-rgb) / <alpha-value>)",
          dark: "rgb(var(--accent-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--accent-light-rgb) / <alpha-value>)",
        },
        gold: {
          DEFAULT: "rgb(var(--gold-rgb) / <alpha-value>)",
          dark: "rgb(var(--gold-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--gold-light-rgb) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--warning-rgb) / <alpha-value>)",
          dark: "rgb(var(--warning-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--warning-light-rgb) / <alpha-value>)",
        },
        review: "rgb(var(--review-rgb) / <alpha-value>)", // SRS 复习/streak 连击(橙)
        exam: {
          DEFAULT: "rgb(var(--exam-rgb) / <alpha-value>)",
          dark: "rgb(var(--exam-dark-rgb) / <alpha-value>)",
          light: "rgb(var(--exam-light-rgb) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["system-ui", "-apple-system", "sans-serif"],
      },
      // 动效曲线:与 index.css :root 的 --ease-* 同值。Tailwind 用字符串字面量,
      // 改曲线两处同步(index.css 用 var() 给 component class,Tailwind 给 utility)。
      transitionTimingFunction: {
        "out-expo": "cubic-bezier(0.16, 1, 0.3, 1)",   // 状态入场/反馈
        "out-back": "cubic-bezier(0.34, 1.2, 0.64, 1)", // 轻回弹(卡片/解锁)
        spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",    // 按钮按下回弹
        "out-quart": "cubic-bezier(0.25, 1, 0.5, 1)",   // 通用 hover/focus
      },
      // keyframes:注册进 Tailwind,可用 animate-* 工具类。
      // PRODUCT.md motion 规范:150-250ms,状态传达非装饰,reduced-motion 全局降级。
      keyframes: {
        // 已有(从 index.css 迁移,统一管理)
        "msg-enter": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "typing-dot": {
          "0%, 60%, 100%": { opacity: "0.3", transform: "translateY(0)" },
          "30%": { opacity: "1", transform: "translateY(-4px)" },
        },
        "bubble-pulse": {
          "0%, 100%": { transform: "scale(1)" },
          "50%": { transform: "scale(1.04)" },
        },
        // PRODUCT.md 承诺但原未实现的:
        "tab-slide": {
          from: { opacity: "0", transform: "translateX(8px)" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
        // 窄屏全屏子页进场(模型管理 列表→详情,2026-12-23):从右侧 28px 滑入——比 tab-slide 的 8px 更像
        // 「进了下一级」。调用点一律带 motion-safe: 前缀,reduce-motion 下不播。
        "page-enter": {
          from: { opacity: "0", transform: "translateX(28px)" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
        "panel-collapse": {
          from: { opacity: "0", transform: "scaleY(0.96)" },
          to: { opacity: "1", transform: "scaleY(1)" },
        },
        "artifact-render": {
          from: { opacity: "0", transform: "translateY(6px) scale(0.98)" },
          to: { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        // 答题反馈(状态传达:对/错瞬间,非循环)
        "answer-correct": {
          "0%": { transform: "scale(1)" },
          "40%": { transform: "scale(1.05)" },
          "100%": { transform: "scale(1)" },
        },
        "answer-wrong": {
          "0%, 100%": { transform: "translateX(0)" },
          "20%, 60%": { transform: "translateX(-3px)" },
          "40%, 80%": { transform: "translateX(3px)" },
        },
        // 节点解锁瞬间(一次性 scale-up,非循环;循环脉冲走 bubble-pulse)
        "node-unlock": {
          from: { transform: "scale(0.85)", opacity: "0.6" },
          to: { transform: "scale(1)", opacity: "1)" },
        },
        // path-draw 已迁到 index.css(MapRail 内联 animation 用,统一管理)
      },
      animation: {
        "msg-enter": "msg-enter 200ms cubic-bezier(0.16, 1, 0.3, 1)",
        "typing-dot": "typing-dot 1.2s ease-in-out infinite",
        "bubble-pulse": "bubble-pulse 2.4s ease-in-out infinite",
        "tab-slide": "tab-slide 180ms cubic-bezier(0.16, 1, 0.3, 1)",
        "page-enter": "page-enter 240ms cubic-bezier(0.16, 1, 0.3, 1)",
        "panel-collapse": "panel-collapse 200ms cubic-bezier(0.16, 1, 0.3, 1)",
        "artifact-render": "artifact-render 220ms cubic-bezier(0.34, 1.2, 0.64, 1)",
        "answer-correct": "answer-correct 350ms cubic-bezier(0.34, 1.56, 0.64, 1)",
        "answer-wrong": "answer-wrong 320ms ease-in-out",
        "node-unlock": "node-unlock 280ms cubic-bezier(0.34, 1.56, 0.64, 1)",
      },
      // v0.2: AI 输出 Markdown 排版(配合 @tailwindcss/typography 的 prose)
      // 学习场景的版式:标题层级清晰、代码块醒目、表格紧凑、列表有节奏
      typography: {
        DEFAULT: {
          css: {
            // 暗色优先:正文文字
            color: "var(--ink)", // 跟随主题
            maxWidth: "none", // 不限宽,撑满对话气泡
            // 标题层级(学习内容需要明显的视觉层次)
            h1: { fontSize: "1.25rem", fontWeight: "800", marginTop: "1.25em", marginBottom: "0.5em", color: "var(--ink-strong)" },
            h2: { fontSize: "1.1rem", fontWeight: "700", marginTop: "1.2em", marginBottom: "0.4em", color: "var(--ink-strong)", paddingBottom: "0.3em", borderBottom: "1px solid rgb(var(--border-rgb))" },
            h3: { fontSize: "1rem", fontWeight: "700", marginTop: "1em", marginBottom: "0.3em", color: "var(--ink)" },
            h4: { fontSize: "0.9rem", fontWeight: "700", marginTop: "0.8em", marginBottom: "0.2em", color: "var(--ink)" },
            // 段落与链接
            p: { marginTop: "0.6em", marginBottom: "0.6em", lineHeight: "1.65" },
            a: { color: "rgb(var(--accent-rgb))", textDecoration: "none", fontWeight: "500", "&:hover": { textDecoration: "underline" } },
            strong: { color: "var(--ink-strong)", fontWeight: "700" },
            em: { color: "var(--ink)" },
            // 列表(有序/无序)——学习内容常分步骤
            ul: { marginTop: "0.5em", marginBottom: "0.5em", paddingLeft: "1.3em", listStyleType: "disc" },
            ol: { marginTop: "0.5em", marginBottom: "0.5em", paddingLeft: "1.3em", listStyleType: "decimal" },
            li: { marginTop: "0.25em", marginBottom: "0.25em", paddingLeft: "0.2em" },
            "li::marker": { color: "rgb(var(--brand-rgb))" }, // 列表标记用品牌绿,呼应学习进度语义
            // 引用块(常用于"提示""重要")
            blockquote: {
              borderLeftColor: "rgb(var(--accent-rgb))",
              borderLeftWidth: "3px",
              backgroundColor: "rgb(var(--accent-rgb) / 0.06)",
              paddingLeft: "0.9em",
              paddingTop: "0.4em",
              paddingBottom: "0.4em",
              marginTop: "0.8em",
              marginBottom: "0.8em",
              color: "var(--ink-muted)",
              fontStyle: "normal",
              borderRadius: "0 0.4rem 0.4rem 0",
            },
            // 行内代码——醒目的 mono 胶囊。surface-3: hover/elevated 层,深浅模式都和正文有对比。
            code: {
              backgroundColor: "rgb(var(--surface-3-rgb) / 0.6)",
              color: "rgb(var(--accent-rgb))",
              padding: "0.15em 0.4em",
              borderRadius: "0.3rem",
              fontSize: "0.85em",
              fontWeight: "500",
              "&::before": { content: '""' }, // 去掉默认反引号
              "&::after": { content: '""' },
            },
            // 代码块(多行)——surface-0 面板(深色模式最深底/浅色模式纯白,都和正文 surface-1/2 区分)+ 横滚
            pre: {
              backgroundColor: "rgb(var(--surface-0-rgb))",
              color: "var(--ink)",
              borderRadius: "0.5rem",
              padding: "0.9em 1em",
              marginTop: "0.7em",
              marginBottom: "0.7em",
              overflowX: "auto",
              border: "1px solid rgb(var(--border-rgb))",
              fontSize: "0.82em",
              lineHeight: "1.55",
            },
            "pre code": {
              backgroundColor: "transparent",
              color: "inherit",
              padding: "0",
              borderRadius: "0",
              fontSize: "inherit",
              fontWeight: "inherit",
            },
            // 表格——学习场景高频(对比、规格、属性)
            table: {
              marginTop: "0.8em",
              marginBottom: "0.8em",
              fontSize: "0.85em",
              borderCollapse: "collapse",
              width: "100%",
              display: "block",
              overflowX: "auto", // 宽表格横滚,不挤烂
            },
            thead: {
              borderBottomWidth: "2px",
              borderBottomColor: "rgb(var(--brand-rgb))", // 表头底线用品牌绿
            },
            th: {
              color: "var(--ink-strong)",
              fontWeight: "700",
              textAlign: "left",
              padding: "0.5em 0.7em",
              fontSize: "0.95em",
            },
            td: {
              padding: "0.45em 0.7em",
              borderBottom: "1px solid rgb(var(--border-rgb))",
              verticalAlign: "top",
              color: "var(--ink)",
            },
            "tbody tr:nth-child(odd)": { backgroundColor: "rgb(var(--surface-3-rgb) / 0.3)" }, // 斑马纹
            // 水平分割线
            hr: {
              borderColor: "rgb(var(--border-rgb))",
              marginTop: "1.2em",
              marginBottom: "1.2em",
            },
            // 图片
            img: { borderRadius: "0.5rem", marginTop: "0.6em", marginBottom: "0.6em" },
          },
        },
      },
    },
  },
  plugins: [
    typography,
    // 指针能力变体(ui-polish 批次 2):触屏没有 hover,「悬浮才出现」的控件(会话齿轮 / 代码块复制 /
    // 课程卡导出删除)靠 pointer-coarse:opacity-100 常显。此前本仓没定义这个变体——那三个类是死类,
    // 构建产物里零条对应规则,手机上这些控件一直不可见。
    plugin(({ addVariant }) => {
      addVariant("pointer-coarse", "@media (pointer: coarse)");
      addVariant("pointer-fine", "@media (pointer: fine)");
    }),
  ],
} satisfies Config;
