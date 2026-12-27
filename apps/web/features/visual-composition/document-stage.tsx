import type { ReactNode } from 'react';
import {
  ArrowRight, Briefcase, CalendarDays, Check, Clock, ListChecks, Mail, MessageSquare, Phone, Receipt, User, Zap, type LucideIcon,
} from 'lucide-react';
import { cx } from '@/components/class-names';
import { ButtonLink } from '@/components/controls/button';
import type { ContentComponent, DemoIcon, VisualContent, VisualDocument } from '@/lib/domain/public-site/visual-document';
import { FragmentGroup, type FragmentCell } from './fragment-group';
import { documentComposition, documentMaterials, documentMotion, documentStageStyle } from './document';

/**
 * A visual document, drawn. The stage carries the document's width limit, gold and light, and the
 * data attributes `CompositionMotion` follows; the group inside draws the stored geometry and
 * tracks. Content is real HTML in the document's layer order, through the registered components
 * below; nothing in a document chooses markup, styles or behaviour of its own.
 *
 * Without `progress` the stage follows the scroll (`CompositionMotion` writes `--vc-progress`);
 * with it, it is held at that point, as Studio's scrubber and the development lab do. With
 * `still`, reduced motion, or without JavaScript, the composition is shown whole.
 *
 * The engine names its own classes (`vd-*`) and no site's: the page hosting it gives them a look.
 * `pageActions` are the hosting page's own actions (a product page's, from its catalogue), drawn
 * where an `intro` asks for them; a document can never write them itself.
 */
export function DocumentStage({ id, document, progress, still = false, label, className, pageActions, plain = false, writable = false }: {
  /** Unique on the page; namespaces the seam gradients. */
  id: string;
  document: VisualDocument;
  progress?: number;
  still?: boolean;
  label?: string;
  className?: string;
  pageActions?: ReactNode;
  /** Drawn as straight panels on a grid, with nothing broken (`straight`). */
  plain?: boolean;
  /** Marks each authored line with the field it is (`data-words`), for typing over it in Studio. */
  writable?: boolean;
}) {
  const manual = progress !== undefined;
  // Panels fade in as they rise, so an opening a visitor lands on is never left waiting for a scroll.
  const rests = still || (plain && document.motion.scroll.anchor === 'page-top');
  const { materials, paints } = documentMaterials(document);
  const cells = document.fragments.flatMap((fragment): FragmentCell[] => (fragment.content ? [{ ...contentCell(fragment.id, fragment.content, pageActions, writable), place: fragment.place, gap: fragment.gap }] : []));
  const style = { ...documentStageStyle(document), ...(manual ? { '--vc-progress': String(Math.min(1, Math.max(0, progress))) } : {}) };
  const { scroll } = document.motion;
  return (
    <div
      className={cx('fg-stage', className)}
      style={style}
      data-motion-stage={document.motion.behavior.mode}
      data-motion-manual={manual ? '' : undefined}
      data-motion-still={rests ? '' : undefined}
      data-scroll-anchor={scroll.anchor}
      data-scroll-start={scroll.start}
      data-scroll-end={scroll.end}
      data-scroll-smoothing={scroll.smoothing}
      data-scroll-hold={scroll.hold}
      data-gold-painted=""
      data-shimmer-off={document.gold.shimmer ? undefined : ''}
    >
      <FragmentGroup
        id={id}
        composition={documentComposition(document)}
        cells={cells}
        materials={materials}
        paints={paints}
        label={label}
        motion={documentMotion(document)}
        lit={document.lighting.follow}
        plain={plain}
        className={document.canvas.compact === 'still' ? 'fg-compact-still' : undefined}
      />
    </div>
  );
}

export { opensPage } from '@/lib/domain/public-site/visual-document';

/** Which field of which piece a line of words is, as an attribute; nothing on a page nobody is writing. */
type Words = (field: string) => { 'data-words'?: string };

