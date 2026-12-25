// @vitest-environment jsdom
import '@/tests/support/select-field';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectedStage } from '@/features/visual-composition/connected-stage';
import { ConnectedSectionsEditor } from '@/features/studio/website/connected-sections-editor';
import { SectionView } from '@/features/public-site/section-renderers';
import { WebsiteSectionSchema } from '@/lib/domain/public-site/schema';
import { SECTION_REGISTRY } from '@/lib/domain/public-site/section-registry';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import type { ConnectedDocument } from '@/lib/domain/public-site/connected-sections';

/** A laid-out page at wide width: where each component, divider, item row and section is. */
const STAGE = { width: 1400, height: 900 };
const BOXES: Record<string, { x: number; y: number; width: number; height: number; divider: number; items: number[] }> = {
  customer: { x: 100, y: 100, width: 400, height: 200, divider: 150, items: [200, 260] },
  activity: { x: 600, y: 100, width: 500, height: 220, divider: 150, items: [190, 230, 270] },
  workflow: { x: 50, y: 500, width: 450, height: 220, divider: 550, items: [590, 630, 670] },
  schedule: { x: 700, y: 500, width: 400, height: 220, divider: 550, items: [590, 630, 670] },
};
const BANDS: Record<string, [number, number]> = { 'customer-band': [0, 420], 'work-band': [420, 900] };

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect;

