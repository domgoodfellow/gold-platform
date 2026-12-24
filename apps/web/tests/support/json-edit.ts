/** One step into a JSON value: an object key or an array index. */
export type JsonPath = readonly (string | number)[];

/**
 * A deep copy of `value` with the given paths set, for tests that break a document on purpose:
 * they write what its type forbids, so they go through plain JSON rather than the type.
 */
export function withJson<T>(value: T, ...edits: readonly (readonly [JsonPath, unknown])[]): unknown {
  const copy = structuredClone(value) as unknown;
  for (const [path, next] of edits) {
    let target = copy as Record<string | number, unknown>;
    for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
    target[path.at(-1)!] = next;
  }
  return copy;
}
