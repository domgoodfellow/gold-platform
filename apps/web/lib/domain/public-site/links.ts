import { z } from 'zod';

/**
 * A path inside this website, optionally followed by an anchor (`/products#booking`), or an anchor
 * on the same page (`#contact`). `app.public_internal_href_ok` repeats this in the database.
 */
export const InternalHrefSchema = z.string().trim().regex(/^(?:\/[A-Za-z0-9\-/_]*(?:#[A-Za-z][A-Za-z0-9-]*)?|#[A-Za-z][A-Za-z0-9-]*)$/);

export const PublicLinkSchema = z.object({
  label: z.string().trim().min(1).max(80),
  // Content editors may link only within this website. External redirects and executable URL
  // schemes are not part of the section vocabulary.
  href: InternalHrefSchema,
}).strict();
