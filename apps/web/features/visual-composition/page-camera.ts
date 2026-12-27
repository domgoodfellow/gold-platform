/**
 * Where a page stands as it is scrolled, when it stops for what arrives on it.
 *
 * The page travels as far as the wheel does, except at each composition with pieces to bring in:
 * there it stops, the pieces come home and the gold is laid, and only then does it go on. Pure
 * arithmetic over what was measured; `mended-surface.tsx` draws it.
 */

/** A composition with arriving pieces, in the page's own pixels. */
export interface Stop {
  top: number;
  height: number;
  /** Window heights of scrolling spent here while pieces land. */
  hold: number;
  /** Its pieces land one after another, so one too tall to be seen at once can move on between them. */
  inTurn: boolean;
}

export interface CameraPlan {
  /** How far there is to scroll, in pixels. */
  length: number;
  /** The page position at the top of the window after `scrolled` pixels. */
  at(scrolled: number): number;
  /** How far the pieces of each stop have come, 0 to 1, in the stops' order. */
  progress(index: number, scrolled: number): number;
  /** How far to scroll to have a page position at the top of the window; past a stop there, not before it. */
  scrollFor(position: number): number;
}

/** The page drifts on a little while it is stopped, so it never looks stuck. */
const DRIFT = 0.022;
/** Pieces set off just before the page has come to rest, as a share of the window. */
const LEAD = 0.24;
/** The share of a stop by which everything is home; the rest is for the gold and a breath. */
const HOME = 0.84;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface Leg { from: number; to: number; y0: number; y1: number }

export function cameraPlan(input: { height: number; window: number; header: number; stops: readonly Stop[] }): CameraPlan {
  const { height, window: tall, header } = input;
  const last = Math.max(0, height - tall);
  const legs: Leg[] = [];
  /** For each stop, the stretches of scrolling in which its pieces move, and how far each brings them. */
  const moves: { from: number; to: number; p0: number; p1: number }[][] = [];
  let scrolled = 0;
  let y = 0;
  const go = (length: number, to: number) => { legs.push({ from: scrolled, to: scrolled + length, y0: y, y1: to }); scrolled += length; y = to; };
  const travel = (to: number) => { if (to > y) go(to - y, to); };

  for (const stop of input.stops) {
    const room = tall - header;
    const over = stop.height - room;
    // In the middle of the window under the header; one taller than that starts from its top.
    travel(clamp(over > 0 ? stop.top - header : stop.top - header - (room - stop.height) / 2, y, last));
    const lead = scrolled > 0 ? Math.min(scrolled, LEAD * tall) : 0;
    const spend = stop.hold * tall;
    if (stop.inTurn && over > tall * 0.06 && y < last) {
      // Too tall to be seen at once: the upper pieces land, the page moves on, and the lower ones land.
      const start = scrolled - lead;
      go(spend * 0.55, y);
      const first = { from: start, to: start + lead + spend * 0.55 * 0.96, p0: 0, p1: 0.52 };
      travel(clamp(y + over, y, last));
      const second = { from: scrolled - Math.min(lead, over * 0.5), to: scrolled + spend * 0.45 * HOME, p0: 0.52, p1: 1 };
      go(spend * 0.45, Math.min(last, y + DRIFT * tall));
      moves.push([first, second]);
    } else {
      moves.push([{ from: scrolled - lead, to: scrolled + spend * HOME, p0: 0, p1: 1 }]);
      go(spend, Math.min(last, y + DRIFT * tall));
    }
  }
  travel(last);

  return {
    length: scrolled,
    at(value) {
      const leg = legs.find((entry) => value <= entry.to) ?? legs.at(-1);
      if (!leg) return clamp(value, 0, last);
      const share = leg.to > leg.from ? clamp((value - leg.from) / (leg.to - leg.from), 0, 1) : 1;
      return leg.y0 + (leg.y1 - leg.y0) * share;
    },
    progress(index, value) {
      let reached = 0;
      for (const move of moves[index] ?? []) if (value > move.from) reached = move.p0 + (move.p1 - move.p0) * clamp((value - move.from) / Math.max(1, move.to - move.from), 0, 1);
      return reached;
    },
    scrollFor(position) {
      const target = clamp(position, 0, last);
      const leg = legs.findLast((entry) => target >= entry.y0 && target <= entry.y1) ?? legs.at(-1);
      if (!leg) return target;
      return leg.y1 > leg.y0 ? leg.from + ((target - leg.y0) / (leg.y1 - leg.y0)) * (leg.to - leg.from) : leg.to;
    },
  };
}
