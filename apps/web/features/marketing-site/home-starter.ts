import type { WebsiteSection } from '@/lib/domain/public-site/schema';
import type { CompositionMode, DemoIcon, DemoView, VisualContent, VisualDocument, VisualFragment, VisualPlace } from '@/lib/domain/public-site/visual-document';
import { documentFromComposition, GOLD_PRESETS, MATERIAL_PRESETS } from '@/features/visual-composition/authoring';
import type { GridArea } from '@/features/visual-composition/geometry';

/**
 * A homepage Studio can start from, for GildOps' own website: one customer's call followed from the
 * phone to the payment, each part of it a composition of product demonstrations. It is copied into
 * a draft and is the website's own from then on, like every other starting point.
 */

type Item = [text: string, meta: string, icon?: DemoIcon, marked?: boolean];
type Areas = { wide: GridArea; medium: GridArea; compact: GridArea };
type Piece = { id: string; label: string; content: VisualContent | null; areas: Areas; place?: VisualPlace; gap?: VisualFragment['gap'] };

const demo = (view: DemoView, title: string, items: Item[]): VisualContent => ({
  component: 'demo', view, title,
  items: items.map(([text, meta, icon, marked]) => ({ text, meta, ...(icon ? { icon } : {}), ...(marked ? { marked } : {}) })),
});
const intro = (heading: string, body: string, level: 1 | 2 = 2, actions: { label: string; href: string }[] = []): VisualContent => ({ component: 'intro', label: '', heading, level, body, actions });
const at = (wide: GridArea, medium: GridArea, compact: GridArea): Areas => ({ wide, medium, compact });

const STONES = ['porcelain', 'mist', 'quiet', 'porcelain'];

/** Bare surface between two pieces: nothing stands there, and nothing is broken off it. */
const bare = (id: string, areas: Areas): Piece => ({ id, label: 'Surface', content: null, areas });
const TOP: VisualPlace = { x: 'fill', y: 'start' };

/** Twenty-four columns on a wide screen, so a cluster can stand clear of the next. The pieces that touch come in as one sheet, or, for the opening, each piece from around its own place. */
function scene(name: string, seed: string, pieces: Piece[], rows: { wide: number; medium: number; compact: number }, { rowMin, opening = false, missing, from = 'side' }: { rowMin: number; opening?: boolean; missing?: string; from?: 'side' | 'below' }): VisualDocument {
  let stone = 0;
  const fragments: VisualFragment[] = pieces.map(({ id, label, content, place, gap }) => ({ id, label, content, ...(content && content.component !== 'intro' ? { place: place ?? TOP } : place ? { place } : {}), ...(gap ? { gap } : {}), material: !content || content.component === 'intro' ? 'ground' : STONES[stone++ % STONES.length]! }));
  const layout = (width: keyof Areas, across: number) => ({
    columns: across, rows: rows[width],
    areas: Object.fromEntries(pieces.map((piece) => [piece.id, piece.areas[width]])),
    irregularity: { x: width === 'compact' ? 0.02 : 0.1, y: 0.16, seed: `${seed}-${width}` },
  });
  return documentFromComposition({ name: seed, shimmer: 2, layouts: { wide: layout('wide', 24), medium: layout('medium', 6), compact: layout('compact', 1) } }, {
    name,
    materials: ['ground', ...new Set(STONES)].map((key) => structuredClone(MATERIAL_PRESETS[key]!)),
    fragments,
    canvas: { maxWidth: 1440, rowMin, compact: 'reduced' },
    gold: { light: { ...GOLD_PRESETS.classic!.light }, dark: { ...GOLD_PRESETS.classic!.dark }, width: 3, glow: 0.5, shimmer: true },
    lighting: { intensity: 0.6, angle: 0, follow: true },
    motion: {
      behavior: missing ? { mode: 'repair' as CompositionMode, seed, missing, from, order: 'reading', distance: 1, rotation: 0.6, stagger: 0, seamFill: 0.2 } : { mode: 'assembly' as CompositionMode, seed, missing: null, order: 'reading', distance: opening ? 0.2 : 1, rotation: opening ? 0.5 : 0.6, stagger: opening ? 0.6 : 0.5, seamFill: 0.2, ...(opening ? {} : { from: 'side' as const }) },
      easing: 'settle', lift: 0.4,
      scroll: opening ? { anchor: 'page-top', start: 0, end: 0.42, smoothing: 0.5 } : { anchor: 'viewport', start: 0.46, end: 0.04, smoothing: 0.5 },
    },
  });
}

