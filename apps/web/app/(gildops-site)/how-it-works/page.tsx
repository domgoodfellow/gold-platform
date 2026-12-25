import { ServedPage, servedMetadata } from '@/features/marketing-site/served-page';

/** Reads GildOps' published website, so never prerendered at build time (see the homepage route). */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => servedMetadata('how-it-works');

export default function HowItWorksPage() {
  return <ServedPage slug="how-it-works" />;
}
