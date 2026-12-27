import { z } from 'zod';

/** Home receives Studio metadata, never revision editor content. */
export const HomeStudioSummarySchema = z.object({
  workingTotal: z.number().int().nonnegative(),
  draftTotal: z.number().int().nonnegative(),
  working: z.array(z.object({ id: z.string().uuid(), status: z.enum(['draft', 'in_review']), revision_number: z.number().int(), created_at: z.string().datetime({ offset: true }), site_id: z.string().uuid().optional(), client: z.string().nullable().default(null) })).max(5),
  /** A client's answer to a private link that no version saved since has taken up. */
  changes: z.array(z.object({ id: z.string().uuid(), site_id: z.string().uuid(), responded_at: z.string().datetime({ offset: true }), name: z.string().nullable(), client: z.string().nullable() })).max(5).default([]),
  drafts: z.array(z.object({ id: z.string().uuid(), form_id: z.string().uuid(), name: z.string(), created_at: z.string().datetime({ offset: true }) })).max(5),
  published: z.array(z.object({ id: z.string().uuid(), revision_number: z.number().int(), published_at: z.string().datetime({ offset: true }) })).max(5),
});