/** The registered content components: each renders its own validated fields and nothing else. */
const CONTENT: { [K in ContentComponent]: (fragment: string, content: Extract<VisualContent, { component: K }>, pageActions: ReactNode, words: Words) => FragmentCell } = {
  intro: (fragment, content, pageActions, words) => {
    const Heading = content.level === 1 ? 'h1' : 'h2';
    // Where the page supplies its own actions, they lead and every authored action is a plain link
    // after them, so the page's primary action is never the document's.
    const hosted = content.pageActions && pageActions ? pageActions : null;
    const [primary, ...rest] = hosted ? [] : content.actions;
    const links = hosted ? content.actions : rest;
    return {
      fragment,
      className: 'vd-intro',
      content: (
        <>
          {content.label ? <p className="vd-label text-sm font-medium text-muted" {...words('label')}>{content.label}</p> : null}
          <Heading data-long={content.heading.length > 32 ? '' : undefined} {...words('heading')}>{content.heading}</Heading>
          {content.body ? <p {...words('body')}>{content.body}</p> : null}
          {hosted || primary ? (
            <div className="vd-actions">
              {hosted}
              {primary ? <ButtonLink href={primary.href} tone="primary">{primary.label}</ButtonLink> : null}
              {links.map((link) => <a key={`${link.href} ${link.label}`} href={link.href} className="vd-secondary">{link.label}</a>)}
            </div>
          ) : null}
        </>
      ),
    };
  },
  link: (fragment, content, _actions, words) => ({
    fragment,
    href: content.href,
    className: 'vd-item',
    content: (
      <>
        <span className="vd-item-heading"><span {...words('title')}>{content.title}</span> <ArrowRight aria-hidden size={16} /></span>
        {content.body ? <span className="vd-item-body" {...words('body')}>{content.body}</span> : null}
      </>
    ),
  }),
  demo: (fragment, content, _actions, words) => ({ fragment, className: 'vd-demo-cell', content: <Demo content={content} words={words} /> }),
  text: (fragment, content, _actions, words) => ({
    fragment,
    className: 'vd-item',
    content: (
      <>
        <span className="vd-item-heading" {...words('title')}>{content.title}</span>
        {content.body ? <span className="vd-item-body" {...words('body')}>{content.body}</span> : null}
      </>
    ),
  }),
};

const DEMO_ICONS: Record<DemoIcon, LucideIcon> = {
  phone: Phone, message: MessageSquare, person: User, mail: Mail, bolt: Zap, job: Briefcase,
  calendar: CalendarDays, invoice: Receipt, check: Check, clock: Clock, list: ListChecks,
};

type DemoContent = Extract<VisualContent, { component: 'demo' }>;
type DemoItem = DemoContent['items'][number];

function DemoLine({ item, lead = false, words, at }: { item: DemoItem; lead?: boolean; words: Words; at: number }) {
  const Icon = item.icon ? DEMO_ICONS[item.icon] : null;
  return (
    <li className="vd-demo-item" data-marked={item.marked ? '' : undefined} data-lead={lead ? '' : undefined}>
      {Icon ? <span className="vd-demo-icon"><Icon aria-hidden size={lead ? 18 : 15} /></span> : null}
      <span className="vd-demo-text" {...words(`items.${at}.text`)}>{item.text}</span>
      {item.meta ? <span className="vd-demo-meta" {...words(`items.${at}.meta`)}>{item.meta}</span> : null}
    </li>
  );
}

/**
 * A demonstration: the title as the figure's caption and the items as a list, arranged by its view.
 * A board groups its cards into columns by their detail, in the order the columns first appear.
 */
