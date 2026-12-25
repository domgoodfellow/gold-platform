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
export function DocumentStage({ id, document, progress, still = false, label, className, pageActions, plain = false }: {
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
}) {
  const manual = progress !== undefined;
  // Panels fade in as they rise, so an opening a visitor lands on is never left waiting for a scroll.
  const rests = still || (plain && document.motion.scroll.anchor === 'page-top');
  const { materials, paints } = documentMaterials(document);
  const cells = document.fragments.flatMap((fragment): FragmentCell[] => (fragment.content ? [{ ...contentCell(fragment.id, fragment.content, pageActions), place: fragment.place }] : []));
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

/** The registered content components: each renders its own validated fields and nothing else. */
const CONTENT: { [K in ContentComponent]: (fragment: string, content: Extract<VisualContent, { component: K }>, pageActions: ReactNode) => FragmentCell } = {
  intro: (fragment, content, pageActions) => {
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
          {content.label ? <p className="vd-label text-sm font-medium text-muted">{content.label}</p> : null}
          <Heading>{content.heading}</Heading>
          {content.body ? <p>{content.body}</p> : null}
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
  link: (fragment, content) => ({
    fragment,
    href: content.href,
    className: 'vd-item',
    content: (
      <>
        <span className="vd-item-heading">{content.title} <ArrowRight aria-hidden size={16} /></span>
        {content.body ? <span className="vd-item-body">{content.body}</span> : null}
      </>
    ),
  }),
  demo: (fragment, content) => ({ fragment, className: 'vd-demo-cell', content: <Demo content={content} /> }),
  text: (fragment, content) => ({
    fragment,
    className: 'vd-item',
    content: (
      <>
        <span className="vd-item-heading">{content.title}</span>
        {content.body ? <span className="vd-item-body">{content.body}</span> : null}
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

function DemoLine({ item, lead = false }: { item: DemoItem; lead?: boolean }) {
  const Icon = item.icon ? DEMO_ICONS[item.icon] : null;
  return (
    <li className="vd-demo-item" data-marked={item.marked ? '' : undefined} data-lead={lead ? '' : undefined}>
      {Icon ? <span className="vd-demo-icon"><Icon aria-hidden size={lead ? 18 : 15} /></span> : null}
      <span className="vd-demo-text">{item.text}</span>
      {item.meta ? <span className="vd-demo-meta">{item.meta}</span> : null}
    </li>
  );
}

/**
 * A demonstration: the title as the figure's caption and the items as a list, arranged by its view.
 * A board groups its cards into columns by their detail, in the order the columns first appear.
 */
function Demo({ content }: { content: DemoContent }) {
  if (content.view === 'board') {
    const columns = [...new Set(content.items.map((item) => item.meta))];
    return (
      <figure className="vd-demo" data-view="board">
        <figcaption className="vd-demo-title">{content.title}</figcaption>
        <div className="vd-demo-board">
          {columns.map((column) => (
            <div key={column} className="vd-demo-column">
              {column ? <span className="vd-demo-column-name">{column}</span> : null}
              <ul className="vd-demo-items">
                {content.items.filter((item) => item.meta === column).map((item, index) => <DemoLine key={index} item={{ ...item, meta: '' }} />)}
              </ul>
            </div>
          ))}
        </div>
      </figure>
    );
  }
  return (
    <figure className="vd-demo" data-view={content.view}>
      <figcaption className="vd-demo-title">{content.title}</figcaption>
      <ul className="vd-demo-items">
        {content.items.map((item, index) => <DemoLine key={index} item={item} lead={content.view === 'call' && index === 0} />)}
      </ul>
    </figure>
  );
}

/** One content component, drawn: also how connected sections (`connected-stage.tsx`) place the same components. */
export function contentCell(fragment: string, content: VisualContent, pageActions: ReactNode): FragmentCell {
  const render = CONTENT[content.component] as (fragment: string, content: VisualContent, pageActions: ReactNode) => FragmentCell;
  return render(fragment, content, pageActions);
}
