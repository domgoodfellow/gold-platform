import { notFound } from 'next/navigation';
import { SidebarFixture } from '@/features/dev/sidebar-fixture';
import { resolveNavigationLayout } from '@/lib/navigation/layout-preference';
import { readShellLayout } from '@/lib/route/shell-layout';

/**
 * Development-only: the real organization sidebar over a sample business, for pointer and layout
 * checks with no sign-in or database. `?layout=` (this browser's layout: contextual, unified,
 * continuous; none follows the default), `?default=` (the account's stored default: contextual,
 * unified; none is the application default), `?density=` (comfortable, compact), `?scheme=` (light,
 * dark) and `?settings=1` (the Sidebar navigation section in the page) choose what it draws.
 */
export default async function SidebarFixturePage({ searchParams }: PageProps<'/dev/sidebar'>) {
  if (process.env.NODE_ENV !== 'development') notFound();
  const { layout, density, scheme, settings, default: accountDefault } = await searchParams;
  return (
    <SidebarFixture
      navigation={resolveNavigationLayout(layout, accountDefault)}
      settings={settings === '1'}
      appearance={{
        appearance: scheme === 'dark' ? 'dark' : 'light',
        ...(density === 'compact' || density === 'comfortable' ? { density } : {}),
      }}
      shell={await readShellLayout()}
    />
  );
}
