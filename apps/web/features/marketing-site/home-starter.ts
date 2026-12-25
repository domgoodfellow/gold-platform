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
type Piece = { id: string; label: string; content: VisualContent; areas: Areas; place?: VisualPlace };

const demo = (view: DemoView, title: string, items: Item[]): VisualContent => ({
  component: 'demo', view, title,
  items: items.map(([text, meta, icon, marked]) => ({ text, meta, ...(icon ? { icon } : {}), ...(marked ? { marked } : {}) })),
});
const intro = (heading: string, body: string, level: 1 | 2 = 2, actions: { label: string; href: string }[] = []): VisualContent => ({ component: 'intro', label: '', heading, level, body, actions });
const at = (wide: GridArea, medium: GridArea, compact: GridArea): Areas => ({ wide, medium, compact });

const STONES = ['porcelain', 'mist', 'quiet', 'porcelain'];

function scene(name: string, seed: string, pieces: Piece[], rows: { wide: number; medium: number; compact: number }, opening = false): VisualDocument {
  let stone = 0;
  const fragments: VisualFragment[] = pieces.map(({ id, label, content, place }) => ({ id, label, content, ...(place ? { place } : {}), material: content.component === 'intro' ? 'ground' : STONES[stone++ % STONES.length]! }));
  const layout = (width: keyof Areas, columns: number) => ({
    columns, rows: rows[width],
    areas: Object.fromEntries(pieces.map((piece) => [piece.id, piece.areas[width]])),
    irregularity: { x: width === 'compact' ? 0.02 : 0.12, y: 0.1, seed: `${seed}-${width}` },
  });
  return documentFromComposition({ name: seed, shimmer: 2, layouts: { wide: layout('wide', 12), medium: layout('medium', 6), compact: layout('compact', 1) } }, {
    name,
    materials: ['ground', ...new Set(STONES)].map((key) => structuredClone(MATERIAL_PRESETS[key]!)),
    fragments,
    canvas: { maxWidth: 1440, rowMin: 6, compact: 'reduced' },
    gold: { light: { ...GOLD_PRESETS.classic!.light }, dark: { ...GOLD_PRESETS.classic!.dark }, width: 3, glow: 0.5, shimmer: true },
    lighting: { intensity: 0.6, angle: 0, follow: true },
    motion: {
      behavior: { mode: 'assembly' as CompositionMode, seed, missing: null, order: 'reading', distance: opening ? 0.4 : 0.5, rotation: opening ? 0.3 : 0.45, stagger: 0.6, seamFill: 0.2 },
      easing: 'settle', lift: 0.4,
      scroll: opening ? { anchor: 'page-top', start: 0, end: 0.42, smoothing: 0.5 } : { anchor: 'viewport', start: 0.82, end: 0.12, smoothing: 0.5 },
    },
  });
}