/** Where a product's page opens: its words, what a business already has, and the one piece it is missing. */
function repairScene(name: string, seed: string, words: { label: string; heading: string; body: string; link?: { label: string; href: string } }, pieces: Piece[], missing: string, from?: 'side' | 'below'): VisualDocument {
  const copy: Piece = {
    id: 'words', label: 'Heading',
    content: { component: 'intro', label: words.label, heading: words.heading, level: 1, body: words.body, actions: words.link ? [words.link] : [], pageActions: true },
    areas: at([0, 0, 9, 18], [0, 0, 6, 5], [0, 0, 1, 5]),
  };
  const around = openSurface([copy, ...pieces], { wide: [24, 18], medium: [6, 15], compact: [1, 18] });
  return scene(name, seed, [copy, ...pieces, ...around.pieces], around.rows, { rowMin: 2.1, opening: true, missing, from });
}

/** The surface nothing stands on, as the fewest pieces that cover it: the same ones at every width, so a width short of them gets another row. */
function openSurface(pieces: Piece[], grids: Record<keyof Areas, [columns: number, rows: number]>): { pieces: Piece[]; rows: { wide: number; medium: number; compact: number } } {
  const widths = ['wide', 'medium', 'compact'] as const;
  const found = widths.map((width) => {
    const [columns, rows] = grids[width];
    const taken = Array.from({ length: rows }, () => Array<boolean>(columns).fill(false));
    const take = ([x, y, across, down]: GridArea) => { for (let r = y; r < y + down; r += 1) for (let c = x; c < x + across; c += 1) taken[r]![c] = true; };
    for (const piece of pieces) take(piece.areas[width]);
    const open: GridArea[] = [];
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) {
      if (taken[y]![x]) continue;
      let across = 1; while (x + across < columns && !taken[y]![x + across]) across += 1;
      let down = 1; while (y + down < rows && taken[y + down]!.slice(x, x + across).every((cell) => !cell)) down += 1;
      open.push([x, y, across, down]); take([x, y, across, down]);
    }
    return open;
  });
  const most = Math.max(...found.map((open) => open.length));
  const rows = widths.map((width, at) => {
    let total = grids[width][1];
    while (found[at]!.length < most) { found[at]!.push([0, total, grids[width][0], 1]); total += 1; }
    return total;
  });
  return { pieces: Array.from({ length: most }, (_, index) => bare(`surface-${index + 1}`, { wide: found[0]![index]!, medium: found[1]![index]!, compact: found[2]![index]! })), rows: { wide: rows[0]!, medium: rows[1]!, compact: rows[2]! } };
}

