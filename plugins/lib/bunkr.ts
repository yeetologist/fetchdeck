export const BUNKR_MAIN_HOST = "bunkr.cr";

export const BUNKR_DOMAINS_PATTERN =
  "(?:bunkr\\.(?:cr|si|ru|la|is|su|ph|ps|fi|ac|black|red|site|ws|ci|media|sk|cat|ax|se|es|pk|cx)|bunkrr\\.(?:su|ru)|bunkrrr\\.org)";

const DEAD_BUNKR_HOSTS = new Set([
  "bunkr.black",
  "bunkr.su",
  "bunkr.ru",
  "bunkr.is",
  "bunkr.la",
  "bunkr.se",
  "bunkrr.su",
]);

export function normalizeBunkrHost(host: string): string {
  const lower = host.toLowerCase().replace(/^www\./, "");
  return DEAD_BUNKR_HOSTS.has(lower) ? BUNKR_MAIN_HOST : lower;
}

/**
 * Extracts and parses a JS array literal like `window.albumFiles = [ ... ];`
 * whose object keys may be unquoted identifiers.
 */
export function parseJsObjectArray<T>(source: string, marker: string): T[] | null {
  const markerIdx = source.indexOf(marker);
  if (markerIdx === -1) {
    return null;
  }
  const start = source.indexOf("[", markerIdx + marker.length);
  if (start === -1) {
    return null;
  }

  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  let end = -1;

  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  if (end === -1) {
    return null;
  }

  const rawArray = source.slice(start, end + 1);
  const jsonText = normalizeJsLiteralToJson(rawArray);
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function normalizeJsLiteralToJson(input: string): string {
  let out = "";
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // Preserve double-quoted strings, unescaping JS-only `\'` for strict JSON.
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < len) {
        const c = input[i];
        i += 1;
        if (c === "\\" && i < len) {
          const next = input[i];
          i += 1;
          out += next === "'" ? "'" : `\\${next}`;
        } else {
          out += c;
          if (c === '"') {
            break;
          }
        }
      }
      continue;
    }

    // Convert single-quoted JS strings to double-quoted JSON strings.
    if (ch === "'") {
      out += '"';
      i += 1;
      while (i < len) {
        const c = input[i];
        i += 1;
        if (c === "\\" && i < len) {
          const next = input[i];
          i += 1;
          out += next === "'" ? "'" : `\\${next}`;
        } else if (c === '"') {
          out += '\\"';
        } else if (c === "'") {
          break;
        } else {
          out += c;
        }
      }
      out += '"';
      continue;
    }

    // Drop trailing commas before `}` or `]`.
    if (ch === ",") {
      let j = i + 1;
      while (j < len && /\s/.test(input[j])) {
        j += 1;
      }
      if (j < len && (input[j] === "}" || input[j] === "]")) {
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    // Quote unquoted object keys: identifier followed by `:`.
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(input[j])) {
        j += 1;
      }
      const ident = input.slice(i, j);
      let k = j;
      while (k < len && /\s/.test(input[k])) {
        k += 1;
      }
      if (k < len && input[k] === ":") {
        out += `"${ident}"`;
      } else {
        out += ident;
      }
      i = j;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}
