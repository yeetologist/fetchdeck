const ENTITY_MAP: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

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
