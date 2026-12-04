import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?upload\\.ee/files/(\\d+)/([^/?#]+?)(?:\\.html)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE =
  />\s*There is no such file\.[\r\n\t\s]*<|<title>\s*UPLOAD\.EE\s*-\s*File does not exist\s*<\/title>|File was deleted by user|File was deleted automatically|does not exist on disk/i;

async function fetchFilePage(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
      readonly fid: string;
      readonly html: string;
      readonly finalUrl: string;
      readonly filename: string;
      readonly sizeBytes?: number;
    }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const slugName = match[2];
  const pageUrl = `https://www.upload.ee/files/${fid}/${slugName}.html`;

  const resp = await ctx.http.fetch(pageUrl, {
    headers: { Cookie: "lng=eng" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`upload.ee returned HTTP ${resp.status}`);
  }

  const rawName =
    /(?:File|Файл):\s*<b>([^<]+)<\/b>/i.exec(resp.text)?.[1] ??
    /<title>\s*UPLOAD\.EE\s*-\s*(?:Download|Закачать)?\s*(.*?)\s*-\s*(?:Download|Закачать)\s*<\/title>/i.exec(
      resp.text,
    )?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).trim() : decodeURIComponent(slugName);

  const rawSize = /(?:Size|Размер):\s*([^<\r\n]+)/i.exec(resp.text)?.[1];
  const sizeBytes = rawSize ? parseHumanSize(rawSize.replace(/,/g, "")) : undefined;

  return {
    found: true,
    fid,
    html: resp.text,
    finalUrl: resp.finalUrl || pageUrl,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "uploadee",
    name: "Upload.ee",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: page.filename,
      sizeBytes: page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on upload.ee");
    }

    const dlRe = new RegExp(
      `["'](https?://[\\w.-]+upload\\.ee/download/${page.fid}/\\w+/[^"'\\s>]+)["']`,
      "i",
    );
    const direct =
      ctx.html.select(page.html, "a#d_l[href]")[0]?.attrs.href?.trim() ?? dlRe.exec(page.html)?.[1];
    if (!direct || !/^https?:\/\//i.test(direct)) {
      throw new Error("upload.ee download link not found");
    }

    return {
      url: decodeHtmlEntities(direct),
      filename: page.filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
