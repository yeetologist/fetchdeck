import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = '^https?://(?:www\\.)?ti1ca\\.com/([a-z0-9]+-[^<>"\\s]+\\.html)(?:[?#].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE = />\s*Le fichier n'existe pas ou|>\s*Le fichier a été supprimé/i;

interface FileInfo {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
}

/** `Ko`/`Mo`/`Go` are the French units ti1ca.com prints next to the byte count. */
function frenchSizeToHuman(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  return parseHumanSize(raw.replace(/\b([KMGT])o\b/gi, "$1B"));
}

function extractFile(html: string, slug: string): FileInfo {
  const rawTitle = /title="Téléchargez\s*([^"<>]*?)"/i.exec(html)?.[1];
  const rawName =
    rawTitle !== undefined && !rawTitle.includes("...") ? rawTitle : slug.replace(/\.html$/i, "");
  const downloadUrl = /"(https?:\/\/[^/]+\/get\/[^"<>]*?)"/i.exec(html)?.[1];
  return {
    filename: decodeHtmlEntities(rawName).replace(/-/g, " ").trim(),
    sizeBytes: frenchSizeToHuman(/octets">([^<>"]*?)<\/span>/i.exec(html)?.[1]),
    downloadUrl,
  };
}

async function fetchFilePage(
  ctx: HostContext,
  url: string,
): Promise<{ response: HttpResponse; info: FileInfo } | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ti1ca.com returned HTTP ${resp.status}`);
  }
  const match = URL_RE.exec(url);
  return { response: resp, info: extractFile(resp.text, match ? match[1] : "") };
}

export default defineHosterPlugin({
  manifest: {
    id: "ti1ca",
    name: "ti1ca.com",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (page === null) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.info.filename,
      sizeBytes: page.info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (page === null) {
      throw new Error("file not found on ti1ca.com");
    }
    if (page.info.downloadUrl === undefined) {
      throw new Error("ti1ca.com download link not found");
    }
    return {
      url: page.info.downloadUrl,
      filename: page.info.filename,
      headers: { Referer: page.response.finalUrl || url },
    };
  },
});
