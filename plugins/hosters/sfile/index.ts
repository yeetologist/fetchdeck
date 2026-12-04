import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:sfile\\.mobi|sfile\\.co)/([A-Za-z0-9]{8,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_WAIT_SECS = 600;
const NAME_RE = /<title>\s*Download\s+(.+?)\s*\(/i;
const SIZE_RE = /\((?:\w{1,8},\s*)?([\d.,]+\s*(?:TB|GB|MB|KB|B))\)/i;
const WAIT_URL_RE = /data-dw-url="([^"]+)"/i;
const WAIT_SECONDS_RE = /data-wait-seconds="(\d+)"/i;
const FALLBACK_URL_RE = /href="(\/download\/[^"]+)"/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string): PageMeta {
  const title = NAME_RE.exec(html)?.[1];
  const size = SIZE_RE.exec(html)?.[1] ?? /Download File\s*\(([^)]+)\)/i.exec(html)?.[1];
  return {
    filename: title ? decodeHtmlEntities(title).trim() : undefined,
    sizeBytes: parseHumanSize(size),
  };
}

async function loadPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

function pageFailed(resp: HttpResponse): boolean {
  return resp.status === 404 || resp.status === 410;
}

export default defineHosterPlugin({
  manifest: {
    id: "sfile",
    name: "Sfile",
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
    if (pageFailed(resp) || !/\/download\//i.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sfile returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid sfile url");
    }
    const resp = await loadPage(ctx, url);
    if (pageFailed(resp)) {
      throw new Error("file not found on sfile");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sfile returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || url;
    const rawUrl = WAIT_URL_RE.exec(resp.text)?.[1] ?? FALLBACK_URL_RE.exec(resp.text)?.[1];
    if (!rawUrl) {
      throw new Error("sfile download link not found");
    }
    const waitSeconds = Number.parseInt(WAIT_SECONDS_RE.exec(resp.text)?.[1] ?? "0", 10);
    if (Number.isFinite(waitSeconds) && waitSeconds > 0) {
      if (waitSeconds > MAX_WAIT_SECS) {
        throw new Error("sfile wait time too long");
      }
      await ctx.wait(waitSeconds);
    }
    const target = resolveRelativeUrl(pageUrl, decodeHtmlEntities(rawUrl));
    if (!target) {
      throw new Error("invalid sfile download link");
    }
    return {
      url: target,
      filename: extractMeta(resp.text).filename,
      headers: { Referer: pageUrl },
    };
  },
});
