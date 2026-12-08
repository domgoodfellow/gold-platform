/** A redirect into a configuration page keeps the query it was given, repeated values included. */
export function configurationRedirectHref(organizationId: string, path: string, query: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, item);
  }
  const suffix = params.toString();
  return `/organizations/${organizationId}/${path}${suffix ? `?${suffix}` : ''}`;
}
