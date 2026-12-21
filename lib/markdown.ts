export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "unordered_list"; items: string[] }
  | { type: "ordered_list"; items: string[] }
  | { type: "blockquote"; lines: string[] }
  | { type: "code_block"; language: string; code: string };

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; url: string };

export function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (```lang ... ```), including unclosed streaming fences.
    const fenceMatch = line.match(/^\s*```(.*)$/);
    if (fenceMatch) {
      const language = fenceMatch[1].trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        if (/^\s*```\s*$/.test(lines[i])) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: "code_block",
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    // Blank lines separate blocks.
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Heading (#, ##, ### — deeper levels clamp to 3).
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+?)\s*$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({
        type: "heading",
        level,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Blockquote (> ...).
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        lines: quoteLines,
      });
      continue;
    }

    // Unordered list (- item, * item, + item).
    if (/^\s*[-*+]\s+\S/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = lines[i].match(/^\s*[-*+]\s+(.+)$/);
        if (!itemMatch) break;
        items.push(itemMatch[1].trim());
        i += 1;
      }
      blocks.push({
        type: "unordered_list",
        items,
      });
      continue;
    }

    // Ordered list (1. item or 1) item).
    if (/^\s*\d+[.)]\s+\S/.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const itemMatch = lines[i].match(/^\s*\d+[.)]\s+(.+)$/);
        if (!itemMatch) break;
        items.push(itemMatch[1].trim());
        i += 1;
      }
      blocks.push({
        type: "ordered_list",
        items,
      });
      continue;
    }

    // Paragraph: accumulate until blank line or next block construct.
    const paraLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (
        /^\s*```/.test(current) ||
        /^\s*#{1,6}\s+\S/.test(current) ||
        /^\s*>\s?/.test(current) ||
        /^\s*[-*+]\s+\S/.test(current) ||
        /^\s*\d+[.)]\s+\S/.test(current)
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({
        type: "paragraph",
        text: paraLines.join("\n"),
      });
    }
  }

  return blocks;
}

function pushText(tokens: InlineToken[], text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.text += text;
  } else {
    tokens.push({ type: "text", text });
  }
}

function findBalancedLinkEnd(text: string, startIndex: number): number {
  let depth = 1;
  for (let idx = startIndex; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === "\n") return -1;
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return idx;
    }
  }
  return -1;
}

function findClosingDelimiter(
  text: string,
  fromIndex: number,
  delimiter: string
): number {
  let idx = fromIndex;
  while (idx <= text.length - delimiter.length) {
    if (text[idx] === "\\" && idx + 1 < text.length) {
      idx += 2;
      continue;
    }
    if (text.startsWith(delimiter, idx)) {
      if (delimiter === "*" && text.startsWith("**", idx)) {
        idx += 2;
        continue;
      }
      return idx;
    }
    idx += 1;
  }
  return -1;
}

export function parseInlineTokens(text: string): InlineToken[] {
  if (!text) return [];

  const tokens: InlineToken[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // Escaped markdown punctuation.
    if (ch === "\\" && i + 1 < text.length && /[\\`*\[\]()]/.test(text[i + 1])) {
      pushText(tokens, text[i + 1]);
      i += 2;
      continue;
    }

    // Inline code (`...`). Unclosed backtick degrades cleanly to literal text.
    if (ch === "`") {
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick > i + 1) {
        tokens.push({ type: "code", text: text.slice(i + 1, closeTick) });
        i = closeTick + 1;
        continue;
      }
      pushText(tokens, "`");
      i += 1;
      continue;
    }

    // Link ([label](url)) with balanced-parenthesis URL support.
    if (ch === "[") {
      let closeBracket = -1;
      let bracketDepth = 1;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === "\n") break;
        if (text[j] === "\\" && j + 1 < text.length) {
          j += 1;
          continue;
        }
        if (text[j] === "[") {
          bracketDepth += 1;
        } else if (text[j] === "]") {
          bracketDepth -= 1;
          if (bracketDepth === 0) {
            closeBracket = j;
            break;
          }
        }
      }

      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = findBalancedLinkEnd(text, closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen).trim();
          if (isSafeHttpUrl(rawUrl)) {
            tokens.push({ type: "link", label, url: rawUrl });
          } else {
            pushText(tokens, label);
          }
          i = closeParen + 1;
          continue;
        }
      }

      pushText(tokens, "[");
      i += 1;
      continue;
    }

    // Bold (**...**). Unclosed marker degrades to literal text.
    if (text.startsWith("**", i)) {
      const closeBold = findClosingDelimiter(text, i + 2, "**");
      if (closeBold > i + 2) {
        tokens.push({ type: "bold", text: text.slice(i + 2, closeBold) });
        i = closeBold + 2;
        continue;
      }
      pushText(tokens, "**");
      i += 2;
      continue;
    }

    // Italic (*...*). Require non-space after opening * and non-space before closing *.
    if (ch === "*" && i + 1 < text.length && !/\s/.test(text[i + 1])) {
      const closeItalic = findClosingDelimiter(text, i + 1, "*");
      if (closeItalic > i + 1 && !/\s/.test(text[closeItalic - 1])) {
        tokens.push({ type: "italic", text: text.slice(i + 1, closeItalic) });
        i = closeItalic + 1;
        continue;
      }
      pushText(tokens, "*");
      i += 1;
      continue;
    }

    pushText(tokens, ch);
    i += 1;
  }

  return tokens;
}