function layOut() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-cs-stage')) return rect(0, 0, STAGE.width, STAGE.height);
    if (this.dataset.csBand) { const [top, bottom] = BANDS[this.dataset.csBand]!; return rect(0, top, STAGE.width, bottom - top); }
    if (this.dataset.csComponent) { const box = BOXES[this.dataset.csComponent]!; return rect(box.x, box.y, box.width, box.height); }
    const owner = BOXES[this.closest<HTMLElement>('[data-cs-component]')?.dataset.csComponent ?? ''];
    if (owner && this.matches('.vd-demo-title')) return rect(owner.x, owner.divider - 30, owner.width, 30.5);
    if (owner && this.matches('.vd-demo-item')) {
      const index = [...this.closest('[data-cs-component]')!.querySelectorAll('.vd-demo-item')].indexOf(this);
      return rect(owner.x + 20, owner.items[index]! - 10, owner.width - 40, 20);
    }
    return rect(0, 0, 0, 0);
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('connected sections, drawn', () => {
  it('draws whole sections of real content components, every word as text, and no line until it has measured', () => {
    const markup = renderToStaticMarkup(<ConnectedStage id="t" document={startingConnectedDocument()} />);
    expect(markup).toContain('data-cs-band="customer-band"');
    expect(markup).toContain('data-tone="tint"');
    expect(markup).toContain('data-cs-component="schedule"');
    expect(markup).toContain('<figcaption class="vd-demo-title">When a quote is accepted</figcaption>');
    expect(markup).toContain('A. Morgan, kitchen refit');
    // Layout is the page's: columns as numbers, never coordinates.
    expect(markup).toContain('--span-wide:4;--start-wide:2');
    // The server draws no line: the network needs the layout's real places.
    expect(markup).toContain('<g class="cs-cracks"></g><g class="cs-gold"></g>');
    const hostile = startingConnectedDocument();
    hostile.bands[0]!.components[0]!.label = '<img src=x onerror=alert(1)>';
    (hostile.bands[0]!.components[0]!.content as { title: string }).title = '<script>alert(1)</script>';
    const escaped = renderToStaticMarkup(<ConnectedStage id="t" document={hostile} />);
    expect(escaped).not.toContain('<script>');
    expect(escaped).toContain('&lt;script&gt;');
  });

  it('follows the scroll, is held at a point, or is shown finished', () => {
    const follow = renderToStaticMarkup(<ConnectedStage id="t" document={startingConnectedDocument()} />);
    expect(follow).toContain('data-motion-stage="travel"');
    expect(follow).toContain('data-scroll-start="0.75"');
    expect(follow).not.toContain('data-motion-manual');
    expect(renderToStaticMarkup(<ConnectedStage id="t" document={startingConnectedDocument()} progress={0.4} />)).toContain('--kg-progress:0.4');
    expect(renderToStaticMarkup(<ConnectedStage id="t" document={startingConnectedDocument()} still />)).toContain('data-motion-still=""');
  });

  it('draws the network where the components are: cracks under everything, gold timed along it, the page edge faded', () => {
    layOut();
    const { container } = render(<ConnectedStage id="t" document={startingConnectedDocument()} />);
    const svg = container.querySelector('svg.cs-lines')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('data-breakpoint')).toBe('wide');
    expect(svg.getAttribute('viewBox')).toBe('0 0 1400 900');
    // Through (5 pieces), down (5) and the branch (2) are gold; the crack to the edge is one more line.
    expect(svg.querySelectorAll('.cs-crack')).toHaveLength(13);
    const gold = [...svg.querySelectorAll<SVGGElement>('.cs-gold > g')];
    expect(gold).toHaveLength(12);
    const divider = gold.find((group) => group.querySelector('path')!.getAttribute('d') === 'M100 150L500 150')!;
    expect(divider.style.getPropertyValue('--s')).toBe('0');
    expect(divider.style.getPropertyValue('--len')).toBe('400px');
    expect(divider.querySelectorAll('.cs-gold-line, .cs-gold-head')).toHaveLength(2);
    // Only the lines that reach the page's edge fade there: two of through, the end of down, the crack.
    expect(svg.querySelectorAll('mask')).toHaveLength(4);
    expect(divider.getAttribute('mask')).toBeNull();
    expect(svg.querySelector('[data-path="ground"].cs-crack')!.getAttribute('mask')).toMatch(/^url\(#t-fade-\d+\)$/);
  });

  it('is a section kind of its own, for GildOps\' site, that the website schema reads and the page draws', () => {
    const section = SECTION_REGISTRY.connected.create('3f1d2c4b-1a2b-4c3d-8e9f-0a1b2c3d4e5f');
    expect(SECTION_REGISTRY.connected.limitedRelease).toBe(true);
    expect(WebsiteSectionSchema.safeParse(section).success).toBe(true);
    expect(WebsiteSectionSchema.safeParse({ ...section, document: { ...section.document, network: { paths: [], script: 'x' } } }).success).toBe(false);
    const markup = renderToStaticMarkup(<SectionView section={section} context={{ mode: 'live', forms: {}, composition: 'scroll' }} />);
    expect(markup).toContain('data-section="connected"');
    expect(markup).toContain('data-cs-stage=""');
  });
});

describe('connected sections in the inspector', () => {
  let changed: ConnectedDocument | null;
  beforeEach(() => { changed = null; });
  const show = () => render(<ConnectedSectionsEditor document={startingConnectedDocument()} onChange={(document) => { changed = document; }} />);

  it('lists every line with its route in words, its look and its widths', () => {
    show();
    const line = screen.getByRole('group', { name: 'Branch to the booking' });
    expect(within(within(line).getByRole('list', { name: 'Branch to the booking route' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'From “Down into the work”, point 4', 'Schedule, row 2',
    ]);
    expect(within(line).getByRole('switch', { name: 'Wide' }).getAttribute('aria-checked')).toBe('true');
    expect(within(line).getByRole('switch', { name: 'Narrow' }).getAttribute('aria-checked')).toBe('false');
  });

  it('draws a line at another width, and says why it cannot stop drawing one at its only width', () => {
    show();
    fireEvent.click(within(screen.getByRole('group', { name: 'Crack to the page edge' })).getByRole('switch', { name: 'Narrow' }));
    expect(changed!.network.paths.find((path) => path.id === 'ground')!.widths).toEqual(['compact', 'medium', 'wide']);
    changed = null;
    fireEvent.click(within(screen.getByRole('group', { name: 'Through the customer, narrow' })).getByRole('switch', { name: 'Narrow' }));
    expect(changed).toBeNull();
    expect(screen.getByText('A line is drawn at one width at least.')).toBeTruthy();
  });

  it('changes a component\'s columns', () => {
    show();
    fireEvent.change(within(screen.getByRole('group', { name: 'Customer' })).getByLabelText('Wide columns'), { target: { value: '5' } });
    expect(changed!.bands[0]!.components[0]!.span.wide).toBe(5);
  });

  it('changes where the gold starts', async () => {
    const { chooseOption } = await import('@/tests/support/select-field');
    show();
    await act(async () => { await chooseOption(screen.getByLabelText('Gold starts from'), 'schedule'); });
    expect(changed!.motion.origin).toEqual({ component: 'schedule', point: 'divider-start' });
  });
});
