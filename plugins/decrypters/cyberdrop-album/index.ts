import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const CYBERDROP_MAIN_HOST = "cyberdrop.cr";
const DEAD_CYBERDROP_HOSTS = new Set(["cyberdrop.me", "cyberdrop.to"]);
const ALBUM_URL_PATTERN =
  "^https?://(?:www\\.)?(cyberdrop\\.(?:me|cr|to|cc|ch))/a/([A-Za-z0-9]+)(?:[/?#].*)?$";
const ALBUM_URL_RE = new RegExp(ALBUM_URL_PATTERN, "i");

function parseAlbumUrl(url: string): { host: string; albumId: string } | null {
  const match = ALBUM_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const rawHost = match[1].toLowerCase();
  return {
    host: DEAD_CYBERDROP_HOSTS.has(rawHost) ? CYBERDROP_MAIN_HOST : rawHost,
    albumId: match[2],
  };
}

function extractAlbumTitle(
  html: string,
  h1Text: string | undefined,
  titleText: string | undefined,
): string {
  if (h1Text && h1Text.length > 0) {
    return h1Text;
  }
  const jsName = /const\s+albumData\s*=\s*\{[^}]*name\s*:\s*'([^']+)'/.exec(html);
  if (jsName) {
    return decodeHtmlEntities(jsName[1]).trim();
  }
  if (titleText) {
    const cleaned = titleText.replace(/\s*[|–-]\s*CyberDrop.*$/i, "").trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return "";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "cyberdrop-album",
    name: "Cyberdrop Album",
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
      throw new Error("invalid cyberdrop album url");
    }

    const resp = await ctx.http.fetch(`https://${parsed.host}/a/${parsed.albumId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || /<title>\s*404\b/i.test(resp.text)) {
      throw new Error("album not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`cyberdrop album returned HTTP ${resp.status}`);
    }

    const h1 = ctx.html.select(resp.text, "h1#title, h1")[0]?.text.trim();
    const title = ctx.html.select(resp.text, "title")[0]?.text.trim();
    const packageName = extractAlbumTitle(resp.text, h1, title) || parsed.albumId;

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    for (const card of ctx.html.select(resp.text, ".image-container")) {
      const anchor = ctx.html.select(card.html, 'a[href*="/f/"], a[href*="/e/"]')[0];
      const href = anchor?.attrs.href;
      if (!href) {
        continue;
      }
      const fileUrl = resolveRelativeUrl(resp.finalUrl, href);
      if (!fileUrl || seen.has(fileUrl)) {
        continue;
      }
      seen.add(fileUrl);

      const filename =
        anchor.attrs.title?.trim() ||
        ctx.html.select(card.html, ".name, p")[0]?.text.trim() ||
        undefined;
      const sizeText = ctx.html.select(card.html, ".file-size")[0]?.text.trim();
      links.push({
        url: fileUrl,
        filename,
        sizeBytes: parseHumanSize(sizeText),
      });
    }

    if (links.length === 0) {
      throw new Error("no files found in album");
    }

    return { packageName, links };
  },
});
