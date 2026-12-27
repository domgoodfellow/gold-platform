import { Fragment, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { cx } from '@/components/class-names';
import { clipPath } from './geometry';
import { BREAKPOINTS, fragmentIds, resolveComposition, straight, type Breakpoint, type Composition } from './composition';
import { SeamNetwork } from './seam-network';
import { fragmentMotionStyle, type MotionPlan } from './motion';

/**
 * A material name from the page's material set (`data-material`). `ground` is the page itself:
 * no surface and no outer edge, though its seams with neighbours are still drawn.
 */
export type Material = string;

export interface FragmentCell {
  /** The fragment, by name, that holds this content at every width. */
  fragment: string;
  content: ReactNode;
  /** When set, the whole cell is this link, so its full surface is the target. */
  href?: string;
  /** Presentation for this cell's content box (typography, padding), never its geometry. */
  className?: string;
  /** Where the content stands in the piece; absent, in the middle. */
  place?: { x: string; y: string };
  /** What is missing while the piece is away: words in its hollow. */
  gap?: { title: string; body: string };
  key?: string;
}

/**
 * One connected composition: content cells laid out on the composition's grid, each with a
 * surface clipped to its fragment's outline, plus any purely material fragments and one seam
 * network over all of them.
 *
 * Content is ordinary HTML in reading order, inside the list or block the caller chooses. The
 * surfaces and seams are decoration: hidden from assistive technology, never focusable, never
 * a pointer target. Geometry, material and lighting are independent of what the cells contain.
 *
 * The group is a lit target (`data-lit`) for `LightingController`; without it, or with reduced
 * motion, the static light from the stylesheet applies.
 *
 * With a `motion` plan the group can come apart: each moving piece (its surface and its content
 * together) carries its starting offset and travel window, its seams fill with gold as it arrives,
 * and a repaired piece leaves a socket while it is away. All of it is drawn from one progress
 * (`--vc-progress`) set on an ancestor (`DocumentStage`). Without a plan the markup is exactly
 * the static composition.
 */
export function FragmentGroup({ id, composition: authored, cells, materials, paints, as = 'div', className, label, motion, lit = true, plain = false }: {
  /** Unique on the page; namespaces the seam gradients. */
  id: string;
  composition: Composition;
  cells: FragmentCell[];
  /** Material for every fragment of the composition, content or not. Unlisted fragments use `surface`. */
  materials: Readonly<Record<string, Material>>;
  /**
   * A fragment's own colours, as `--paint-*` custom properties (a visual document's material), in
   * place of the page's material set. Such a fragment's material is `painted`.
   */
  paints?: Readonly<Record<string, CSSProperties>>;
  as?: 'div' | 'ul' | 'ol';
  className?: string;
  label?: string;
  motion?: MotionPlan;
  /** Whether the page light follows the reader here. Off keeps the stylesheet's static light. */
  lit?: boolean;
  /** Straight panels, one for each piece that holds something: no broken outlines, seams or socket. */
  plain?: boolean;
}) {
  const composition = plain ? straight(authored, cells.map((cell) => cell.fragment)) : authored;
  const layouts = resolveComposition(composition);
  const ids = fragmentIds(composition);
  for (const cell of cells) {
    if (!ids.includes(cell.fragment)) throw new Error(`Composition "${composition.name}" has no fragment "${cell.fragment}".`);
  }
  const bound = new Set(cells.map((cell) => cell.fragment));
  const materialOf = (fragment: string) => materials[fragment] ?? 'surface';
  const surfaced = new Set(ids.filter((fragment) => materialOf(fragment) !== 'ground'));

  const groupStyle = Object.fromEntries(BREAKPOINTS.flatMap((breakpoint) => {
    const { layout } = layouts[breakpoint];
    const { x } = layout.irregularity ?? { x: 0.12 };
    // How far a seam can push into a cell sideways, as a share of the group's width.
    const reach = Math.round(((x * 2.4) / layout.columns) * 10000) / 100;
    return [
      [`--columns-${breakpoint}`, String(layout.columns)],
      [`--rows-${breakpoint}`, String(layout.rows)],
      [`--seam-reach-${breakpoint}`, `${reach}cqi`],
    ];
  })) as CSSProperties;

  const placement = (fragment: string) => Object.fromEntries(BREAKPOINTS.flatMap((breakpoint) => {
    const { layout, geometry } = layouts[breakpoint];
    const [column, row, columns, rows] = layout.areas[fragment]!;
    return [
      [`--area-${breakpoint}`, `${row + 1} / ${column + 1} / span ${rows} / span ${columns}`],
      [`--clip-${breakpoint}`, clipPath(geometry, fragment)],
      // Whether something stands to its left: words on bare ground then keep clear of it.
      [`--area-inset-${breakpoint}`, column ? '1' : '0'],
    ];
  })) as CSSProperties;

  /** A moving piece's motion properties and marker, for the element that carries them. */
  const moves = (fragment: string) => {
    const plan = motion?.fragments[fragment];
    return plan ? { 'data-vc-fragment': fragment, style: fragmentMotionStyle(plan) } : null;
  };

  const surface = (fragment: string, index: number, carry = false) => {
    const own = carry ? moves(fragment) : null;
    return (
      <span
        aria-hidden="true"
        className="fg-surface"
        data-fragment={fragment}
        data-material={materialOf(fragment)}
        data-vc-fragment={own?.['data-vc-fragment']}
        style={{ ...pick(placement(fragment), 'clip'), ...pick(placement(fragment), 'area'), '--facet': `${138 + ((index * 29) % 54)}deg`, ...paints?.[fragment], ...own?.style } as CSSProperties}
      />
    );
  };

  const List = as;
  const Item = as === 'div' ? 'div' : 'li';
  return (
    <div
      className={cx('fg', className)}
      data-fragment-group={composition.name}
      data-lit={lit ? '' : undefined}
      data-plain={plain ? '' : undefined}
      data-motion={motion?.mode}
      data-easing={motion?.easing}
      style={groupStyle}
    >
      {motion?.socket && !plain ? (
        // Where the missing piece belongs, recessed, until it is home: under every piece, so the
        // piece covers it on the way in, and under the seams.
        <span className="fg-socket" aria-hidden="true" style={{ ...pick(placement(motion.socket), 'clip'), ...fragmentMotionStyle(motion.fragments[motion.socket]!) } as CSSProperties} />
      ) : null}
      <List className="fg-cells" aria-label={label}>
        {cells.map((cell) => {
          const index = ids.indexOf(cell.fragment);
          const contentClass = cx('fg-content', cell.className);
          const own = moves(cell.fragment);
          const gap = cell.gap && own && !plain ? (
            // Behind the piece, in its place, and gone as it sets off.
            <span className="fg-gap" aria-hidden="true" data-vc-fragment={cell.fragment} style={{ ...own.style }}><b>{cell.gap.title}</b>{cell.gap.body ? <span>{cell.gap.body}</span> : null}</span>
          ) : null;
          return (
            <Item
              key={cell.key ?? cell.fragment}
              className="fg-cell"
              data-material={materialOf(cell.fragment)}
              data-vc-fragment={own?.['data-vc-fragment']}
              style={{ ...pick(placement(cell.fragment), 'area'), ...paints?.[cell.fragment], ...own?.style }}
            >
              {gap}
              {plain ? null : surface(cell.fragment, index)}
              {cell.href ? (
                <Link href={cell.href} className={contentClass} data-place-x={cell.place?.x} data-place-y={cell.place?.y}>{cell.content}</Link>
              ) : (
                <div className={contentClass} data-place-x={cell.place?.x} data-place-y={cell.place?.y}>{cell.content}</div>
              )}
            </Item>
          );
        })}
      </List>
      {plain ? null : <div className="fg-art" aria-hidden="true">
        {ids.map((fragment, index) => (bound.has(fragment) ? null : <Fragment key={fragment}>{surface(fragment, index, true)}</Fragment>))}
        {BREAKPOINTS.map((breakpoint: Breakpoint) => (
          <SeamNetwork
            key={breakpoint}
            id={id}
            breakpoint={breakpoint}
            resolved={layouts[breakpoint]}
            surfaced={surfaced}
            motion={motion ? { seams: motion.seams[breakpoint], fragments: motion.fragments } : undefined}
            underlay={motion?.mode === 'connect'}
          />
        ))}
      </div>}
    </div>
  );
}

function pick(style: CSSProperties, prefix: 'area' | 'clip'): CSSProperties {
  return Object.fromEntries(Object.entries(style).filter(([key]) => key.startsWith(`--${prefix}-`))) as CSSProperties;
}
