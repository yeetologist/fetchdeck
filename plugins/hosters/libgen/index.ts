import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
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
const URL_PATTERN = `^https?://(?:\\w+\\.)?(?:${HOSTS})/(?:ads\\.php\\?(?:[^#]*&)?md5=([a-f0-9]{32})|ads([a-f0-9]{32})|(?:book|item)/index\\.php\\?(?:[^#]*&)?md5=([a-f0-9]{32})|file\\.php\\?id=(\\d+))(?:[&#].*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface LibgenBook {
  readonly md5?: string;
  readonly extension?: string;
  readonly filesize?: string | number;
  readonly locator?: string;
  readonly title?: string;
}

function resolveHost(url: string): string {
  const hostMatch = /^https?:\/\/([^/?#]+)/i.exec(url);
  if (!hostMatch) {
    return PRIMARY_DOMAIN;
  }
  const lower = hostMatch[1].toLowerCase().replace(/^www\./, "");
  return DEAD_DOMAINS.has(lower) ? PRIMARY_DOMAIN : lower;
}

function parseBookIdOrMd5(url: string): { md5?: string; fileId?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const md5 = match[1] ?? match[2] ?? match[3];
  const fileId = match[4];
  return md5 || fileId ? { md5: md5?.toLowerCase(), fileId } : null;
}

function filenameFromApiBook(
  book: LibgenBook,
  fallbackMd5: string,
): { filename: string; sizeBytes?: number } {
  const ext = book.extension?.trim().replace(/^\./, "") || "pdf";
  const locator = book.locator?.trim() ?? "";
  const slashParts = locator.split(/[\\/]/).filter(Boolean);
  const rawName = slashParts[slashParts.length - 1] || book.title?.trim() || fallbackMd5;
  const cleaned = decodeHtmlEntities(rawName).trim() || fallbackMd5;
  const filename = new RegExp(`\\.${ext}$`, "i").test(cleaned) ? cleaned : `${cleaned}.${ext}`;
  const sizeNum =
    typeof book.filesize === "number"
      ? book.filesize
      : typeof book.filesize === "string" && /^\d+$/.test(book.filesize.trim())
        ? Number.parseInt(book.filesize.trim(), 10)
        : undefined;
  return {
    filename,
    sizeBytes:
      sizeNum !== undefined && Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : undefined,
  };
}

async function fetchApiBook(
  ctx: HostContext,
  domain: string,
  ref: { md5?: string; fileId?: string },
): Promise<{ found: false } | { found: true; md5: string; filename: string; sizeBytes?: number }> {
  const query = ref.fileId
    ? `object=f&fields=Title,Author,MD5,id,extension,year,filesize,locator&addkeys=*&ids=${encodeURIComponent(ref.fileId)}`
    : `object=f&fields=Title,Author,MD5,id,extension,year,filesize,locator&addkeys=*&md5=${encodeURIComponent(ref.md5 ?? "")}`;
  const resp = await ctx.http.fetch(`https://${domain}/json.php?${query}`, {
    headers: { Accept: "application/json, text/plain, */*" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`libgen API returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("libgen API returned invalid JSON");
  }
  let book: LibgenBook | undefined;
  if (Array.isArray(parsed)) {
    book = parsed[0] as LibgenBook | undefined;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if ("error" in obj) {
      return { found: false };
    }
    const first = Object.values(obj)[0];
    if (first && typeof first === "object") {
      book = first as LibgenBook;
    }
  }
  if (!book) {
    return { found: false };
  }
  const md5 = (book.md5 ?? ref.md5 ?? "").toLowerCase();
  if (!md5) {
    return { found: false };
  }
  const { filename, sizeBytes } = filenameFromApiBook(book, md5);
  return { found: true, md5, filename, sizeBytes };
}

function extractDownloadLink(html: string, baseUrl: string): string | null {
  const normalized = html.replace(/\\/g, "/");
  const getPhp =
    /<a\s+[^>]*href\s*=\s*["']((?:https?:)?(?:\/\/[\w\-./]+)?\/?get\.php\?md5=[a-f0-9]{32}[^"']*)["']/i.exec(
      normalized,
    )?.[1];
  if (getPhp) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(getPhp));
  }
  const dlHost = /"(https?:\/\/download\.[^/"]+\/[^"]+)"/i.exec(normalized)?.[1];
  if (dlHost) {
    return decodeHtmlEntities(dlHost);
  }
  return null;
}

export default defineHosterPlugin({
  manifest: {
    id: "libgen",
    name: "Library Genesis",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const ref = parseBookIdOrMd5(url);
    if (!ref) {
      return { state: "offline" };
    }
    const domain = resolveHost(url);
    const info = await fetchApiBook(ctx, domain, ref);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const ref = parseBookIdOrMd5(url);
    if (!ref) {
      throw new Error("invalid libgen url");
    }
    const domain = resolveHost(url);
    const info = await fetchApiBook(ctx, domain, ref);
    if (!info.found) {
      throw new Error("book not found on libgen");
    }

    const adsUrl = `https://${domain}/ads.php?md5=${encodeURIComponent(info.md5)}`;
    const adsResp = await ctx.http.fetch(adsUrl);
    if (isChallenge(adsResp)) {
      throw blockedError();
    }
    if (
      adsResp.status === 404 ||
      adsResp.status === 410 ||
      />\s*File not found in DB/i.test(adsResp.text)
    ) {
      throw new Error("book not found on libgen");
    }
    if (adsResp.status < 200 || adsResp.status >= 300) {
      throw new Error(`libgen ads page returned HTTP ${adsResp.status}`);
    }
    const downloadUrl = extractDownloadLink(adsResp.text, adsResp.finalUrl || adsUrl);
    if (!downloadUrl) {
      throw new Error("libgen download link not found");
    }
    return {
      url: downloadUrl,
      filename: info.filename,
      headers: { Referer: adsResp.finalUrl || adsUrl },
    };
  },
});
