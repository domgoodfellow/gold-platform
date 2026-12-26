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
function scene(name: string, seed: string, pieces: Piece[], rows: { wide: number; medium: number; compact: number }, { rowMin, opening = false }: { rowMin: number; opening?: boolean }): VisualDocument {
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
      behavior: { mode: 'assembly' as CompositionMode, seed, missing: null, order: 'reading', distance: opening ? 0.2 : 1, rotation: opening ? 0.5 : 0.6, stagger: opening ? 0.6 : 0.5, seamFill: 0.2, ...(opening ? {} : { from: 'side' as const }) },
      easing: 'settle', lift: 0.4,
      scroll: opening ? { anchor: 'page-top', start: 0, end: 0.42, smoothing: 0.5 } : { anchor: 'viewport', start: 0.46, end: 0.04, smoothing: 0.5 },
    },
  });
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
