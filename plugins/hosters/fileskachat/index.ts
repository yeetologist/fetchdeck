import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?fileskachat\\.com/file/(\\d+_[A-Fa-f0-9]{32})\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://fileskachat.com";
const NAME_RE = /Файл:\s*<\/td>\s*<td[^>]*>\s*([^<]+?)\s*</i;
const SIZE_RE = /Размер:\s*([^<"]+)/i;
const OFFLINE_RE = /Страница не найдена|файл не найден|Файл был удален|Файл удален/i;

const SIZE_FACTORS: Readonly<Record<string, number>> = {
  гбайт: 1024 ** 3,
  тбайт: 1024 ** 4,
  мбайт: 1024 ** 2,
  кбайт: 1024,
  гб: 1024 ** 3,
  тб: 1024 ** 4,
  мб: 1024 ** 2,
  кб: 1024,
  tb: 1024 ** 4,
  gb: 1024 ** 3,
  mb: 1024 ** 2,
  kb: 1024,
};

function parseSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const match = /(\d+(?:[.,]\d+)?)\s*([^\d\s.,]{1,10})/.exec(raw);
  if (!match) {
    return undefined;
  }
  const value = Number.parseFloat(match[1].replace(",", "."));
  const unit = match[2].toLowerCase().replace(/\u0430$/, "");
  const factor = SIZE_FACTORS[unit];
  if (!factor || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value * factor);
}

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string): PageMeta {
  const name = NAME_RE.exec(html)?.[1];
  return {
    filename: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: parseSize(SIZE_RE.exec(html)?.[1]),
  };
}

function pageFailed(resp: HttpResponse): boolean {
  return resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text);
}

async function loadPage(ctx: HostContext, fid: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(`${BASE}/file/${fid}.html`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "fileskachat",
    name: "FileSkachat",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await loadPage(ctx, fid);
    if (pageFailed(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`fileskachat returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid fileskachat url");
    }
    const resp = await loadPage(ctx, fid);
    if (pageFailed(resp)) {
      throw new Error("file not found on fileskachat");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`fileskachat returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    const pageUrl = resp.finalUrl || url;
    return {
      url: `${BASE}/getfile/${fid}`,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