const OPENING_PIECES: Record<string, { pieces: Piece[]; missing: string; from?: 'side' | 'below' }> = {
  dialer: {
    missing: 'phone', from: 'below',
    pieces: [
      { id: 'list', label: 'Call list', content: demo('facts', '4 to call', [['Next', 'Omar Reyes', undefined, true], ['9:20', 'Joan Petrie'], ['9:40', 'Kit Alvarez'], ['10:00', 'Sam Osei']]), areas: at([10, 1, 4, 10], [0, 5, 3, 5], [0, 5, 1, 3]) },
      { id: 'phone', label: 'Dialer', content: demo('keypad', 'Omar Reyes', [['(416) 555-0142', 'Ready to call'], ['Mute', ''], ['Call', '', undefined, true], ['Delete', '']]), gap: { title: 'No phone here.', body: 'Calls happen on a mobile and get typed up later.' }, areas: at([14, 0, 5, 18], [3, 5, 3, 10], [0, 8, 1, 6]) },
      { id: 'customer', label: 'Customer', content: demo('facts', 'Omar Reyes', [['$9,150', 'Quote 322'], ['Ready', 'Phone']]), areas: at([19, 1, 5, 7], [0, 10, 3, 3], [0, 14, 1, 2]) },
      { id: 'notes', label: 'Notes', content: demo('call', 'Notes', [['Starts when you call.', 'Saved to the customer when you hang up.']]), areas: at([19, 8, 5, 7], [0, 13, 3, 2], [0, 16, 1, 2]) },
    ],
  },
  sales: {
    missing: 'next',
    pieces: [
      { id: 'inquiry', label: 'Inquiry', content: demo('talk', 'From the website', [['We need two units replaced before June.', 'Priya Nair'], ['Can someone quote this week?', 'Priya Nair']]), areas: at([10, 0, 7, 8], [0, 5, 3, 4], [0, 5, 1, 3]) },
      { id: 'deal', label: 'Opportunity', content: demo('facts', 'Nair, two units', [['Quoting', 'Stage'], ['$12,400', 'Value'], ['Lena', 'Owner']]), areas: at([17, 0, 7, 8], [3, 5, 3, 4], [0, 8, 1, 3]) },
      { id: 'next', label: 'Follow-up', content: demo('agenda', 'Every next step has a date', [['Send the quote', 'Today', undefined, true], ['Call if there is no answer', 'Thursday'], ['Book the site visit', 'Next week']]), gap: { title: 'Then someone has to remember.', body: 'The follow-up lives in one person’s head.' }, areas: at([10, 8, 14, 6], [0, 9, 6, 4], [0, 11, 1, 4]) },
      { id: 'history', label: 'Conversation', content: demo('call', 'Conversation', [['2 emails, 1 call', 'Kept on the customer’s record.']]), areas: at([11, 14, 12, 4], [0, 13, 6, 2], [0, 15, 1, 2]) },
    ],
  },
  operations: {
    missing: 'week',
    pieces: [
      { id: 'quote', label: 'Quote', content: demo('facts', 'Quote 318', [['Dana Whitlock', 'Customer'], ['$4,780', 'Amount'], ['Accepted', 'Status', undefined, true]]), areas: at([10, 0, 7, 7], [0, 5, 3, 4], [0, 5, 1, 3]) },
      { id: 'crew', label: 'Crew', content: demo('facts', 'Marcus and Priya', [['Van 2', 'Vehicle'], ['Thursday', 'Free']]), areas: at([17, 0, 7, 7], [3, 5, 3, 4], [0, 8, 1, 2]) },
      { id: 'week', label: 'Schedule', content: demo('board', 'This week', [['Boiler service', 'Wed'], ['Annual service', 'Wed'], ['Furnace install', 'Thu', undefined, true], ['Quote visit', 'Fri'], ['Thermostat swap', 'Fri']]), gap: { title: 'The day lives on a whiteboard.', body: 'Moved twice, and nobody told the crew.' }, areas: at([10, 7, 14, 7], [0, 9, 6, 4], [0, 10, 1, 4]) },
      { id: 'invoice', label: 'Invoice', content: demo('call', 'Invoice 1042', [['$4,780.00', 'Made from the finished job.']]), areas: at([11, 14, 6, 4], [0, 13, 3, 2], [0, 14, 1, 2]) },
      { id: 'told', label: 'Customer', content: demo('call', 'Text to Dana', [['You’re booked for Thursday, 10:30.', 'Sent']]), areas: at([17, 14, 6, 4], [3, 13, 3, 2], [0, 16, 1, 2]) },
    ],
  },
  'customer-service': {
    missing: 'case', from: 'side',
    pieces: [
      { id: 'message', label: 'Message', content: demo('talk', 'New message', [['The heat is off again since last night.', 'Dana Whitlock'], ['You were here in April.', 'Dana Whitlock']]), areas: at([10, 0, 6, 9], [0, 5, 3, 4], [0, 5, 1, 3]) },
      { id: 'case', label: 'Case', content: demo('facts', 'Case 204', [['Lena', 'Assigned to', undefined, true], ['Today, 4 p.m.', 'Reply due'], ['Furnace, 2004', 'About'], ['Visit booked', 'Next']]), gap: { title: 'Who has this one?', body: 'Three people saw it. Nobody answered.' }, areas: at([16, 0, 8, 11], [3, 5, 3, 8], [0, 8, 1, 4]) },
      { id: 'record', label: 'Customer', content: demo('facts', 'Dana Whitlock', [['6 jobs', 'Since 2021'], ['14 Alder Court', 'Home']]), areas: at([10, 9, 6, 8], [0, 9, 3, 4], [0, 12, 1, 3]) },
      { id: 'reply', label: 'Reply', content: demo('call', 'Reply', [['Marcus can be there today at 2.', 'Sent from the case, kept with it.']]), areas: at([16, 11, 8, 6], [0, 13, 6, 2], [0, 15, 1, 2]) },
    ],
  },
};

