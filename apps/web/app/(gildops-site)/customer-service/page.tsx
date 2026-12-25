import { ServedPage, servedMetadata } from '@/features/marketing-site/served-page';

/** Reads GildOps' published website, so never prerendered at build time (see the homepage route). */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => servedMetadata('customer-service');

export default function CustomerServicePage() {
  return <ServedPage slug="customer-service" />;
}
