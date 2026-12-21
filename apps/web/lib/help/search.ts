import type { HelpIndexEntry } from './article';

/**
 * Help search, in the browser over the published index. Every word typed must appear somewhere in
 * the article. Each word scores by the strongest place it appears — title 8, keyword 5, heading 3,
 * summary 2, body 1 — and a title that starts with the whole query adds 4. Ties keep catalog
 * order, so the same query always lists the same articles in the same order.
 */
export function searchHelp(query: string, entries: readonly HelpIndexEntry[]): HelpIndexEntry[] {
  const normalized = normalize(query);
  const terms = normalized.split(/\s+/).filter(Boolean);
  if (!terms.length) return [...entries];
  const scored = entries.map((entry, order) => {
    const title = normalize(entry.title);
    const keywords = normalize(entry.keywords.join(' '));
    const headings = normalize(entry.headings.join(' '));
    const summary = normalize(entry.summary);
    const text = normalize(entry.text);
    let score = title.startsWith(normalized) ? 4 : 0;
    for (const term of terms) {
      const weight = title.includes(term) ? 8 : keywords.includes(term) ? 5 : headings.includes(term) ? 3 : summary.includes(term) ? 2 : text.includes(term) ? 1 : 0;
      if (!weight) return { entry, order, score: -1 };
      score += weight;
    }
    return { entry, order, score };
  });
  return scored.filter((item) => item.score >= 0).sort((a, b) => b.score - a.score || a.order - b.order).map((item) => item.entry);
}

/** Case and accents do not matter: "reglages" finds "Réglages". */
function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('en');
}