function Demo({ content, words }: { content: DemoContent; words: Words }) {
  if (content.view === 'board') {
    const columns = [...new Set(content.items.map((item) => item.meta))];
    return (
      <figure className="vd-demo" data-view="board">
        <figcaption className="vd-demo-title" {...words('title')}>{content.title}</figcaption>
        <div className="vd-demo-board">
          {columns.map((column) => (
            <div key={column} className="vd-demo-column">
              {column ? <span className="vd-demo-column-name">{column}</span> : null}
              <ul className="vd-demo-items">
                {content.items.map((item, index) => (item.meta === column ? <DemoLine key={index} item={{ ...item, meta: '' }} words={words} at={index} /> : null))}
              </ul>
            </div>
          ))}
        </div>
      </figure>
    );
  }
  if (content.view === 'keypad') return <Keypad content={content} words={words} />;
  if (content.view === 'chart') return <Chart content={content} words={words} />;
  return (
    <figure className="vd-demo" data-view={content.view}>
      <figcaption className="vd-demo-title" {...words('title')}>{content.title}</figcaption>
      {content.view === 'wave' ? <Voice seed={content.title} /> : null}
      <ul className="vd-demo-items">
        {content.items.map((item, index) => <DemoLine key={index} item={item} words={words} at={index} lead={(content.view === 'call' || content.view === 'wave') && index === 0} />)}
      </ul>
    </figure>
  );
}

/** A voice on the line: a picture of sound, the same one for the same words. */
function Voice({ seed }: { seed: string }) {
  const start = [...seed].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7);
  const bars = Array.from({ length: 34 }, (_, index) => {
    const loud = Math.abs(Math.sin((start + index * index * 7.3 + index) * 12.9898)) % 1;
    return Math.round(14 + (0.35 + 0.65 * Math.abs(Math.sin(index * 0.42 + seed.length))) * loud * 86);
  });
  return <span className="vd-demo-voice" aria-hidden="true">{bars.map((height, index) => <i key={index} style={{ height: `${height}%`, animationDelay: `${-index * 137}ms` }} />)}</span>;
}

const KEYS = [['1', ''], ['2', 'abc'], ['3', 'def'], ['4', 'ghi'], ['5', 'jkl'], ['6', 'mno'], ['7', 'pqrs'], ['8', 'tuv'], ['9', 'wxyz'], ['*', ''], ['0', '+'], ['#', '']] as const;

/** A telephone: whose number it is, the keys, and the button that calls. A picture of the product, like every demonstration, so nothing on it is pressed. */
function Keypad({ content, words }: { content: DemoContent; words: Words }) {
  const [number, ...rest] = content.items;
  return (
    <figure className="vd-demo" data-view="keypad">
      <figcaption className="vd-demo-title" {...words('title')}>{content.title}</figcaption>
      <ul className="vd-demo-items">
        {number ? <DemoLine item={number} words={words} at={0} lead /> : null}
      </ul>
      <div className="vd-keypad" aria-hidden="true">{KEYS.map(([key, letters]) => <span key={key}>{key}<small>{letters}</small></span>)}</div>
      {rest.length ? <ul className="vd-keypad-actions">{rest.map((item, index) => <li key={index} data-marked={item.marked ? '' : undefined} {...words(`items.${index + 1}.text`)}>{item.text}</li>)}</ul> : null}
    </figure>
  );
}

/** Bars as tall as the numbers in the items' details; the words and numbers are read out as a list. */
function Chart({ content, words }: { content: DemoContent; words: Words }) {
  const amounts = content.items.map((item) => Math.max(0, Number(item.meta.replace(/[^0-9.]/g, '')) || 0));
  const most = Math.max(...amounts) || 1;
  return (
    <figure className="vd-demo" data-view="chart">
      <figcaption className="vd-demo-title" {...words('title')}>{content.title}</figcaption>
      <ul className="vd-demo-items">
        {content.items.map((item, index) => (
          <li key={index} className="vd-demo-item" data-marked={item.marked ? '' : undefined}>
            <span className="sr-only">{item.text} {item.meta}</span>
            <span className="vd-demo-bar" aria-hidden="true" style={{ height: `${Math.max(4, (amounts[index]! / most) * 100)}%` }} />
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** One content component, drawn: also how connected sections (`connected-stage.tsx`) place the same components. */
export function contentCell(fragment: string, content: VisualContent, pageActions: ReactNode, writable = false): FragmentCell {
  const render = CONTENT[content.component] as (fragment: string, content: VisualContent, pageActions: ReactNode, words: Words) => FragmentCell;
  return render(fragment, content, pageActions, writable ? (field) => ({ 'data-words': `${fragment}:${field}` }) : () => ({}));
}
