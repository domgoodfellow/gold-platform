import { pathData } from './geometry';
import type { Breakpoint, ResolvedLayout } from './composition';
import { fragmentMotionStyle, seamMotionStyle, type FragmentMotion, type MotionWindow } from './motion';

/** How far in from each side a crack fades from nothing to full, as a share of the width and height. */
const CRACK_FADE = { x: 0.08, y: 0.12 } as const;

/**
 * The permanent boundaries of one arrangement, drawn once for the whole group: every shared seam,
 * and the outer edges of fragments that have a visible surface. Stroke widths stay constant while
 * the drawing stretches with the group, so seams read the same at every size.
 *
 * Four layers, bottom to top: the groove a seam sits in, the metal, a reflective edge whose
 * strength follows the composition's light, and the narrow glints that travel along the seams
 * chosen to shimmer. Colours come from the material tokens; nothing here names a colour. Seams a
 * document marks as cracks are one faint hairline under all of it, with no gold, the same at every
 * progress, fading out toward the composition's outer boundary so the lines in the page dissolve
 * into the page beyond it rather than stopping at its edge.
 *
 * With `motion`, each seam is its own group with its own fill window, so the gold runs along a
 * seam once both pieces beside it are home; a moving piece's outer edge appears as it arrives. With
 * `underlay` (a connection, where nothing moves), every gold seam is also drawn as a crack, so the
 * line is already in the surface and the gold fills it.
 */
export function SeamNetwork({ id, breakpoint, resolved, surfaced, motion, underlay = false }: {
  id: string;
  breakpoint: Breakpoint;
  resolved: ResolvedLayout;
  /** Fragments whose outer edges are drawn. Open (`ground`) fragments have no edge. */
  surfaced: ReadonlySet<string>;
  motion?: { seams: MotionWindow[]; fragments: Readonly<Record<string, FragmentMotion>> };
  /** Draw the gold seams as cracks too, under the gold. */
  underlay?: boolean;
}) {
  const { geometry, shimmer } = resolved;
  const cracked = new Set(resolved.cracks ?? []);
  // Cracks are a faint line in the surface, drawn under the gold and never filled.
  const cracks = geometry.seams.filter((_, index) => underlay || cracked.has(index)).map(pathData).join(' ');
  const seams = geometry.seams.filter((_, index) => !cracked.has(index)).map(pathData).join(' ');
  const edges = Object.entries(geometry.edges)
    .filter(([fragment]) => surfaced.has(fragment))
    .flatMap(([, runs]) => runs.map(pathData))
    .join(' ');
  const gradient = `${id}-${breakpoint}-metal`;
  const fade = `${id}-${breakpoint}-fade`;
  const viewBox = `0 0 ${geometry.columns} ${geometry.rows}`;
  const box = { x: 0, y: 0, width: geometry.columns, height: geometry.rows };
  const ramp = (share: number) => [
    <stop key="a" offset="0" stopColor="#fff" stopOpacity="0" />,
    <stop key="b" offset={share} stopColor="#fff" />,
    <stop key="c" offset={1 - share} stopColor="#fff" />,
    <stop key="d" offset="1" stopColor="#fff" stopOpacity="0" />,
  ];
  return (
    <>
    <svg
      className="fg-seams"
      data-breakpoint={breakpoint}
      viewBox={viewBox}
      preserveAspectRatio="none"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={geometry.columns} y2={geometry.rows}>
          <stop offset="0" className="fg-metal-shadow" />
          <stop offset="0.3" className="fg-metal-body" />
          <stop offset="0.48" className="fg-metal-reflection" />
          <stop offset="0.62" className="fg-metal-body" />
          <stop offset="1" className="fg-metal-shadow" />
        </linearGradient>
        {cracks ? (
          <>
            <linearGradient id={`${fade}-x`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={geometry.columns} y2="0">{ramp(CRACK_FADE.x)}</linearGradient>
            <linearGradient id={`${fade}-y`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={geometry.rows}>{ramp(CRACK_FADE.y)}</linearGradient>
            <mask id={`${fade}-rows`} maskUnits="userSpaceOnUse" {...box}><rect {...box} fill={`url(#${fade}-y)`} /></mask>
            <mask id={fade} maskUnits="userSpaceOnUse" {...box}><rect {...box} fill={`url(#${fade}-x)`} mask={`url(#${fade}-rows)`} /></mask>
          </>
        ) : null}
      </defs>
      {cracks ? <path className="fg-crack" d={cracks} mask={`url(#${fade})`} /> : null}
      {motion ? (
        <>
          {Object.entries(geometry.edges).filter(([fragment]) => surfaced.has(fragment)).map(([fragment, runs]) => {
            const moving = motion.fragments[fragment];
            const d = runs.map(pathData).join(' ');
            return d ? (
              <path key={fragment} className="fg-edge" d={d} data-vc-fragment={moving ? fragment : undefined} style={moving ? fragmentMotionStyle(moving) : undefined} />
            ) : null;
          })}
          {geometry.seams.map((seam, index) => {
            if (cracked.has(index)) return null;
            const d = pathData(seam);
            return (
              <g key={index} className="fg-seam" style={seamMotionStyle(motion.seams[index]!)}>
                <path className="fg-seam-groove" d={d} />
                <path className="fg-seam-halo" d={d} />
                <path className="fg-seam-metal" d={d} stroke={`url(#${gradient})`} />
                <path className="fg-seam-light" d={d} />
              </g>
            );
          })}
        </>
      ) : (
        <>
          {edges ? <path className="fg-edge" d={edges} /> : null}
          {seams ? (
            <>
              <path className="fg-seam-groove" d={seams} />
              <path className="fg-seam-metal" d={seams} stroke={`url(#${gradient})`} />
              <path className="fg-seam-light" d={seams} />
            </>
          ) : null}
        </>
      )}
    </svg>
    {shimmer.length ? (
      // The selected seams, fully bright, seen only through a narrow moving window (the mask).
      <svg className="fg-seams fg-glints" data-breakpoint={breakpoint} viewBox={viewBox} preserveAspectRatio="none" focusable="false">
        <path className="fg-seam-glint" d={shimmer.map((index) => pathData(geometry.seams[index]!)).join(' ')} />
      </svg>
    ) : null}
    </>
  );
}