export function homeStarter(id: () => string): WebsiteSection[] {
  const composition = (document: VisualDocument): WebsiteSection => ({ id: id(), kind: 'composition', document, source: null, overrides: [] });
  return [
    composition(scene('Opening', 'home-opening', [
      { id: 'words', label: 'Heading', content: intro('Every part of the business, back in one piece.', 'AI, automation and business software, set up around how you work.', 1, [{ label: 'Talk to us', href: '/demo' }, { label: 'See how it works', href: '/how-it-works' }]), areas: at([0, 0, 5, 6], [0, 0, 6, 3], [0, 0, 1, 3]) },
      { id: 'call', label: 'Call', content: demo('call', 'AI receptionist, on the line', [['Dana Whitlock', 'Calling about her quote', 'phone', true], ['Wants to go ahead', '1 min 12 s']]), areas: at([5, 0, 4, 3], [0, 3, 3, 2], [0, 3, 1, 2]) },
      { id: 'record', label: 'Customer', content: demo('call', 'Customer record', [['14 Alder Court', 'Home'], ['Gas furnace, 2004', 'Equipment'], ['6 jobs', 'Since 2021']]), areas: at([9, 0, 3, 3], [3, 3, 3, 2], [0, 5, 1, 2]) },
      { id: 'day', label: 'Schedule', content: demo('agenda', 'Thursday 15', [['Boiler service', '8:00'], ['Dana’s furnace', '10:30', 'check', true], ['Annual service', '14:30']]), areas: at([5, 3, 3, 3], [0, 5, 3, 2], [0, 7, 1, 2]) },
      { id: 'invoice', label: 'Invoice', content: demo('call', 'Invoice 1042', [['$4,780', 'Paid in full', 'invoice', true], ['Matched to the job', 'Same day']]), areas: at([8, 3, 4, 3], [3, 5, 3, 2], [0, 9, 1, 2]) },
    ], { wide: 6, medium: 7, compact: 11 }, true)),

    composition(scene('Answering', 'home-answering', [
      { id: 'talk', label: 'Conversation', content: demo('steps', 'AI receptionist, live', [['Northside Heating, how can I help?', 'Receptionist', 'phone'], ['I got your quote. I’d like to go ahead.', 'Dana', 'person', true], ['Thursday at 10:30 is open. Does that suit?', 'Receptionist', 'calendar'], ['Thursday’s perfect.', 'Dana', 'check']]), areas: at([0, 0, 5, 6], [0, 2, 6, 2], [0, 2, 1, 3]) },
      { id: 'words', label: 'Heading', content: intro('Someone always answers.', 'The AI receptionist answers with the information you approve, and passes the call to your team when a person is needed.'), areas: at([5, 0, 7, 3], [0, 0, 6, 2], [0, 0, 1, 2]) },
      { id: 'heard', label: 'Understood', content: demo('call', 'Understood from the call', [['Accept the quote', 'Wants'], ['Thursday, 10:30', 'When'], ['Not needed', 'Follow-up']]), areas: at([5, 3, 3, 3], [0, 4, 3, 2], [0, 5, 1, 2]) },
      { id: 'kept', label: 'Kept on record', content: demo('agenda', 'Dana Whitlock', [['Call answered', 'Today', 'phone', true], ['Quote sent', '9 Apr', 'mail'], ['Site visit', '6 Apr', 'job']]), areas: at([8, 3, 4, 3], [3, 4, 3, 2], [0, 7, 1, 2]) },
    ], { wide: 6, medium: 6, compact: 9 })),

    composition(scene('Scheduling', 'home-scheduling', [
      { id: 'words', label: 'Heading', content: intro('The work books itself.', 'A rule turns the accepted quote into a job, finds the crew and tells the customer. You decide what each rule may do.'), areas: at([0, 0, 5, 3], [0, 0, 6, 2], [0, 0, 1, 2]) },
      { id: 'rule', label: 'Rule', content: demo('steps', 'When a quote is accepted', [['Create a booking', 'Thursday, 10:30', 'calendar'], ['Assign the nearest free crew', '12 minutes away', 'person'], ['Text Dana', 'Sent', 'message', true]]), areas: at([5, 0, 7, 3], [0, 2, 6, 2], [0, 2, 1, 3]), place: { x: 'fill', y: 'center' } },
      { id: 'early', label: 'Tuesday', content: demo('agenda', 'Tuesday 13', [['Duct cleaning', '9:30'], ['No heat, Birch St', '13:00']]), areas: at([0, 3, 4, 2], [0, 4, 3, 2], [0, 5, 1, 2]) },
      { id: 'booked', label: 'Thursday', content: demo('agenda', 'Thursday 15', [['Dana’s furnace', '10:30', 'check', true], ['Annual service', '14:30']]), areas: at([4, 3, 4, 2], [3, 4, 3, 2], [0, 7, 1, 2]) },
      { id: 'late', label: 'Friday', content: demo('agenda', 'Friday 16', [['Thermostat swap', '9:00'], ['Quote visit', '11:00']]), areas: at([8, 3, 4, 2], [0, 6, 6, 2], [0, 9, 1, 2]) },
    ], { wide: 5, medium: 8, compact: 11 })),

    composition(scene('Getting paid', 'home-paid', [
      { id: 'site', label: 'Website', content: demo('call', 'yourbusiness.example', [['Your install is complete', 'Customer portal', 'check', true], ['10 years', 'Warranty'], ['April 2028', 'Next service'], ['Book a visit', 'Open day and night']]), areas: at([0, 0, 4, 6], [0, 2, 6, 2], [0, 2, 1, 3]) },
      { id: 'words', label: 'Heading', content: intro('And the work turns into money.', 'Customers see their own jobs and invoices, pay online, and every payment lands against the job it belongs to.'), areas: at([4, 0, 8, 3], [0, 0, 6, 2], [0, 0, 1, 2]) },
      { id: 'invoice', label: 'Invoice', content: demo('call', 'Invoice 1042', [['$4,780', 'Paid in full', 'invoice', true], ['$3,450', 'Furnace'], ['$1,330', 'Fitting and removal']]), areas: at([4, 3, 4, 3], [0, 4, 3, 2], [0, 5, 1, 2]) },
      { id: 'month', label: 'Money in', content: demo('board', 'Payments this week', [['Whitlock $4,780', 'Paid', undefined, true], ['Okafor $620', 'Paid'], ['Reyes $1,240', 'Due'], ['Birch St $310', 'Due']]), areas: at([8, 3, 4, 3], [3, 4, 3, 2], [0, 7, 1, 2]) },
    ], { wide: 6, medium: 6, compact: 9 })),

    { id: id(), kind: 'cta', heading: 'Bring the piece only you know.', body: 'Tell us what you use today and where it breaks. We’ll say what fits and what it costs.', primaryCta: { label: 'Talk to us', href: '/demo' }, secondaryCta: { label: 'See the plans', href: '/pricing' } },
  ];
}
