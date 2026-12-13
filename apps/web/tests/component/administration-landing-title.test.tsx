// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavigationLayout } from '@/lib/navigation/layout-preference';
import { AdministrationLandingTitle } from '@/features/administration/landing-title';

/**
 * Preview branch: Administration's landing heading (repeated by its breadcrumb) is named as the
 * sidebar names it: Overview in the continuous layout, where the organization's own row is
 * Dashboard; Dashboard in the focused and visible layouts, as before.
 */
const shell = vi.hoisted(() => ({ layout: 'contextual' as NavigationLayout }));
vi.mock('@/features/shell/org-shell', () => ({ useNavigationLayout: () => shell.layout }));
afterEach(cleanup);

describe("Administration's landing name", () => {
  it.each([['continuous', 'Overview'], ['contextual', 'Dashboard'], ['unified', 'Dashboard']] as const)('in the %s layout is %s', (layout, name) => {
    shell.layout = layout;
    expect(render(<AdministrationLandingTitle />).container).toHaveTextContent(new RegExp(`^${name}$`));
  });
});
