import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// Domain list from Java plugin: primemusic.{ru,cc,me}, prime-music.net, freshmusic.club,
// newhit.me, new-hits.ru. German IPs are GEO-blocked (HTTP 451 → offline).
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:primemusic\\.(?:ru|cc|me)|prime-music\\.net|freshmusic\\.club|newhit\\.me|(?:[a-z0-9]+\\.)?new-hits\\.ru)/Media-page-(\\d+)\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = />\\s*(?:Композиция не найдена|Композиция удалена)\\s*</;
const NAME_RE = /<h2[^>]*>Слушать\s*([^<"]*?)\s*(?:\.mp3|онлайн)<\/h2>/i;
const NAME_FALLBACK_RE =
  /<div\s+class="caption">[\s]*<h\d+[^>]*>([^<"]*?)\s*(?:скачать песню)?<\/h\d+>/i;
const SIZE_RE = /<b>Размер:?<\/b>:?([^<]*?)<\/span>/i;

function filenameFromId(pageId: string): string {
  return `primemusic-${pageId}.mp3`;
}

function parseMeta(html: string): { filename?: string; sizeBytes?: number } {
  const rawName = (NAME_RE.exec(html)?.[1] ?? NAME_FALLBACK_RE.exec(html)?.[1])?.trim();
  const filename = rawName ? `${decodeHtmlEntities(rawName).replace(/\s+/g, " ")}.mp3` : undefined;
  const sizeRaw = SIZE_RE.exec(html)?.[1]?.trim();
  return { filename, sizeBytes: sizeRaw ? parseHumanSize(sizeRaw.replace(",", ".")) : undefined };
}

function ensureWww(url: string): string {
  if (!/^https?:\/\/www\./i.test(url)) {
    return url.replace(/^(https?:\/\/(?:www\.)?)/i, "$1www.");
  }
  return url;
}

function extractDownloadLink(html: string): string | undefined {
  return (
    html.match(/<a\s+class="download"[^>]*href=(https?:\/\/[^<"]+\.mp3)/i)?.[1] ??
    html.match(/class="download_link"\s+href="(https?:\/\/[^"]+)"/i)?.[1] ??
    html.match(
      /"(https?:\/\/[a-z0-9]+\.(?:primemusic\.ru|prime-music\.net|primemusic\.cc|primemusic\.me|freshmusic\.club|newhit\.me)\/dl\d+\/[^<"]+)"/i,
    )?.[1]
  );
}

export default defineHosterPlugin({
  manifest: {
    id: "primemusic",
    name: "PrimeMusic",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const pageUrl = ensureWww(url);
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 451) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`primemusic returned HTTP ${resp.status}`);
    }
    if (OFFLINE_RE.test(resp.text) || resp.finalUrl?.includes("/index.php")) {
      return { state: "offline" };
    }
    const meta = parseMeta(resp.text);
    return {
      state: meta.filename ? "online" : "offline",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const pageUrl = ensureWww(url);
    const match = URL_RE.exec(pageUrl);
    const pageId = match?.[1] ?? "0";

    // First get info from the Media-page
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      resp.status === 451 ||
      OFFLINE_RE.test(resp.text) ||
      resp.finalUrl?.includes("/index.php")
    ) {
      throw new Error("track not found on primemusic");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`primemusic returned HTTP ${resp.status}`);
    }
    const meta = parseMeta(resp.text);

    // Download page: Media-download-<n>.html
    const dlUrl = pageUrl.replace(/Media-page-/i, "Media-download-");
    const dlResp = await ctx.http.fetch(dlUrl);
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status === 500) {
      throw new Error("primemusic download page is broken (HTTP 500)");
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`primemusic download returned HTTP ${dlResp.status}`);
    }

    // Check for redirect first, then fall back to regex patterns
    let directLink = extractDownloadLink(dlResp.text);
    if (!directLink) {
      throw new Error("primemusic download link not found");
    }
    directLink = decodeHtmlEntities(directLink);

    return {
      url: directLink,
      filename: meta.filename ?? filenameFromId(pageId),
      headers: { Referer: dlUrl },
    };
  },
});
