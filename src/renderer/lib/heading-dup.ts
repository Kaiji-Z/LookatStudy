/**
 * 右栏标题去重(纯函数,2026-12 ui-polish 批次 3a)。
 *
 * 课文 markdown 多以 `# 课时标题` 开头,右栏又自己渲染一遍标题——同文连出两次(此前前面还
 * 有一行「课时 / 章节」的 kicker,共三次)。正文首个标题与面板标题同文时,面板把自己的标题
 * 视觉隐藏(留在 DOM 里给读屏与既有 testid)。
 *
 * **只读不写:正文 DOM 一个字都不动**——朗读跟句 / 画线靠正文与合成侧原文逐字对齐,改正文
 * 会复发「高亮错句」。
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** 标题文字归一化:剥行内标记 / HTML 标签 / 实体,压空白,忽略大小写 */
export function normalizeHeadingText(s: string): string {
  return s
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_m, code: string) => {
      if (code[0] === "#") {
        const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : " ";
      }
      return ENTITIES[code.toLowerCase()] ?? " ";
    })
    .replace(/(\*\*|__|~~|\*|_|`)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * markdown 正文的首个标题文字(ATX `#` 或 Setext 下划线),没有标题返回 null。
 * 跳过 YAML front matter、空行与 HTML 注释。
 */
export function leadingHeading(markdown: string): string | null {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  if (lines[i]?.trim() === "---") {
    i++;
    while (i < lines.length && lines[i].trim() !== "---") i++;
    i++;
  }
  while (i < lines.length && (lines[i].trim() === "" || /^<!--[\s\S]*-->$/.test(lines[i].trim()))) i++;
  const first = lines[i] ?? "";
  if (first.trim() === "") return null;
  const atx = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(first);
  if (atx && atx[1].trim() !== "") return atx[1];
  const next = lines[i + 1] ?? "";
  if (/^\s{0,3}=+\s*$/.test(next)) return first.trim();
  // Setext 二级:`---` 下划线。首行得以非空白、非列表 / 引用 / 围栏字符开头(否则 `---` 是分隔线或围栏)
  if (/^\s{0,3}-+\s*$/.test(next) && /^\s{0,3}[^-\s>*+_\d]/.test(first)) return first.trim();
  return null;
}

/** 正文首个标题与面板标题同文 → true */
export function isLeadingHeadingDup(title: string, markdown: string): boolean {
  if (!title || !markdown) return false;
  const h = leadingHeading(markdown);
  if (h == null) return false;
  const a = normalizeHeadingText(h);
  return a.length > 0 && a === normalizeHeadingText(title);
}
