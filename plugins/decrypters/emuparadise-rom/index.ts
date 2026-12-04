import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?emuparadise\\.me/([^/?#]+)/([^/?#]+)/(\\d{4,})/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function parseEmuSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = decodeHtmlEntities(raw).trim();
  const normalized = /[KMG]$/i.test(trimmed) ? `${trimmed}B` : trimmed;
  return parseHumanSize(normalized);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "emuparadise-rom",
    name: "EmuParadise ROM",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (/-download(?:-\d+)?(?:[?#]|$)/i.test(url)) {
      return false;
    }
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid emuparadise rom url");
    }
    const slug = match[2].replace(/_/g, " ").trim();
    const romId = match[3];
    const pageUrl = url.replace(/^http:\/\//i, "https://");

    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      />\s*Unforunately this file has been removed/i.test(resp.text)
    ) {
      throw new Error("rom not found on emuparadise");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`emuparadise returned HTTP ${resp.status}`);
    }

    const finalUrl = resp.finalUrl || pageUrl;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (const anchor of ctx.html.select(resp.text, 'a[href*="-download"]')) {
      const href = anchor.attrs.href?.trim();
      if (!href || !/\/\d+-download(?:-\d+)?(?:[?#]|$)/i.test(href)) {
        continue;
      }
      const resolved = resolveRelativeUrl(finalUrl, decodeHtmlEntities(href));
      if (!resolved || seen.has(resolved)) {
        continue;
      }
      seen.add(resolved);

      const titleAttr = anchor.attrs.title?.trim();
      const nameFromTitle = titleAttr
        ? /^Download\s+(.*?)(?:\s+ISO\s+for\b|$)/i.exec(titleAttr)?.[1]?.trim()
        : undefined;
      const sizeMatch = /\((\d+(?:\.\d+)?[KMG]B?)\)/i.exec(anchor.text);
      links.push({
        url: resolved,
        filename: nameFromTitle || undefined,
        sizeBytes: parseEmuSize(sizeMatch?.[1]),
      });
    }

    if (links.length === 0) {
      return {
        packageName: slug || romId,
        links: [`https://www.emuparadise.me/roms/roms.php?gid=${romId}`],
      };
    }

    const jsonName = /"name"\s*:\s*"([^"]+)"/.exec(resp.text)?.[1];
    return {
      packageName: jsonName ? decodeHtmlEntities(jsonName).trim() : slug || romId,
      links,
    };
  },
});
