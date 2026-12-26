'use client';

import type { CSSProperties } from 'react';
import type { WebsitePage } from '@/lib/domain/public-site/schema';
import type { SiteExperience } from '@/lib/domain/public-site/public-site';
import { PreviewFrame } from '@/components/display/preview-frame';
import { cx, FOCUS_RING } from '@/components/class-names';
import { ExperienceView, type ExperienceSite } from '@/features/public-site/experience-view';

/** The map's own measure: a page's width, and the room between columns and between pages. */
const PAGE = 172;
const ACROSS = 330;
const DOWN = 250;
const TOP = 70;

/** The homepage in the middle, the others to its right and left in turn, spread evenly down each side. */
function places(pages: readonly WebsitePage[]) {
  const home = pages.find((page) => page.isHome) ?? pages[0]!;
  const others = pages.filter((page) => page !== home);
  const sides = [others.filter((_, index) => index % 2 === 0), others.filter((_, index) => index % 2 === 1)];
  const most = Math.max(1, ...sides.map((side) => side.length));
  const wide = PAGE + 2 * ACROSS + 120;
  const middle = wide / 2 - PAGE / 2;
  const tall = Math.max(most * DOWN, 690) + TOP;
  return {
    wide, tall,
    entries: [
      { page: home, x: middle, y: TOP, side: 0 },
      ...sides.flatMap((side, which) => side.map((page, index) => ({ page, x: middle + (which ? -ACROSS : ACROSS), y: TOP + ((index + 0.5) * (tall - TOP)) / side.length - DOWN / 2 + 30, side: which ? -1 : 1 }))),
    ],
  };
}

type Spot = readonly [number, number];

/**
 * A crack from one page to another, the same one each time: broken at its middle, then each half at
 * its own, so it wanders at every scale, with splinters that leave it and run out.
 */
function crack(from: Spot, to: Spot, seed: number): { line: string; splinters: string } {
  let state = seed * 7919 + 17;
  const next = () => { state = (state * 16807) % 2147483647; return state / 2147483647 - 0.5; };
  const wander = (start: Spot, end: Spot, times: number): Spot[] => {
    if (!times) return [end];
    const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
    const aside = next() * 0.42;
    const middle: Spot = [start[0] + dx * 0.5 - dy * aside, start[1] + dy * 0.5 + dx * aside];
    return [...wander(start, middle, times - 1), ...wander(middle, end, times - 1)];
  };
  const draw = (points: readonly Spot[]) => points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const line = [from, ...wander(from, to, 5)];
  const splinter = (start: Spot, heading: number, length: number, times: number): string => {
    const end: Spot = [start[0] + Math.cos(heading) * length, start[1] + Math.sin(heading) * length];
    const points = [start, ...wander(start, end, 3)];
    if (!times) return draw(points);
    return draw(points) + [0.55, 1].map((along) => splinter(points[Math.round((points.length - 1) * along)]!, heading + (along < 1 ? 1 : -1) * (0.5 + next() * 0.5), length * 0.5, times - 1)).join('');
  };
  const splinters = [7, 15, 24].map((index) => {
    const [before, at] = [line[index - 1]!, line[index]!];
    return splinter(at, Math.atan2(at[1] - before[1], at[0] - before[0]) + (index % 2 ? 1 : -1) * (0.7 + next() * 0.6), 26 + (next() + 0.5) * 34, 1);
  }).join('');
  return { line: draw(line), splinters };
}

/** The mended look's stone, lit from above, with its grain. */
const STONE = {
  backgroundColor: '#131314',
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><filter id="g"><feTurbulence type="fractalNoise" baseFrequency=".45" numOctaves="4" seed="4" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 .2 0 0 0 -.06"/></filter><rect width="320" height="320" filter="url(#g)"/></svg>')}"), radial-gradient(90% 80% at 40% 20%, #2b2b2c, #131314)`,
  '--border': '#4a463e',
} as CSSProperties;

/** The whole website at once: every page as it is drawn, joined to the homepage. Choosing one opens it. */
export function WebsiteMap({ experience, site, logoSrc, formNames, pageId, onOpen }: {
  experience: SiteExperience;
  site: ExperienceSite;
  logoSrc: string | null;
  formNames: Record<string, string>;
  pageId: string;
  onOpen: (pageId: string) => void;
}) {
  const { wide, tall, entries } = places(site.pages);
  const home = entries[0]!;
  const dark = site.frame?.look === 'mended';
  // They start under the homepage and end under the page they reach.
  const cracks = entries.slice(1).map(({ page, x, y, side }, index) => ({
    id: page.id, ...crack([side > 0 ? home.x + PAGE - 8 : home.x + 8, home.y + 70 + (index >> 1) * 230], [side > 0 ? x + 8 : x + PAGE - 8, y + 50], index + 1),
  }));
  return (
    <div className={cx('grid min-h-full place-items-center p-6', dark && 'text-[#ede9e1]')} style={dark ? STONE : undefined}>
      <div className="relative" style={{ width: wide, height: tall }}>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible" width={wide} height={tall} fill="none" strokeLinejoin="round" strokeLinecap="round">
          <linearGradient id="map-gold" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="60" y2="90" spreadMethod="reflect"><stop stopColor="#8a5f22" /><stop offset="0.55" stopColor="#d3a963" /><stop offset="0.75" stopColor="#f6dea6" /><stop offset="1" stopColor="#a87630" /></linearGradient>
          {cracks.map(({ id, line, splinters }) => dark ? (
            <g key={id}>
              <path d={line + splinters} stroke="#060606" strokeOpacity="0.6" strokeWidth="3.5" />
              <path d={splinters} stroke="url(#map-gold)" strokeOpacity="0.7" strokeWidth="0.9" />
              <path d={line} stroke="url(#map-gold)" strokeWidth="1.9" />
            </g>
          ) : <path key={id} d={line} stroke="currentColor" strokeOpacity="0.25" />)}
        </svg>
        {entries.map(({ page, x, y }) => (
          <button
            key={page.id} type="button" onClick={() => onOpen(page.id)} aria-label={`Open ${page.name}`} aria-current={page.id === pageId ? 'page' : undefined}
            className={cx('group absolute text-left', FOCUS_RING)} style={{ left: x, top: y - 34, width: PAGE }}
          >
            <span className={cx('mb-1.5 inline-block max-w-full truncate rounded px-2.5 py-1 text-xs font-medium', page.id === pageId ? 'bg-[#c99a4e] text-[#1a1207]' : dark ? 'bg-[#232324]' : 'bg-surface')}>{page.name}</span>
            <span className={cx('block overflow-hidden rounded-lg ring-2', page === home.page ? 'max-h-[43rem]' : 'max-h-40', page.id === pageId ? 'ring-[#c99a4e]' : 'ring-transparent group-hover:ring-[#c99a4e]/50')}>
              <PreviewFrame title={`Map · ${page.name}`} width={1440} publicDesign>
                <ExperienceView experience={experience} site={site} page={page} logoSrc={logoSrc} surface={page === home.page} context={{ mode: 'canvas', forms: {}, formNames }} />
              </PreviewFrame>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