/** The paths whose page opens on a repair in the mended look. */
export const OPENING_PATHS = Object.keys(OPENING_PIECES);

/**
 * A built-in page as the mended look opens it: the same words, beside what they are about. Any other
 * look, a page without an opening of its own, and a page somebody has edited keep what they have.
 */
export function mendedPage<P extends { slug: string; sections: WebsiteSection[] }>(page: P, look: string | undefined): P {
  const opening = OPENING_PIECES[page.slug];
  const [hero, ...rest] = page.sections;
  if (look !== 'mended' || !opening || hero?.kind !== 'hero') return page;
  const document = repairScene('Opening', `${page.slug}-opening`, { label: hero.eyebrow, heading: hero.heading, body: hero.body, link: hero.secondaryCta }, opening.pieces, opening.missing, opening.from);
  return { ...page, sections: [{ id: hero.id, kind: 'composition', document, source: null, overrides: [] }, ...rest] };
}

export function homeStarter(id: () => string): WebsiteSection[] {
  const composition = (document: VisualDocument): WebsiteSection => ({ id: id(), kind: 'composition', document, source: null, overrides: [] });
  return [
    composition(scene('Opening', 'home-opening', [
      { id: 'words', label: 'Heading', content: intro('Your business, made whole.', 'You’ve built something that works. We make the pieces it’s missing, from an AI receptionist to scheduling and invoicing, and set them into what you already run.', 1, [{ label: 'Talk to us', href: '/demo' }, { label: 'See how it works', href: '/how-it-works' }]), areas: at([0, 0, 11, 18], [0, 0, 6, 5], [0, 0, 1, 5]) },
      { id: 'call', label: 'AI receptionist', content: demo('wave', 'AI receptionist', [['Answering Dana', '']]), areas: at([12, 0, 6, 6], [0, 5, 3, 3], [0, 5, 1, 3]) },
      { id: 'record', label: 'Customers', content: demo('facts', 'Dana Whitlock', [['Q-318, $4,780', 'Open quote'], ['14 Alder Court', 'Home'], ['2021', 'Customer since']]), areas: at([18, 0, 6, 7], [3, 5, 3, 3], [0, 8, 1, 3]) },
      { id: 'rule', label: 'Automation', content: demo('call', 'Automation', [['Book the job, tell the crew, text the customer', 'The step once done by hand.']]), areas: at([11, 6, 7, 7], [0, 8, 3, 3], [0, 11, 1, 3]) },
      { id: 'day', label: 'Schedule', content: demo('call', 'Schedule', [['Thursday, 10:30', 'Furnace install. Marcus and Priya.']]), areas: at([18, 7, 6, 5], [3, 8, 3, 3], [0, 14, 1, 2]) },
      { id: 'invoice', label: 'Invoices', content: demo('call', 'Invoices', [['$4,780.00', 'Paid in full']]), areas: at([12, 13, 6, 5], [0, 11, 6, 2], [0, 16, 1, 2]) },
      bare('beside', at([11, 13, 1, 5], [0, 13, 6, 1], [0, 18, 1, 1])),
      bare('above', at([11, 0, 1, 6], [0, 14, 3, 1], [0, 19, 1, 1])),
      bare('under', at([18, 12, 6, 6], [3, 14, 3, 1], [0, 20, 1, 1])),
    ], { wide: 18, medium: 15, compact: 21 }, { rowMin: 2.1, opening: true })),

    composition(scene('Calls and customers', 'home-answering', [
      { id: 'talk', label: 'AI receptionist', content: demo('talk', 'AI receptionist, live transcript', [['Northside Heating, how can I help?', 'Receptionist'], ['I got your quote for the furnace. I’d like to go ahead.', 'Dana'], ['That’s quote 318. Thursday at 10:30, does that suit?', 'Receptionist'], ['Thursday’s perfect.', 'Dana']]), gap: { title: 'Calls that ring out.', body: 'After hours, on another line, up a ladder.' }, areas: at([0, 0, 7, 12], [0, 4, 3, 7], [0, 3, 1, 6]) },
      { id: 'line', label: 'On the line', content: demo('wave', 'On the line', [['Dana Whitlock', '1 min 12 s']]), areas: at([7, 0, 5, 5], [3, 4, 3, 3], [0, 9, 1, 2]) },
      { id: 'words', label: 'Heading', content: intro('Every call is answered, then remembered.', 'The AI receptionist picks up and understands the request. Then it writes it into the customer’s record, so nobody has to.', 2, [{ label: 'More on the AI receptionist', href: '/products#ai-receptionist' }]), areas: at([13, 0, 11, 8], [0, 0, 6, 4], [0, 0, 1, 3]) },
      { id: 'heard', label: 'Understood', content: demo('facts', 'Understood from the call', [['Accept Q-318', 'Wants'], ['Thu, 10:30', 'When'], ['Not needed', 'Follow up']]), areas: at([7, 5, 5, 7], [3, 7, 3, 4], [0, 11, 1, 3]) },
      { id: 'record', label: 'Customer record', content: demo('call', 'Customer record', [['Dana Whitlock', 'Quote 318, accepted']]), gap: { title: 'Details on sticky notes.', body: 'If they get written down at all.' }, areas: at([13, 8, 11, 4], [0, 12, 6, 2], [0, 15, 1, 2]) },
      bare('foot', at([0, 12, 12, 7], [0, 11, 6, 1], [0, 14, 1, 1])),
      bare('between', at([12, 0, 1, 19], [0, 18, 6, 1], [0, 23, 1, 1])),
      { id: 'activity', label: 'Activity', content: demo('facts', 'Activity', [['Today', 'Call answered', undefined, true], ['9 Apr', 'Quote sent'], ['6 Apr', 'Site visit']]), areas: at([13, 12, 6, 7], [0, 14, 3, 4], [0, 17, 1, 3]) },
      { id: 'home', label: 'Home', content: demo('facts', 'Home', [['14 Alder Court', ''], ['Gas furnace, 2004', ''], ['6 jobs since 2021', '']]), areas: at([19, 12, 5, 7], [3, 14, 3, 4], [0, 20, 1, 3]) },
    ], { wide: 19, medium: 19, compact: 24 }, { rowMin: 2.2 })),

    composition(scene('Work and schedule', 'home-scheduling', [
      { id: 'words', label: 'Heading', content: intro('A yes sets the work in motion.', 'When Dana accepts, the job is booked, the crew is assigned and the calendar fills itself in.', 2, [{ label: 'More on automation', href: '/products#automation' }]), areas: at([0, 0, 9, 8], [0, 0, 6, 4], [0, 0, 1, 3]) },
      { id: 'when', label: 'When', content: demo('call', 'When this happens', [['A quote is accepted', '']]), gap: { title: 'Steps someone has to remember.', body: 'Book it, tell the crew, text the customer.' }, areas: at([10, 0, 8, 4], [0, 4, 4, 2], [0, 3, 1, 2]) },
      { id: 'create', label: 'Create', content: demo('call', 'Create', [['A booking', '']]), areas: at([18, 0, 6, 4], [4, 4, 2, 2], [0, 5, 1, 2]) },
      { id: 'send', label: 'Send', content: demo('call', 'Send', [['A text to Dana', 'Sent, 9:42']]), areas: at([10, 4, 5, 4], [0, 6, 2, 2], [0, 7, 1, 2]) },
      { id: 'assign', label: 'Assign', content: demo('call', 'Assign', [['The nearest free crew', 'Marcus and Priya, 12 minutes away']]), areas: at([15, 4, 9, 4], [2, 6, 4, 2], [0, 9, 1, 2]) },
      bare('between', at([0, 8, 24, 2], [0, 8, 6, 1], [0, 11, 1, 1])),
      bare('beside', at([9, 0, 1, 8], [0, 17, 6, 1], [0, 22, 1, 1])),
      { id: 'mon', label: 'Monday', content: demo('agenda', 'Mon 12', [['Boiler service', '8:00'], ['No heat, Birch St', '13:00']]), gap: { title: 'Jobs kept in someone’s head.', body: 'Or on the whiteboard at the shop.' }, areas: at([0, 10, 5, 7], [0, 9, 3, 3], [0, 12, 1, 2]) },
      { id: 'tue', label: 'Tuesday', content: demo('agenda', 'Tue 13', [['Duct cleaning', '9:30']]), areas: at([5, 10, 4, 7], [3, 9, 3, 3], [0, 14, 1, 2]) },
      { id: 'wed', label: 'Wednesday', content: demo('agenda', 'Wed 14', [['Heat pump survey', '8:00'], ['Annual service', '14:30']]), areas: at([9, 10, 5, 7], [0, 12, 3, 3], [0, 16, 1, 2]) },
      { id: 'thu', label: 'Thursday', content: demo('agenda', 'Thu 15', [['Furnace install, Dana Whitlock', '10:30', undefined, true]]), areas: at([14, 10, 5, 7], [3, 12, 3, 3], [0, 18, 1, 2]) },
      { id: 'fri', label: 'Friday', content: demo('agenda', 'Fri 16', [['Thermostat swap', '9:00'], ['Quote visit', '11:00']]), areas: at([19, 10, 5, 7], [0, 15, 6, 2], [0, 20, 1, 2]) },
    ], { wide: 17, medium: 18, compact: 23 }, { rowMin: 2.2 })),

    composition(scene('Money and portals', 'home-paid', [
      { id: 'site', label: 'Website', content: demo('call', 'northsideheating.example', [['Warm by tonight.', 'Heating repair, seven days a week.']]), gap: { title: 'Nowhere for customers to look.', body: 'So they phone to ask.' }, areas: at([0, 0, 8, 6], [0, 4, 3, 3], [0, 4, 1, 2]) },
      { id: 'words', label: 'Heading', content: intro('The work turns into money, and everyone can see it.', 'Finished jobs become invoices. Customers pay, check progress and find their paperwork on your own site.'), areas: at([10, 0, 14, 7], [0, 0, 6, 4], [0, 0, 1, 4]) },
      { id: 'portal', label: 'Customer portal', content: demo('facts', 'Your install is complete', [['Paid', 'Invoice 1042', undefined, true], ['10 years', 'Warranty'], ['April 2028', 'Next service'], ['Marcus and Priya', 'Your crew']]), areas: at([0, 6, 8, 8], [3, 4, 3, 5], [0, 6, 1, 4]) },
      bare('beside', at([8, 0, 2, 20], [0, 7, 3, 2], [0, 10, 1, 1])),
      bare('foot', at([0, 14, 8, 6], [0, 16, 6, 1], [0, 22, 1, 1])),
      bare('over', at([10, 7, 14, 1], [0, 9, 6, 1], [0, 21, 1, 1])),
      { id: 'invoice', label: 'Invoice', content: demo('call', 'Invoice 1042', [['$4,780', 'Paid in full', undefined, true]]), gap: { title: 'Invoices that go out late.', body: 'Once someone finds the time.' }, areas: at([10, 8, 6, 6], [0, 10, 3, 3], [0, 11, 1, 2]) },
      { id: 'weeks', label: 'Money in', content: demo('chart', 'Money in, last 6 weeks', [['Six weeks ago', '$8,200'], ['Five weeks ago', '$9,600'], ['Four weeks ago', '$8,900'], ['Three weeks ago', '$11,400'], ['Last week', '$12,100'], ['This week', '$16,900', undefined, true]]), areas: at([16, 8, 8, 6], [3, 10, 3, 3], [0, 13, 1, 3]) },
      { id: 'lines', label: 'Lines', content: demo('facts', 'What it was for', [['$3,450', 'Furnace'], ['$1,150', 'Fitting'], ['$180', 'Old unit removal']]), areas: at([10, 14, 6, 6], [0, 13, 3, 3], [0, 16, 1, 3]) },
      { id: 'matched', label: 'Matched', content: demo('call', 'Matched to', [['Dana’s furnace install', 'Payment, job and quote agree.']]), areas: at([16, 14, 8, 6], [3, 13, 3, 3], [0, 19, 1, 2]) },
    ], { wide: 20, medium: 17, compact: 23 }, { rowMin: 2.1 })),

    { id: id(), kind: 'cta', heading: 'The last piece is how you work.', body: 'Tell us what you use today and where it breaks. We map it, set up the missing parts, and you approve everything before it goes live.', primaryCta: { label: 'Talk to us', href: '/demo' }, secondaryCta: { label: 'See the plans', href: '/pricing' } },
    { id: id(), kind: 'live', part: 'consultation_form' },
  ];
}

/** What the starting homepage says once it has been read, seen whole from further away. */
export const HOME_STARTER_OVERVIEW = { heading: 'One surface, end to end.', body: 'What you had is still there. What was missing is now part of it.' };
