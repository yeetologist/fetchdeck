import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:2bay\\.org|byt\\.su|fil\\.su)/(?:db/\\d+/files/[^/?#]+|[a-f0-9]{4,}|v/[A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = />\s*File not available|Файл не найден|Файл удалён/i;
const TITLE_NAME_RE = /<title>\s*(.+?)\s*-\s*[^:]{1,12}:\s/i;
const DOWNLOAD_NAME_RE = /download\s*=\s*"([^"]+)"/i;
const SIZE_RE = /\[\s*(\d+(?:[.,]\d+)?\s*(?:TB|GB|MB|KB|B))\s*\]/i;
const JS_REDIRECT_RE = /window\.document\.location\s*=\s*"(https?:\/\/[^"]+)"/i;
const SHELTER_RE = /(\/intersheel\.php\?id=[A-Za-z0-9]+)/i;
const URLFILE_RE = /name='urlfile'[^>]*value="([^"]+)"/i;
const DB_PATH_RE = /["']([^"']*\/db\/[^<>"']+)["']/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string): PageMeta {
  const rawName = TITLE_NAME_RE.exec(html)?.[1] ?? DOWNLOAD_NAME_RE.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : undefined,
    sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]),
  };
}

async function fetchPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

function pageFailed(resp: HttpResponse): boolean {
  return resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text);
}

async function loadPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  let resp = await fetchPage(ctx, url);
  if (pageFailed(resp) || resp.status < 200 || resp.status >= 300) {
    return resp;
  }
  const redirect = JS_REDIRECT_RE.exec(resp.text)?.[1];
  if (redirect) {
    resp = await fetchPage(ctx, redirect);
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "twobay",
    name: "2BAY",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!URL_RE.test(url)) {
      return { state: "offline" };
    }
    const resp = await loadPage(ctx, url);
    if (pageFailed(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`2bay returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await loadPage(ctx, url);
    if (pageFailed(resp)) {
      throw new Error("file not found on 2bay");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`2bay returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    const pageUrl = resp.finalUrl || url;

    let directText = resp.text;
    let directUrl = pageUrl;
    const shelter = SHELTER_RE.exec(directText)?.[1];
    if (shelter) {
      const shelterUrl = resolveRelativeUrl(pageUrl, decodeHtmlEntities(shelter));
      if (!shelterUrl) {
        throw new Error("invalid 2bay shelter link");
      }
      const shelterResp = await fetchPage(ctx, shelterUrl);
      if (shelterResp.status < 200 || shelterResp.status >= 300) {
        throw new Error(`2bay shelter returned HTTP ${shelterResp.status}`);
      }
      directText = shelterResp.text;
      directUrl = shelterResp.finalUrl || shelterUrl;
    }

    const rawLink = URLFILE_RE.exec(directText)?.[1] ?? DB_PATH_RE.exec(directText)?.[1];
    if (!rawLink) {
      throw new Error("2bay download link not found");
    }
    const decoded = decodeHtmlEntities(rawLink).trim();
    const resolved = /^https?:\/\//i.test(decoded)
      ? decoded
      : `http://${decoded.replace(/^\/+/u, "")}`;
    return { url: resolved, filename: meta.filename, headers: { Referer: directUrl } };
  },
});
