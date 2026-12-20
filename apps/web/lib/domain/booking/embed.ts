/**
 * The booking embed: what a business pastes into a website it keeps elsewhere. The loader
 * (`/embed.js`, shared with form embeds) adds one frame of `/embed/book/{address}` and sizes it.
 * Pure, so the Settings card can build it in the browser.
 */
export function bookingEmbedSnippet(origin: string, slug: string): string {
  return `<div data-gildops-booking="${slug}"></div><script async src="${origin}/embed.js"></script>`;
}
