import type { CSSProperties, ReactNode } from 'react';
import { cx } from '@/components/class-names';
import type { ConnectedComponent, ConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import { contentCell } from './document-stage';
import { ConnectedLines } from './connected-lines';

/**
 * Connected sections, drawn. Three things kept apart:
 * - layout: each section (band) is an ordinary full-width page section, as tall as its content, its
 *   components in a twelve-column grid inside the readable content width (`canvas.contentWidth`);
 *   narrow screens stack them. Nothing here is positioned by the network;
 * - geometry: `ConnectedLines` measures where the components ended up and draws the network over
 *   them, so a line meets a component's side or its divider wherever the layout put it;
 * - animation: one progress (`--kg-progress`, from `CompositionMotion`, a scrubber or still) decides
 *   how far the gold has travelled; the lines' own timing comes from the network.
 *
 * The components are the registered content components (`document-stage.tsx`), whole: a panel's
 * divider is its real title rule, and the lines are drawn along it rather than the panel being cut up.
 */
export function ConnectedStage({ id, document, progress, still = false, className, pageActions }: {
  id: string;
  document: ConnectedDocument;
  progress?: number;
  still?: boolean;
  className?: string;
  pageActions?: ReactNode;
}) {
  const manual = progress !== undefined;
  const { scroll } = document.motion;
  const style = {
    '--stage-max': `${document.canvas.maxWidth}px`,
    '--content-max': `${document.canvas.contentWidth}px`,
    '--seam-width': `${document.gold.width}px`,
    '--gold-shadow': document.gold.light.shadow,
    '--gold-metal': document.gold.light.metal,
    '--gold-reflection': document.gold.light.reflection,
    '--gold-groove': document.gold.light.groove,
    '--gold-dark-shadow': document.gold.dark.shadow,
    '--gold-dark-metal': document.gold.dark.metal,
    '--gold-dark-reflection': document.gold.dark.reflection,
    '--gold-dark-groove': document.gold.dark.groove,
    ...(manual ? { '--kg-progress': String(Math.min(1, Math.max(0, progress))) } : {}),
  } as CSSProperties;
  return (
    <div
      className={cx('cs-stage', className)}
      style={style}
      data-cs-stage=""
      data-motion-stage="travel"
      data-motion-manual={manual ? '' : undefined}
      data-motion-still={still ? '' : undefined}
      data-scroll-anchor={scroll.anchor}
      data-scroll-start={scroll.start}
      data-scroll-end={scroll.end}
      data-scroll-smoothing={scroll.smoothing}
      data-gold-painted=""
    >
      {document.bands.map((band) => (
        <div key={band.id} className="cs-band" data-cs-band={band.id} data-tone={band.tone}>
          <div className="cs-band-content">
            {band.components.map((component) => <Component key={component.id} component={component} pageActions={pageActions} />)}
          </div>
        </div>
      ))}
      <ConnectedLines id={id} document={document} />
    </div>
  );
}

function Component({ component, pageActions }: { component: ConnectedComponent; pageActions: ReactNode }) {
  const cell = contentCell(component.id, component.content, pageActions);
  const style = {
    '--span-medium': component.span.medium,
    '--span-wide': component.span.wide,
    ...(component.start?.medium ? { '--start-medium': component.start.medium } : {}),
    ...(component.start?.wide ? { '--start-wide': component.start.wide } : {}),
  } as CSSProperties;
  const Content = cell.href ? 'a' : 'div';
  return (
    <div className="cs-component" data-cs-component={component.id} data-surface={component.surface} style={style}>
      <Content className={cx('cs-content', cell.className)} href={cell.href}>{cell.content}</Content>
    </div>
  );
}
