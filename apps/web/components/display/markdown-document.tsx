import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx, FOCUS_RING } from '../class-names';
import { isSafeExternalHref, type MarkdownBlock, type MarkdownInline } from '@/lib/markdown/document';

/** Where a link written in a document goes: an address inside the application, a safe outside one, or nowhere. */
export type ResolvedLink = { href: string; external: boolean } | null;
export type LinkResolver = (href: string) => ResolvedLink;

/** The default: only web and email addresses are followed; any other target is shown as its text. */
export const externalLinksOnly: LinkResolver = (href) => (isSafeExternalHref(href) ? { href, external: true } : null);

/**
 * Draws a parsed Markdown document (`lib/markdown/document.ts`) as reading content: headings,
 * paragraphs, lists, bold, code and links, each an ordinary React element. Nothing is ever set as
 * HTML, so the document cannot add markup or script to the page. The page owns the one `<h1>`;
 * a document's headings start at `<h2>`.
 */
export function MarkdownDocument({ blocks, resolveLink = externalLinksOnly, className }: { blocks: readonly MarkdownBlock[]; resolveLink?: LinkResolver; className?: string }) {
  return (
    <div data-slot="markdown-document" className={cx('flex max-w-[36em] flex-col gap-4 text-sm leading-relaxed', className)}>
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          const Heading = block.level === 2 ? 'h2' : 'h3';
          return <Heading key={index} id={block.id} className={cx('scroll-mt-20', block.level === 2 ? 'mt-2 text-base font-semibold' : 'text-sm font-semibold')}>{inline(block.children, resolveLink)}</Heading>;
        }
        if (block.kind === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List key={index} start={block.ordered && block.start !== 1 ? block.start : undefined} className={cx('flex flex-col gap-1.5 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}>
              {block.items.map((item, itemIndex) => <li key={itemIndex} className="pl-1">{inline(item, resolveLink)}</li>)}
            </List>
          );
        }
        return <p key={index}>{inline(block.children, resolveLink)}</p>;
      })}
    </div>
  );
}

function inline(parts: readonly MarkdownInline[], resolveLink: LinkResolver): ReactNode {
  return parts.map((part, index) => {
    if (part.kind === 'text') return part.text;
    if (part.kind === 'code') return <code key={index} className="rounded bg-hover px-1 py-0.5 font-mono text-[0.8125rem]">{part.text}</code>;
    if (part.kind === 'strong') return <strong key={index} className="font-semibold">{inline(part.children, resolveLink)}</strong>;
    const target = resolveLink(part.href);
    const children = inline(part.children, resolveLink);
    if (!target) return <span key={index}>{children}</span>;
    const className = cx('text-accent-text underline underline-offset-2 hover:no-underline', FOCUS_RING);
    return target.external
      ? <a key={index} href={target.href} target="_blank" rel="noopener noreferrer" className={className}>{children}</a>
      : <Link key={index} href={target.href} className={className}>{children}</Link>;
  });
}
