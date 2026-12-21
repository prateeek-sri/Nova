"use client";

import {
  isSafeHttpUrl,
  parseInlineTokens,
  parseMarkdownBlocks,
  type InlineToken,
  type MarkdownBlock,
} from "@/lib/markdown";
import { Fragment } from "react";

interface MarkdownContentProps {
  content: string;
}

function renderInlineTokens(tokens: InlineToken[], keyPrefix: string) {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text":
        return <Fragment key={key}>{token.text}</Fragment>;
      case "bold":
        return (
          <strong key={key} className="font-semibold text-ink">
            {token.text}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic text-ink/95">
            {token.text}
          </em>
        );
      case "code":
        return (
          <code
            key={key}
            className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[12px] text-ember-soft"
          >
            {token.text}
          </code>
        );
      case "link": {
        if (!isSafeHttpUrl(token.url)) {
          return <Fragment key={key}>{token.label}</Fragment>;
        }
        return (
          <a
            key={key}
            href={token.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-ember-soft underline decoration-ember/50 underline-offset-2 hover:text-ink transition-colors"
          >
            {token.label}
          </a>
        );
      }
    }
  });
}

function renderBlock(block: MarkdownBlock, idx: number) {
  const key = `block-${idx}`;
  switch (block.type) {
    case "heading": {
      const content = renderInlineTokens(parseInlineTokens(block.text), key);
      if (block.level === 1) {
        return (
          <h1 key={key} className="font-display text-base font-bold text-ink">
            {content}
          </h1>
        );
      }
      if (block.level === 2) {
        return (
          <h2 key={key} className="font-display text-[15px] font-semibold text-ink">
            {content}
          </h2>
        );
      }
      return (
        <h3 key={key} className="text-sm font-semibold text-ink">
          {content}
        </h3>
      );
    }

    case "paragraph":
      return (
        <p key={key} className="whitespace-pre-line leading-relaxed text-ink/95">
          {renderInlineTokens(parseInlineTokens(block.text), key)}
        </p>
      );

    case "unordered_list":
      return (
        <ul key={key} className="list-disc space-y-1 pl-5 text-ink/95">
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-relaxed">
              {renderInlineTokens(parseInlineTokens(item), `${key}-li-${itemIdx}`)}
            </li>
          ))}
        </ul>
      );

    case "ordered_list":
      return (
        <ol key={key} className="list-decimal space-y-1 pl-5 text-ink/95">
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-relaxed">
              {renderInlineTokens(parseInlineTokens(item), `${key}-li-${itemIdx}`)}
            </li>
          ))}
        </ol>
      );

    case "blockquote":
      return (
        <blockquote
          key={key}
          className="space-y-1 border-l-2 border-ember/60 pl-3 text-ink-muted italic"
        >
          {block.lines.map((line, lineIdx) => (
            <p key={`${key}-q-${lineIdx}`} className="leading-relaxed">
              {renderInlineTokens(parseInlineTokens(line), `${key}-q-${lineIdx}`)}
            </p>
          ))}
        </blockquote>
      );

    case "code_block":
      return (
        <div
          key={key}
          className="overflow-hidden rounded-md border border-line bg-ground"
        >
          {block.language && (
            <div className="border-b border-line bg-surface-elevated/60 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
              {block.language}
            </div>
          )}
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-ink">
            <code>{block.code}</code>
          </pre>
        </div>
      );
  }
}

export default function MarkdownContent({ content }: MarkdownContentProps) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) return null;

  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {blocks.map((block, idx) => renderBlock(block, idx))}
    </div>
  );
}
