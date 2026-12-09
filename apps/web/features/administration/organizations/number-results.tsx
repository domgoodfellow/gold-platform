import Link from 'next/link';
import { ButtonLink } from '@/components/controls/button';
import { Hint } from '@/components/controls/inputs';
import { InfoPopover } from '@/components/controls/info-popover';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { EmptyState } from '@/components/surfaces/section';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { areaCodesFor, isLocalTo, provinceByCode, regionById } from '@/lib/domain/communications/canadian-numbering';
import { formatMoney, type Estimate } from '@/lib/domain/currency/exchange-rates';
import { criteriaToParams, type AcquisitionCriteria, type Alternative } from '@/lib/domain/providers/number-search';
import type { AcquisitionNumber } from '@/lib/domain/providers/telephony-management';
import type { AcquisitionResults } from '@/lib/application/administration/number-acquisition';
import { PurchaseButton } from './numbers';
import { NUMBER_TYPE_LABEL, countryName } from './number-labels';
import { RetrySearch } from './retry-search';

const observedDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Where an estimate came from, for the person who opens it. */
function rateSource(estimate: Extract<Estimate, { status: 'estimated' }>): string {
  return `Bank of Canada rate of ${observedDay(estimate.rate.observedOn)}: 1 ${estimate.rate.base} = ${estimate.rate.rate} ${estimate.rate.quote}. Twilio bills in ${estimate.original.currency}, before any taxes or fees.`;
}

function EstimateSource({ estimate }: { estimate: Extract<Estimate, { status: 'estimated' }> }) {
  return <InfoPopover label={`About the ${estimate.converted.currency} estimate`}>{rateSource(estimate)}</InfoPopover>;
}

/** What was searched, in words: the place, the type and every requirement. */
export function describeCriteria(criteria: AcquisitionCriteria, today: string): string {
  const parts: string[] = [NUMBER_TYPE_LABEL[criteria.numberType]];
  const region = regionById(criteria.region);
  if (region) {
    const codes = areaCodesFor(region.id, today).filter((entry) => criteria.city || isLocalTo(entry, region.id)).map((entry) => entry.code);
    parts.push(`${region.name} (${codes.join(', ')})`);
  } else if (criteria.province) parts.push(provinceByCode(criteria.province)?.name ?? criteria.province);
  else parts.push(countryName(criteria.country));
  if (criteria.city) parts.push(criteria.city);
  if (criteria.areaCode && !region) parts.push(`area code ${criteria.areaCode}`);
  if (criteria.postalCode) parts.push(`near ${criteria.postalCode}`);
  if (criteria.nearNumber) parts.push(`near ${criteria.nearNumber}`);
  parts.push(criteria.sms ? 'voice and SMS' : 'voice');
  if (criteria.contains) parts.push(`containing ${criteria.contains}`);
  return parts.join(' · ');
}

const href = (pathname: string, criteria: AcquisitionCriteria) => `${pathname}?${criteriaToParams(criteria).toString()}`;

function capabilities(number: AcquisitionNumber): string {
  return (['voice', 'sms', 'mms'] as const).filter((key) => number.capabilities[key]).map((key) => (key === 'voice' ? 'Voice' : key.toUpperCase())).join(', ');
}

function priceCell(estimate: Estimate | null, original: { amount: string; currency: string } | null) {
  if (!original) return '—';
  if (!estimate || estimate.status !== 'estimated') return formatMoney(original);
  return (
    <span className="flex flex-col items-end">
      <span>≈ {formatMoney(estimate.converted)}</span>
      <span className="text-xs text-muted">{formatMoney(original)}</span>
    </span>
  );
}

/** A line under the results only when the estimate is out of date or missing, which changes what the price means. */
function estimateNote(estimate: Estimate | null, operatingCurrency: string): string | null {
  if (!estimate || estimate.status === 'same_currency') return null;
  if (estimate.status === 'unavailable') {
    return estimate.reason === 'not_published'
      ? `No ${operatingCurrency} estimate: there is no published ${estimate.original.currency}/${operatingCurrency} rate. Prices are Twilio’s, in ${estimate.original.currency}.`
      : `No ${operatingCurrency} estimate: the exchange rate could not be read. Prices are Twilio’s, in ${estimate.original.currency}.`;
  }
  return estimate.stale ? `${operatingCurrency} estimates use an out-of-date rate, from ${observedDay(estimate.rate.observedOn)}.` : null;
}

function confirmPrice(estimate: Estimate | null, original: { amount: string; currency: string }): string {
  return estimate?.status === 'estimated'
    ? `${formatMoney(original)} a month (about ${formatMoney(estimate.converted)} at the Bank of Canada rate of ${estimate.rate.observedOn})`
    : `${formatMoney(original)} a month`;
}

