// Stream-URL decoding for xHamster player JSON: hex blobs (algo byte, LE seed, xor'd bytes), base64 xor_/rot13_.

type Gen = () => number;

function makeGenerator(algo: number, seed: number): Gen {
  let i = seed | 0;
  switch (algo) {
    case 1:
      return () => {
        i = (Math.imul(i, 1664525) + 1013904223) | 0;
        return i & 0xff;
      };
    case 2:
      return () => {
        i ^= i << 13;
        i ^= i >>> 17;
        i ^= i << 5;
        return i & 0xff;
      };
    case 3:
      return () => {
        i = (i + 0x9e3779b9) | 0;
        let e = i;
        e ^= e >>> 16;
        e = Math.imul(e, 0x85ebca77);
        e ^= e >>> 13;
        e = Math.imul(e, 0xc2b2ae3d);
        e ^= e >>> 16;
        return e & 0xff;
      };
    case 4:
      return () => {
        i = (i + 0x6d2b79f5) | 0;
        let e = (i << 7) | (i >>> 25);
        e = (e + 0x9e3779b9) | 0;
        e ^= e >>> 11;
        e = Math.imul(e, 0x27d4eb2d);
        return e & 0xff;
      };
    case 5:
      return () => {
        let e = i;
        e ^= e << 7;
        e ^= e >>> 9;
        e ^= e << 8;
        i = (e + 0xa5a5a5a5) | 0;
        return i & 0xff;
      };
    case 6:
      return () => {
        i = (Math.imul(i, 747796405) + 2891336453) | 0;
        return ((i ^ (i >>> 18)) >>> ((i >>> 27) & 31)) & 0xff;
      };
    case 7:
      return () => {
        i = (i + 0x9e3779b9) | 0;
        let e = i ^ (i << 5);
        e = Math.imul(e, 2146121005);
        e ^= e >>> 15;
        e = Math.imul(e, 2221713035 | 0);
        return e & 0xff;
      };
    default:
      throw new Error(`xhamster: unknown url cipher ${algo}`);
  }
}

/** Decodes a hex blob: byte 0 = algorithm, bytes 1..4 = little-endian seed, rest xor'd UTF-8. */
export function decodeHexUrl(hex: string): string {
  const data = (hex.match(/../g) ?? []).map((b) => Number.parseInt(b, 16));
  const seed =
    (data[1] ?? 0) | ((data[2] ?? 0) << 8) | ((data[3] ?? 0) << 16) | ((data[4] ?? 0) << 24);
  const next = makeGenerator(data[0] ?? 0, seed);
  const pct = data.slice(5).map((b) => `%${((b ^ next()) & 0xff).toString(16).padStart(2, "0")}`);
  return decodeURIComponent(pct.join(""));
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function atobLatin1(s: string): string {
  let bits = 0;
  let acc = 0;
  let out = "";
  for (const c of s.replace(/[^A-Za-z0-9+/]/g, "")) {
    acc = (acc << 6) | B64.indexOf(c);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
    }
  }
  return out;
}

/**
 * Turns a player source `url` field into a real URL. `xorKey` comes from the page's xplayer.js
 * (`substring(4), x = "xh..."`); the site's long-standing default is used when absent.
 */
export function decryptStreamUrl(raw: string, pageUrl: string, xorKey = "xh7999"): string {
  if (raw.startsWith("/")) {
    return pageUrl.replace(/^(https?:\/\/[^/]+).*$/i, "$1") + raw;
  }
  if (/^https?:/i.test(raw)) {
    // Some CDNs embed the hex blob as the first path segment.
    const blob = /\.[a-z]+\/([a-f0-9]+)(?:,(?:end=)?\d+[/,]|\/)/.exec(raw)?.[1];
    if (!blob) return raw;
    try {
      return raw.replace(blob, decodeHexUrl(blob));
    } catch {
      return raw;
    }
  }
  let url = "";
  if (/^(?:[a-f0-9]{2})+$/i.test(raw)) {
    url = decodeHexUrl(raw);
  } else {
    url = atobLatin1(raw);
    if (url.startsWith("xor_")) {
      const s = url.slice(4);
      url = [...s]
        .map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ xorKey.charCodeAt(i % xorKey.length)))
        .join("");
    }
    if (url.startsWith("rot13_")) {
      url = url.slice(6).replace(/[a-z]/gi, (c) => {
        const base = c <= "Z" ? 65 : 97;
        return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
      });
    }
    url = url.replace(/^encrypted_/, "");
  }
  if (!/^https?:/i.test(url)) throw new Error("xhamster: undecodable stream url");
  return url;
}

export const XH_DOMAINS = [
  "xhamster.com",
  "xhamster.xxx",
  "xhamster.desi",
  "xhamster.one",
  "xhamster1.desi",
  "xhamster2.desi",
  "xhamster3.desi",
  "xhamster46.desi",
  "openxh.com",
  "openxh1.com",
  "openxh2.com",
  "megaxh.com",
  "xhvid.com",
  "xhbranch5.com",
  "xhamster.tv",
  "airportxh.life",
  "xhsay.life",
  "xhaccess.com",
  "xhopen.com",
  "zbnu.live",
  "faphouse.com",
  "faphouse2.com",
  "ter.onl",
] as const;

/** Host alternation; `xhamster.com` stands for every numbered xhamsterN mirror. */
export const XH_HOSTS = `(?:xhamster\\d*\\.(?:com|xxx|desi|one)|${XH_DOMAINS.filter(
  (d) => !d.startsWith("xhamster"),
)
  .concat(["xhamster.tv"])
  .map((d) => d.replace(/\./g, "\\."))
  .join("|")})`;

export const XH_HEADERS = {
  "Accept-Language": "en-gb;q=0.7,en;q=0.3",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Cookie: "lang=en; playerVer=old; video_titles_translation=0; locale=en; translate-video-titles=0",
} as const;

const DEAD_DOMAINS = ["gold.xhamsterpremium.com", "xhamsterpremium.com", "airportxh.life"];

/** Drops language subdomains (they auto-translate titles) and maps dead domains to xhamster.com. */
export function correctXhUrl(url: string): string {
  let out = url.replace(/^http:/i, "https:").replace(/:\/\/(?:www\.)?(?:[a-z]{2,3}\.)?/i, "://");
  const host = /:\/\/([^/]+)/.exec(out)?.[1]?.toLowerCase() ?? "";
  if (DEAD_DOMAINS.includes(host)) out = out.replace(host, "xhamster.com");
  return out;
}

/** `window.initials` JSON of an xHamster page, or null. */
export function xhInitials(html: string): Record<string, unknown> | null {
  const raw = />\s*window\.initials\s*=\s*(\{.*?\})\s*;\s*<\//s.exec(html)?.[1];
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}
