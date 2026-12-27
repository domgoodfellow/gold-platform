import type { ReactNode } from 'react';
import type { FormPublication } from '@/lib/domain/forms/schema';
import type { LivePart, SiteLook } from '@/lib/domain/public-site/schema';
import { FormPreview } from '@/features/forms/form-preview';
import { KeyedPublicForm } from '@/features/forms/keyed-public-form';

/** How a `form` section is drawn: a real, submitting form on a public page; a look at one in a private preview; a placeholder in Studio's canvas. */
export type FormSectionMode = 'live' | 'preview' | 'canvas';

export type FormSectionContext = {
  mode: FormSectionMode;
  /** The published forms the page names, keyed by form id — read from the forms, never from the website. */
  forms: Record<string, FormPublication>;
  /** Names for the canvas, which does not read definitions. */
  formNames?: Record<string, string>;
  /**
   * Where internal links resolve. A private preview of a draft keeps its visitor inside the preview
   * by prefixing every in-site path; the public site and the canvas leave it unset.
   */
  linkBase?: string;
  /**
   * How the page moves, its compositions and its own flow and arrivals alike: following the
   * window's scroll (`scroll`, only where the page owns its window and `CompositionMotion` runs),
   * compositions held at a point (Studio's scrubber), or, when unset, everything shown whole.
   */
  composition?: 'scroll' | { progress: number; sections?: Readonly<Record<string, number>> };
  /**
   * The hosting page's own actions, where it has them (a GildOps product page's, from its
   * catalogue). A composition draws them where its words ask; nothing in a revision writes them.
   */
  pageActions?: ReactNode;
  /** What GildOps' website is made of, where it chose a look: compositions work their geometry out for it. */
  look?: SiteLook;
  /** The words on the page can be typed over where they stand (Studio's canvas), so each says which it is. */
  writable?: boolean;
  /** GildOps' working parts, by name, where the page is really served or previewed; a placeholder stands in elsewhere. */
  live?: Partial<Record<LivePart, ReactNode>>;
  /** The section around a working part already gives it its place. */
  bare?: boolean;
};

/**
 * The website's one form section: words around a form the business owns. It holds no field — the
 * form is drawn by the same renderer the hosted page and the builder use, from the form's own
 * published revision. A form that is not published, or was archived, draws nothing on a public page
 * rather than a hole with an apology in it.
 */
export function FormSection({ heading, body, formId, context, anchorId }: {
  heading: string; body: string; formId: string; context: FormSectionContext;
  /** Set on the first form of a page only, so a page never holds two elements with one id. */
  anchorId?: string;
}) {
  const form = context.forms[formId];
  if (!form && context.mode === 'live') return null;

  return (
    <section id={anchorId} className="scroll-mt-24 mx-auto w-full max-w-xl" aria-labelledby={`form-section-${formId}`}>
      <h2 id={`form-section-${formId}`} className="text-2xl font-semibold tracking-tight sm:text-3xl">{heading}</h2>
      {body ? <p className="mt-3 text-muted">{body}</p> : null}
      <div className="mt-8 rounded-xl border border-border bg-surface p-6 shadow-sm">
        {context.mode === 'canvas' ? (
          <p className="text-sm text-muted">Form: {context.formNames?.[formId] ?? 'not available'}</p>
        ) : !form ? (
          <p className="text-sm text-muted">This form is not published, so visitors will see nothing here.</p>
        ) : context.mode === 'preview' ? (
          <FormPreview definition={form.definition} showTitle={false} />
        ) : (
          <KeyedPublicForm definition={form.definition} revisionId={form.revisionId} publicKey={form.publicKey} source="website" showTitle={false} />
        )}
      </div>
    </section>
  );
}
