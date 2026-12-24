import { NextResponse, type NextRequest } from 'next/server';

/**
 * The address Pricing's retired "Start with {plan}" buttons pointed at. Plans are no longer bought
 * on the public site, so an old link or bookmark goes to Pricing and nothing else: no plan is
 * remembered, chosen or checked, whatever `?plan=` says, because a GET (including a link prefetch)
 * must never record purchase intent. A stale plan cookie is cleared by the proxy.
 */
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL('/pricing', request.url), 308);
}
