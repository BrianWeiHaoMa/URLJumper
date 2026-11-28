// The mapping(s) a page or link already has (G10, G11; How G10): every mapping line, in document order,
// whose URL equals the address, treating a bare `scheme://authority` with and without a trailing `/` as the
// same address while keeping paths, queries, fragments, and casing exact and never throwing on valid F4 URLs.
import { hasScheme, type Mapping } from './grammar';

/** Matches the authority part right after `scheme:` when nothing (`/`, `?`, `#`) follows it. */
const BARE_AUTHORITY_REST = /^\/\/[^/?#]+$/;

/** Normalizes only a bare `scheme://authority` by appending `/`, leaving every other URL untouched. */
function canonicalPageUrl(address: string): string {
  if (!hasScheme(address)) return address;
  const colon = address.indexOf(':');
  return BARE_AUTHORITY_REST.test(address.slice(colon + 1)) ? `${address}/` : address;
}

export interface PageMatch {
  /** The first matching mapping in document order. */
  mapping: Mapping;
  /** How many additional mappings also match this address (0 when unique). */
  more: number;
}

/** Every mapping in document order whose URL matches `address` under G10's bare-origin rule. */
export function mappingsOfPage(mappings: readonly Mapping[], address: string): Mapping[] {
  if (address === '') return [];
  const target = canonicalPageUrl(address);
  return mappings.filter((mapping) => canonicalPageUrl(mapping.url) === target);
}

/** The first matching mapping in document order and how many more match `address`, or undefined if none match. */
export function pageMatch(mappings: readonly Mapping[], address: string): PageMatch | undefined {
  const matches = mappingsOfPage(mappings, address);
  return matches.length === 0 ? undefined : { mapping: matches[0]!, more: matches.length - 1 };
}

/** The first matching mapping in document order for `address`, or undefined if none match. */
export function mappingOfPage(mappings: readonly Mapping[], address: string): Mapping | undefined {
  return pageMatch(mappings, address)?.mapping;
}
