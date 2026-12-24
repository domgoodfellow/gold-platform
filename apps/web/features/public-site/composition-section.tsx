import type { SectionOf } from '@/lib/domain/public-site/schema';
import { DocumentStage } from '@/features/visual-composition/document-stage';
import type { FormSectionContext } from './form-section';

/**
 * A composition section, drawn from its stored visual document. It moves with the scroll only where
 * a motion controller runs (`context.composition === 'scroll'`); held at a point in Studio while
 * scrubbing; shown whole everywhere else, so a page without the controller never shows it apart.
 */
export function CompositionSection({ section, context }: { section: SectionOf<'composition'>; context: FormSectionContext }) {
  const playback = context.composition;
  return (
    <DocumentStage
      id={`composition-${section.id}`}
      document={section.document}
      progress={typeof playback === 'object' ? playback.progress : undefined}
      still={playback === undefined}
      pageActions={context.pageActions}
    />
  );
}
