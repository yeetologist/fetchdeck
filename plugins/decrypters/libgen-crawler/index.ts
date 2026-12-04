import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const DOMAINS = [
  "libgen.li",
  "libgen.ee",
  "libgen.gs",
  "libgen.lc",
  "libgen.rocks",
  "libgen.org",
  "libgen.vg",
  "libgen.io",
  "gen.lib.rus.ec",
  "booksdl.org",
  "libgen.pm",
  "libgen.rs",
  "libgen.is",
  "libgen.st",
  "libgen.fun",
  "libgen.la",
  "libgen.bz",
  "libgen.gl",
  "llhlf.com",
] as const;

const DEAD_DOMAINS = new Set([
  "libgen.lc",
  "libgen.org",
  "gen.lib.rus.ec",
  "libgen.io",
  "booksdl.org",
  "libgen.fun",
  "libgen.gs",
  "libgen.is",
  "libgen.pm",
  "libgen.rocks",
  "libgen.st",
  "libgen.bz",
  "libgen.ee",
  "libgen.rs",
  "library.lol",
]);

const PRIMARY_DOMAIN = "libgen.li";
const HOSTS = DOMAINS.map((d) => d.replace(/\./g, "\\.")).join("|");
const URL_PATTERN = `^https?://(?:\\w+\\.)?(?:${HOSTS})/(edition|series)\\.php\\?id=(\\d+)(?:[&#].*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface EditionEntry {
  readonly title?: string;
  readonly files?: Readonly<
    Record<string, { readonly md5?: string; readonly f_id?: string | number }>
  >;
}

interface SeriesEntry {
  readonly title?: string;
  readonly editions?: Readonly<Record<string, { readonly e_id?: string | number }>>;
}

function resolveHost(url: string): string {
  const hostMatch = /^https?:\/\/([^/?#]+)/i.exec(url);
  if (!hostMatch) {
    return PRIMARY_DOMAIN;
  }
  const lower = hostMatch[1].toLowerCase().replace(/^www\./, "");
  return DEAD_DOMAINS.has(lower) ? PRIMARY_DOMAIN : lower;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "libgen-crawler",
    name: "Library Genesis Editions",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid libgen edition/series url");
    }
    const kind = match[1].toLowerCase();
    const id = match[2];
    const domain = resolveHost(url);
    const objParam = kind === "edition" ? "e" : "s";
    const apiUrl = `https://${domain}/json.php?object=${objParam}&addkeys=*&ids=${encodeURIComponent(id)}`;
    const resp = await ctx.http.fetch(apiUrl, {
      headers: { Accept: "application/json, text/plain, */*" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("libgen entry not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`libgen API returned HTTP ${resp.status}`);
    }
    const root = parseJsonObject<Record<string, unknown>>(resp.text, "libgen API");
    if ("error" in root) {
      throw new Error("libgen entry not found");
    }

    const links: DecryptedLink[] = [];
    if (kind === "edition") {
      const edition = root[id] as EditionEntry | undefined;
      const files = edition?.files;
      if (!files) {
        throw new Error("libgen edition has no files");
      }
      for (const file of Object.values(files)) {
        const md5 = file.md5?.trim().toLowerCase();
        if (md5) {
          links.push(`https://${domain}/ads.php?md5=${md5}`);
        }
      }
      if (links.length === 0) {
        throw new Error("libgen edition has no files");
      }
      return {
        packageName: edition.title?.trim() || `edition-${id}`,
        links,
      };
    }

    const series = root[id] as SeriesEntry | undefined;
    const editions = series?.editions;
    if (!editions) {
      throw new Error("libgen series has no editions");
    }
    for (const [key, entry] of Object.entries(editions)) {
      const edId = entry.e_id !== undefined ? String(entry.e_id) : key;
      if (/^\d+$/.test(edId)) {
        links.push(`https://${domain}/edition.php?id=${edId}`);
      }
    }
    if (links.length === 0) {
      throw new Error("libgen series has no editions");
    }
    return {
      packageName: series.title?.trim() || `series-${id}`,
      links,
    };
  },
});
