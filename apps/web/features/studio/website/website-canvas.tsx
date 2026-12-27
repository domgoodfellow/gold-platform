'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { WebsitePage, WebsiteSection } from '@/lib/domain/public-site/schema';
import { PreviewFrame } from '@/components/display/preview-frame';
import { PREVIEW_VIEWPORTS, type PreviewViewport } from '@/components/display/preview-surface';
import { cx, FOCUS_RING } from '@/components/class-names';
import { Hint } from '@/components/controls/inputs';
import { ExperienceView, type ExperienceSite } from '@/features/public-site/experience-view';
import { sectionLabel } from '@/lib/domain/public-site/section-registry';
import type { SiteExperience } from '@/lib/domain/public-site/public-site';
import { isSection, type Selection } from './types';
import { PieceHandles } from './piece-handles';
import { CrackHandles, type StoneStudio } from './stone-editor';
import { pagePath } from '@/lib/domain/public-site/paths';
import { editedComposition, writeLine } from './composition-section-editor';

export type Viewport = PreviewViewport;

/**
 * The page being edited, drawn by the same experience renderer as the live site and the private
 * preview (`ExperienceView`) — GildOps' marketing compositions for its own site, the business frame
 * for every other — inside an isolated viewport at the chosen reference width, so the page's own
 * breakpoints apply. Selection chrome (hover boundary, selected outline) wraps each section's
 * output and never changes it; links inside the page do not navigate while editing.
 */
