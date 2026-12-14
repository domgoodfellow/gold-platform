// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LibrarySectionState } from '@/features/library/library-section-page';

afterEach(cleanup);

/** Restricted is about the viewer, not the data: it never draws as the section's empty state. */
describe('Library section state', () => {
  const frame = (restricted?: string) => render(
    <LibrarySectionState description="What agents answer from." empty="No knowledge sources yet." restricted={restricted} />,
  );

  it('draws the empty state when nothing is kept from this person', () => {
    const { container } = frame();
    expect(screen.getByText('No knowledge sources yet.')).toBeInTheDocument();
    expect(container.querySelector('[data-state="restricted"]')).toBeNull();
  });

  it('says the role keeps the section closed instead of calling it empty', () => {
    const { container } = frame('Your role cannot see knowledge sources.');
    expect(container.querySelector('[data-state="restricted"]')).toHaveTextContent('Your role cannot see knowledge sources.');
    expect(screen.queryByText('No knowledge sources yet.')).toBeNull();
    expect(screen.queryByText('What agents answer from.')).toBeNull();
  });
});
