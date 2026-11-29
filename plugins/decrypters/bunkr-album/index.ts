import { BUNKR_DOMAINS_PATTERN, normalizeBunkrHost, parseJsObjectArray } from "../../lib/bunkr.ts";
import { parseHumanSize, resolveRelativeUrl, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const ALBUM_URL_PATTERN = `^https?://(?:www\\.)?(${BUNKR_DOMAINS_PATTERN})/a/([A-Za-z0-9]+)(?:[/?#].*)?$`;
const ALBUM_URL_RE = new RegExp(ALBUM_URL_PATTERN, "i");

interface AlbumFileEntry {
  readonly slug?: string;
  readonly original?: string;
  readonly name?: string;
  readonly size?: number | string;
}

function parseAlbumUrl(url: string): { host: string; albumId: string } | null {
  const match = ALBUM_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    host: normalizeBunkrHost(match[1]),
    albumId: match[2],
  };
}

function parseEntrySize(size: number | string | undefined): number | undefined {
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) {
    return Math.round(size);
  }
  if (typeof size === "string") {
    if (/^\d+$/.test(size.trim())) {
      return Number.parseInt(size.trim(), 10);
    }
    return parseHumanSize(size);
  }
  return undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "bunkr-album",
    name: "Bunkr Album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [ALBUM_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseAlbumUrl(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const parsed = parseAlbumUrl(url);
    if (!parsed) {
      throw new Error("invalid bunkr album url");
    }

    const resp = await ctx.http.fetch(`https://${parsed.host}/a/${parsed.albumId}?advanced=1`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || /<title>\s*404\b/i.test(resp.text)) {
      throw new Error("album not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bunkr album returned HTTP ${resp.status}`);
    }

    const titleRaw = ctx.html.select(resp.text, "title")[0]?.text.trim() ?? "";
    const title = titleRaw.replace(/\s*\|\s*Bunkr.*$/i, "").trim();
    const h1 = ctx.html.select(resp.text, "h1")[0]?.text.trim() ?? "";
    const packageName = title || h1 || parsed.albumId;

    const origin = splitOriginAndPath(resp.finalUrl)?.origin ?? `https://${parsed.host}`;
    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    const embedded = parseJsObjectArray<AlbumFileEntry>(resp.text, "window.albumFiles");
    if (embedded) {
      for (const item of embedded) {
        if (typeof item?.slug !== "string" || item.slug.length === 0) {
          continue;
        }
        const fileUrl = `${origin}/f/${item.slug}`;
        if (seen.has(fileUrl)) {
          continue;
        }
        seen.add(fileUrl);
        const filename =
          (typeof item.original === "string" && item.original.trim().length > 0
            ? item.original.trim()
            : undefined) ??
          (typeof item.name === "string" && item.name.trim().length > 0
            ? item.name.trim()
            : undefined);
        links.push({
          url: fileUrl,
          filename,
          sizeBytes: parseEntrySize(item.size),
        });
      }
    } else {
      for (const box of ctx.html.select(resp.text, ".grid-images_box")) {
        const href = ctx.html.select(box.html, 'a[href*="/f/"], a[href*="/v/"], a[href*="/i/"]')[0]
          ?.attrs.href;
        if (!href || href.includes("file.slug")) {
          continue;
        }
        const fileUrl = resolveRelativeUrl(resp.finalUrl, href);
        if (!fileUrl || seen.has(fileUrl)) {
          continue;
        }
        seen.add(fileUrl);
        const filename = ctx.html.select(box.html, ".theName")[0]?.text.trim() || undefined;
        const sizeText = ctx.html.select(box.html, ".theSize")[0]?.text.trim();
        links.push({
          url: fileUrl,
          filename,
          sizeBytes: parseHumanSize(sizeText),
        });
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in album");
    }

    return { packageName, links };
  },
});