export function NumberResults({
  results,
  criteria,
  today,
  organizationId,
  pathname,
  returnHref,
}: {
  results: AcquisitionResults;
  criteria: AcquisitionCriteria;
  today: string;
  organizationId: string;
  pathname: string;
  returnHref: string;
}) {
  const { search, estimate, operatingCurrency } = results;
  const asked = describeCriteria(criteria, today);

  if (search.status === 'invalid') return null; // Each problem is shown beside its field.
  if (search.status === 'unavailable') {
    return (
      <Alert variant="destructive">
        <AlertTitle>Twilio could not be searched</AlertTitle>
        <AlertDescription className="flex flex-col gap-2">
          <span className="break-words [overflow-wrap:anywhere]">{search.error}</span>
          <span><RetrySearch /></span>
        </AlertDescription>
      </Alert>
    );
  }
  if (search.status === 'country_not_offered') {
    return <EmptyState title={`Twilio sells no numbers in ${countryName(criteria.country)}`} />;
  }
  if (search.status === 'type_not_offered') {
    return (
      <EmptyState
        title={`Twilio offers no ${NUMBER_TYPE_LABEL[criteria.numberType].toLowerCase()} numbers in ${countryName(criteria.country)}`}
        action={
          search.offeredTypes.length ? (
            <div className="flex flex-wrap justify-center gap-2">
              {search.offeredTypes.map((type) => (
                <ButtonLink key={type} size="small" href={href(pathname, { ...criteria, numberType: type })}>
                  Search {NUMBER_TYPE_LABEL[type].toLowerCase()}
                </ButtonLink>
              ))}
            </div>
          ) : null
        }
      />
    );
  }

  const failed = search.searched.filter((row) => row.error);
  const preferred = criteria.areaCode;
  const original = search.price.status === 'stated' ? { amount: search.price.monthly, currency: search.price.currency } : null;

  if (!search.numbers.length) {
    return (
      <div className="flex flex-col gap-3">
        {failed.length ? <PartialAlert failed={failed} /> : null}
        <EmptyState title="No numbers available" description={asked} action={<Broader criteria={criteria} alternatives={search.alternatives} pathname={pathname} />} />
      </div>
    );
  }

  const shownCodes = [...new Set(search.numbers.map((number) => number.areaCode).filter(Boolean))];
  return (
    <div className="flex flex-col gap-3">
      {failed.length ? <PartialAlert failed={failed} /> : null}
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-1 text-sm">
          {search.numbers.length} {search.numbers.length === 1 ? 'number' : 'numbers'}
          {estimate?.status === 'estimated' ? <EstimateSource estimate={estimate} /> : null}
        </p>
        {search.equivalentsSearched && preferred ? (
          <Hint>
            No {preferred} numbers are available. Showing {shownCodes.join(' and ')}, which serve the same place.
          </Hint>
        ) : null}
      </div>
      <DataTable
        rows={search.numbers}
        rowKey={(row) => row.e164}
        tableFrom="medium"
        empty="No numbers available."
        columns={[
          { key: 'number', header: 'Number', emphasis: 'primary', cell: (row) => formatPhoneForDisplay(row.e164) },
          { key: 'place', header: 'Place', cell: (row) => row.locality ?? '—' },
          { key: 'region', header: 'Province', cell: (row) => (row.region ? provinceByCode(row.region)?.name ?? row.region : '—') },
          { key: 'code', header: 'Area code', cell: (row) => row.areaCode ?? '—' },
          { key: 'supports', header: 'Supports', cell: capabilities },
          { key: 'price', header: 'Monthly', numeric: true, cell: () => priceCell(estimate, original) },
        ]}
        actions={(row) =>
          row.blocker || !original ? (
            <Badge>{row.blocker ?? 'No price stated'}</Badge>
          ) : (
            <PurchaseButton
              organizationId={organizationId}
              e164={row.e164}
              display={formatPhoneForDisplay(row.e164)}
              country={criteria.country}
              numberType={criteria.numberType}
              monthly={original.amount}
              currency={original.currency}
              priceText={confirmPrice(estimate, original)}
              returnHref={returnHref}
            />
          )
        }
      />
      {search.price.status === 'stated' ? (
        estimateNote(estimate, operatingCurrency) ? <Hint>{estimateNote(estimate, operatingCurrency)}</Hint> : null
      ) : search.price.status === 'unstated' ? (
        <Hint>Twilio states no monthly price for these, so none can be bought now.</Hint>
      ) : (
        <Hint>Twilio’s price could not be read ({search.price.error}), so none can be bought now.</Hint>
      )}
      <Hint>Checked {new Date(search.checkedAt).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit' })}</Hint>
    </div>
  );
}

function PartialAlert({ failed }: { failed: { areaCode: string | null; error: string | null }[] }) {
  return (
    <Alert>
      <AlertTitle>Some searches did not answer</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        {failed.map((row) => (
          <span key={row.areaCode ?? 'all'} className="break-words [overflow-wrap:anywhere]">
            {row.areaCode ?? 'Whole search'}: {row.error}
          </span>
        ))}
        <span><RetrySearch /></span>
      </AlertDescription>
    </Alert>
  );
}

/** Wider places, each a search the operator chooses; nothing here is searched or bought silently. */
function Broader({ criteria, alternatives, pathname }: { criteria: AcquisitionCriteria; alternatives: Alternative[]; pathname: string }) {
  const province = provinceByCode(criteria.province);
  const links: { key: string; label: string; to: AcquisitionCriteria }[] = [];
  for (const alternative of alternatives.slice(0, 4)) {
    const where = alternative.places.length ? alternative.places.join(', ') : alternative.serves.join(', ');
    links.push({ key: `code-${alternative.areaCode}`, label: `${alternative.areaCode} · ${where} (${alternative.found}${alternative.found >= 30 ? '+' : ''})`, to: alternative.criteria });
  }
  if (criteria.contains) links.push({ key: 'digits', label: `Without the digits ${criteria.contains}`, to: { ...criteria, contains: null } });
  if (criteria.region && province) {
    links.push({ key: 'province', label: `Anywhere in ${province.name}`, to: { ...criteria, region: null, areaCode: null, city: null, postalCode: null, nearNumber: null } });
  } else if (criteria.province) {
    links.push({ key: 'country', label: 'Anywhere in Canada', to: { ...criteria, province: null, region: null, areaCode: null, city: null, postalCode: null, nearNumber: null } });
  }
  if (!links.length) return null;
  return (
    <ul className="flex flex-col items-center gap-1 text-sm">
      {links.map((link) => (
        <li key={link.key}>
          <Link className="underline-offset-4 hover:underline" href={href(pathname, link.to)}>
            {link.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