export function WebsiteCanvas({ experience, site, page, logoSrc, selected, onSelect, viewport, formNames, compositionProgress = null, playhead = null, onSection, piece = null, onPiece, playing = false, onPage, stone }: {
  experience: SiteExperience;
  site: Omit<ExperienceSite, 'pages' | 'navigation'> & Partial<Pick<ExperienceSite, 'pages' | 'navigation'>>;
  page: WebsitePage;
  logoSrc: string | null;
  formNames: Record<string, string>;
  selected: Selection;
  onSelect: (selection: Selection) => void;
  viewport: Viewport;
  /** Holds every composition at this point; null shows them whole. They never follow the scroll here. */
  compositionProgress?: number | null;
  /** Holds the page at one moment of one composition: those before it whole, those after it apart. */
  playhead?: { section: string; progress: number } | null;
  /** The draft as a visitor meets it: a window that scrolls, everything moving, nothing selectable. */
  playing?: boolean;
  /** Following a link to another of the website's pages while playing. */
  onPage?: (pageId: string) => void;
  /** Changes a section from the canvas itself; absent while the draft cannot be edited. */
  onSection?: (section: WebsiteSection) => void;
  piece?: string | null;
  onPiece?: (piece: string) => void;
  /** The page's cracks, while they are being worked on. */
  stone?: StoneStudio;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [view, setView] = useState<(Window & typeof globalThis) | null>(null);
  /** Sections whose words were typed over: their markup is made again, so React never meets the browser's edits. */
  const [written, setWritten] = useState<Record<string, number>>({});
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    const element = pane.current?.parentElement;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /** Double-clicking a line of a composition's words lets it be typed over where it stands. */
  const write = (event: MouseEvent<HTMLElement>, section: WebsiteSection) => {
    if (section.kind !== 'composition' || !onSection) return;
    const [x, y] = [event.clientX, event.clientY];
    const line = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-words]')].find((entry) => { const box = entry.getBoundingClientRect(); return x >= box.left - 6 && x <= box.right + 6 && y >= box.top - 4 && y <= box.bottom + 4; });
    if (!line) return;
    const shut = line.closest<HTMLElement>('[inert]');
    const handles = event.currentTarget.querySelector<HTMLElement>('[data-piece-handles]');
    const before = line.textContent ?? '';
    shut?.removeAttribute('inert');
    if (shut) shut.style.pointerEvents = 'auto';
    if (handles) handles.style.display = 'none';
    line.contentEditable = 'plaintext-only';
    line.style.outline = '2px solid #0ea5e9';
    line.style.outlineOffset = '4px';
    line.focus();
    line.ownerDocument.getSelection()?.selectAllChildren(line);
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const words = line.textContent ?? '';
      if (handles) handles.style.display = '';
      setWritten((current) => ({ ...current, [section.id]: (current[section.id] ?? 0) + 1 }));
      if (!keep || words.trim() === before.trim()) return;
      const result = writeLine(section, line.dataset.words!, words);
      if ('error' in result) setRefused(result.error);
      else { setRefused(null); onSection(result.section); }
    };
    line.addEventListener('blur', () => finish(true));
    line.addEventListener('keydown', (key) => {
      key.stopPropagation();
      if (key.key !== 'Enter' && key.key !== 'Escape') return;
      key.preventDefault();
      finish(key.key === 'Enter');
    });
  };

  const decorate = (section: WebsiteSection, rendered: ReactNode) => {
    const isSelected = isSection(selected) && selected.sectionId === section.id;
    const chrome = (
      <div
        role="button"
        tabIndex={0}
        data-canvas-section={section.id}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect({ sectionId: section.id });
          }
        }}
        onClick={() => onSelect({ sectionId: section.id })}
        aria-current={isSelected ? 'true' : undefined}
        aria-label={`Select the ${sectionLabel(section.kind)} section`}
        className={cx(
          'relative block w-full cursor-pointer text-left transition',
          'after:pointer-events-none after:absolute after:inset-0 after:border-2 after:border-transparent hover:after:border-border',
          FOCUS_RING,
          isSelected && 'after:border-foreground',
        )}
      >
        <div key={written[section.id] ?? 0} inert className="pointer-events-none">{rendered}</div>
      </div>
    );
    // The pieces of the selected composition can be taken hold of where they are drawn.
    if (section.kind !== 'composition' || !onSection || !onPiece) return chrome;
    return (
      <div className="relative" onDoubleClick={(event) => write(event, section)}>
        {chrome}
        {isSelected ? (
          <PieceHandles
            document={section.document}
            onChange={(document) => onSection(editedComposition(section, document))}
            selected={piece}
            onSelect={onPiece}
          />
        ) : null}
      </div>
    );
  };
  // Links stay visible but never leave the editor; while playing, one to a page of this website opens it here.
  const holdLinks = (event: MouseEvent) => {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    const href = link.getAttribute('href') ?? '';
    if (playing && href.startsWith('#')) return;
    event.preventDefault();
    const target = playing ? site.pages?.find((entry) => pagePath(entry) === href.split(/[?#]/)[0]) : undefined;
    if (target) onPage?.(target.id);
  };
  const whole: ExperienceSite = { pages: site.pages ?? [page], navigation: site.navigation ?? [], profile: site.profile, brand: site.brand, frame: site.frame };
  const { width, label } = PREVIEW_VIEWPORTS[viewport];

  if (playing) {
    return (
      <div ref={pane}>
        <PreviewFrame key={`playing-${viewport}-${page.id}`} title={`Preview · ${page.name} · ${label}`} width={viewport === 'desktop' ? Math.max(width, room?.width ?? width) : width} fit="window" viewportHeight={room?.height} interactive publicDesign onWindow={setView}>
          <div onClickCapture={holdLinks}>
            {view ? <ExperienceView experience={experience} site={whole} page={page} logoSrc={logoSrc} context={{ mode: 'preview', forms: {}, formNames }} standalone scrolls={view} /> : null}
          </div>
        </PreviewFrame>
      </div>
    );
  }

  const fit = room ? Math.min(1, room.width / width) : 1;
  const order = page.sections.map((section) => section.id);
  const held = playhead ? { progress: 1, sections: Object.fromEntries(order.map((id) => [id, id === playhead.section ? playhead.progress : order.indexOf(id) < order.indexOf(playhead.section) ? 1 : 0])) } : compositionProgress === null ? undefined : { progress: compositionProgress };
  const change = (by: number) => setZoom((current) => Math.min(1 / fit, Math.max(0.3, Math.round((current + by) * 10) / 10)));
  return (
    <div ref={pane} className="grid min-w-full content-start">
      {refused ? <p role="alert" className="sticky left-0 top-3 z-20 mx-3 mt-3 w-fit rounded bg-foreground px-3 py-1.5 text-xs text-background">{refused}</p> : null}
      {page.sections.length === 0 ? <Hint className="p-4 text-center">“{page.name}” has no sections yet. Use Add section to build it.</Hint> : null}
      <div className="justify-self-center" style={{ width: `${zoom * 100}%` }}>
        <PreviewFrame key={viewport} title={`Canvas · ${page.name} · ${label}`} width={width} interactive publicDesign>
          <div className="relative" onClickCapture={holdLinks}>
            <ExperienceView
              experience={experience}
              site={whole}
              page={page}
              logoSrc={logoSrc}
              context={{ mode: 'canvas', forms: {}, formNames, composition: held, writable: true }}
              decorate={decorate}
            />
            {stone ? <CrackHandles studio={stone} scale={fit * zoom} /> : null}
          </div>
        </PreviewFrame>
      </div>
      <div className="sticky bottom-0 left-0 z-30 h-0 w-full">
        <div role="group" aria-label="Zoom" className="absolute bottom-3 right-3 flex items-center rounded-md border border-border bg-surface text-xs shadow-sm">
          <button type="button" aria-label="Zoom out" disabled={zoom <= 0.3} onClick={() => change(-0.1)} className={cx('grid size-8 place-items-center rounded-l-md hover:bg-hover disabled:opacity-40', FOCUS_RING)}><Minus aria-hidden className="size-3.5" /></button>
          <button type="button" aria-label="Fit the canvas" onClick={() => setZoom(1)} className={cx('h-8 w-12 tabular-nums hover:bg-hover', FOCUS_RING)}>{Math.round(fit * zoom * 100)}%</button>
          <button type="button" aria-label="Zoom in" disabled={fit * zoom >= 1} onClick={() => change(0.1)} className={cx('grid size-8 place-items-center rounded-r-md hover:bg-hover disabled:opacity-40', FOCUS_RING)}><Plus aria-hidden className="size-3.5" /></button>
        </div>
      </div>
    </div>
  );
}
