import type { HostContext } from "../sdk/index.ts";

const ENTITY_MAP: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** UTF-8 bytes of `input` (the plugin sandbox has no `TextEncoder`). */
export function utf8Bytes(input: string): Uint8Array {
  const out: number[] = [];
  for (const ch of input) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    const lower = code.toLowerCase();
    if (lower in ENTITY_MAP) {
      return ENTITY_MAP[lower];
    }
    if (lower.startsWith("#x")) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith("#")) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return match;
  });
}

export function parseJsonObject<T>(text: string, label: string): T {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Handled below as invalid JSON.
  }
  throw new Error(`${label} returned invalid JSON`);
}

const SIZE_UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  kib: 1024,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  tb: 1024 ** 4,
  tib: 1024 ** 4,
};

export function parseHumanSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const match = /([0-9]+(?:[.,][0-9]+)?)\s*(t|g|m|k)?i?b\b/i.exec(raw.trim());
  if (!match) {
    return undefined;
  }
  const value = Number.parseFloat(match[1].replace(",", "."));
  const unit = match[0].replace(/[0-9.,\s]/g, "").toLowerCase();
  const mult = SIZE_UNITS[unit];
  if (!Number.isFinite(value) || value < 0 || !mult) {
    return undefined;
  }
  return Math.round(value * mult);
}

export interface UrlParts {
  readonly origin: string;
  readonly path: string;
}

export function splitOriginAndPath(rawUrl: string): UrlParts | null {
  const match = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?/i.exec(rawUrl);
  if (!match) {
    return null;
  }
  return {
    origin: match[1],
    path: match[2] || "/",
  };
}

export function resolveRelativeUrl(baseUrl: string, href: string): string | null {
  if (/^https?:\/\//i.test(href)) {
    return href;
  }
  const parts = splitOriginAndPath(baseUrl);
  if (!parts) {
    return null;
  }
  if (href.startsWith("//")) {
    const scheme = parts.origin.startsWith("http://") ? "http:" : "https:";
    return `${scheme}${href}`;
  }
  if (href.startsWith("/")) {
    return `${parts.origin}${href}`;
  }
  const baseDir = parts.path.slice(0, parts.path.lastIndexOf("/") + 1);
  return `${parts.origin}${baseDir}${href}`;
}

export function encodePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export interface SiteEntry {
  readonly host: string;
  readonly aliases?: readonly string[];
}

export function escapeRegexHost(host: string): string {
  return host.replace(/\./g, "\\.");
}

export function buildSiteMap<T extends SiteEntry>(sites: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const site of sites) {
    map.set(site.host.toLowerCase(), site);
    if (site.aliases) {
      for (const alias of site.aliases) {
        const lower = alias.toLowerCase();
        if (!map.has(lower)) {
          map.set(lower, site);
        }
      }
    }
  }
  return map;
}

export function hostAlternation(sites: readonly SiteEntry[]): string {
  const seen = new Set<string>();
  const hosts: string[] = [];
  for (const site of sites) {
    const primary = site.host.toLowerCase();
    if (!seen.has(primary)) {
      seen.add(primary);
      hosts.push(escapeRegexHost(site.host));
    }
    if (site.aliases) {
      for (const alias of site.aliases) {
        const lower = alias.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          hosts.push(escapeRegexHost(alias));
        }
      }
    }
  }
  return hosts.join("|");
}

export function collectFormFields(ctx: HostContext, formHtml: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const input of ctx.html.select(formHtml, "input[name]")) {
    const name = input.attrs.name?.trim();
    if (!name) {
      continue;
    }
    fields.set(name, input.attrs.value ?? "");
  }
  return fields;
}

export function encodeFormBody(fields: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  for (const [key, value] of fields) {
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return parts.join("&");
}

export function headerValue(
  headers: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

/** `name=value` pairs of every `Set-Cookie` header, usable as a explicit `Cookie` request header. */
export function cookieHeader(headers: Readonly<Record<string, string>>): string | undefined {
  const raw = headerValue(headers, "set-cookie");
  if (!raw) {
    return undefined;
  }
  const pairs: string[] = [];
  // A comma only starts a new cookie when it is followed by a `name=value` pair (not an expiry date).
  for (const part of raw.split(/,\s*(?=[^;=]+=)/)) {
    const pair = part.split(";")[0].trim();
    if (pair.includes("=")) {
      pairs.push(pair);
    }
  }
  return pairs.length > 0 ? pairs.join("; ") : undefined;
}

/** `yyyy-MM-dd HH:mm:ss` (site-local but UTC-assumed) as epoch milliseconds. */
export function parseUtcDateTime(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!match) {
    return undefined;
  }
  return Date.UTC(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10) - 1,
    Number.parseInt(match[3], 10),
    Number.parseInt(match[4], 10),
    Number.parseInt(match[5], 10),
    Number.parseInt(match[6], 10),
  );
}

/** Every distinct http(s) link in plain text, trailing punctuation trimmed. */
export function extractLinks(text: string): string[] {
  return [
    ...new Set((text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []).map((l) => l.replace(/[),.;]+$/, ""))),
  ];
}

/** Runs `fn` over `items` with at most `concurrency` in-flight promises, preserving input order. */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await fn(items[idx]);
    }
  }

  const workers: Promise<void>[] = [];
  for (let i = 0; i < limit; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
