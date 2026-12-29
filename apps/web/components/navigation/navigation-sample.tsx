'use client';

import Link from 'next/link';
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';

/**
 * A drawing of the real navigation — a layout choice's sample, Studio's navigation preview — rendered
 * by the shell's own sidebar so it can never drift from it. Its links are pictures: inside this
 * scope the router never prefetches them, so a sample (outside a business it points at a stand-in
 * business) requests nothing. Focus and assistive technology are the container's job (`inert`).
 */
const NavigationSample = createContext(false);

export function NavigationSampleScope({ children }: { children: ReactNode }) {
  return <NavigationSample.Provider value>{children}</NavigationSample.Provider>;
}

/** True inside a drawing of the navigation, which never follows the real sidebar's own state. */
export function useNavigationSample(): boolean {
  return useContext(NavigationSample);
}

/** The shell navigation's link: an ordinary `Link`, except inside a sample, where it never prefetches. */
export function NavigationLink(props: ComponentProps<typeof Link>) {
  const sample = useContext(NavigationSample);
  return <Link {...props} prefetch={sample ? false : props.prefetch} />;
}
