import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?10drives\\.com/b/([A-Za-z0-9]{10,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NAME_FALLBACK_RE =
  /style="font-size: 24px; display: block; color: #1a1a1a; margin-bottom: 10px;">([^<]+)</i;
const SIZE_FALLBACK_RE = />\s*File Size:([^<]+)<\/span>/i;
const TABLE_RE = /<table class="table">([\s\S]*?)<\/table>/gi;
const CELL_RE = /<td>([^<]*)<\/td>/gi;
const DIRECT_RE = /id="lsdwnbtn" href="(https?:\/\/[^"]+)"/i;
const CONTINUE_RE = /href="(https:\/\/[^"]+)"[^>]*>\s*Continue/i;
const MISSING_RE = /<div[^>]*>\s*File Not Found/i;

function extractMeta(html: string): { filename?: string; sizeBytes?: number } {
  const table = [...html.matchAll(TABLE_RE)]
    .map((match) => match[1])
    .find((section) => /<th>Filename/i.test(section));
  const cells = table ? [...table.matchAll(CELL_RE)].map((match) => match[1].trim()) : [];
  const name = cells[0] ?? NAME_FALLBACK_RE.exec(html)?.[1];
  const size = cells[1] ?? SIZE_FALLBACK_RE.exec(html)?.[1];
  return {
    filename: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: parseHumanSize(size),
  };
}

function pageMissing(resp: HttpResponse): boolean {
  return (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.text.trim() === "404" ||
    MISSING_RE.test(resp.text)
  );
}

async function loadPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "tendrives",
    name: "10Drives",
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
    if (pageMissing(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`10drives returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid 10drives url");
    }
    const resp = await loadPage(ctx, url);
    if (pageMissing(resp)) {
      throw new Error("file not found on 10drives");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`10drives returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    const pageUrl = resp.finalUrl || url;

    const continueHref = CONTINUE_RE.exec(resp.text)?.[1];
    if (!continueHref) {
      throw new Error("10drives continue link not found");
    }
    const continueUrl = resolveRelativeUrl(pageUrl, decodeHtmlEntities(continueHref));
    if (!continueUrl) {
      throw new Error("invalid 10drives continue link");
    }
    const gate = await loadPage(ctx, continueUrl);
    if (gate.status < 200 || gate.status >= 300) {
      throw new Error(`10drives continue returned HTTP ${gate.status}`);
    }
    const direct = DIRECT_RE.exec(gate.text)?.[1];
    if (!direct) {
      throw new Error("10drives download link not found");
    }
    return {
      url: decodeHtmlEntities(direct),
      filename: meta.filename,
      headers: { Referer: gate.finalUrl || continueUrl },
    };
  },
});
