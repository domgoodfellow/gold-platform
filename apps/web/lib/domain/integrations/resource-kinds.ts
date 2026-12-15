/** The kind key every uploaded file's key starts with. */
export const UPLOAD_KIND_PREFIX = 'file_upload.';

/**
 * What a person reads as a resource's type, as a key rather than a label: its resource type, or for
 * an uploaded file `file_upload.` and its name's extension. The same rule as the view's `kind_key`
 * (migration 20261215140000), which a type sort filters on; a database test holds the two together.
 * Pure, so presentation code can use it without the rest of the resources module.
 */
export function kindKey(resourceType: string, displayName = ''): string {
  if (resourceType !== 'file_upload') return resourceType;
  const extension = /\.([A-Za-z0-9]{2,5})$/.exec(displayName.trim())?.[1]?.toLowerCase() ?? '';
  return `${UPLOAD_KIND_PREFIX}${extension}`;
}
