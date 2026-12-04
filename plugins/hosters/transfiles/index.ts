import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?transfiles\\.ru/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TransfilesPage {
  readonly fid: string;
  readonly finalUrl: string;
  readonly html: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: TransfilesPage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const pageUrl = `https://transfiles.ru/${fid}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.text.includes('id="browse_btn"') ||
    resp.text.includes('class="files_deleted"') ||
    !finalUrl.toLowerCase().includes(fid.toLowerCase())
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`transfiles returned HTTP ${resp.status}`);
  }
  const rawSize = /The total size:\s*<span>([^<>"]+)<\/span>/i.exec(resp.text)?.[1];
  return {
    found: true,
    page: {
      fid,
      finalUrl,
      html: resp.text,
      filename: `${fid}.zip`,
      sizeBytes: rawSize ? parseHumanSize(decodeHtmlEntities(rawSize)) : undefined,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "transfiles",
    name: "TransFiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchPage(ctx, url);
    if (!result.found) {
      throw new Error("file not found on transfiles");
    }
    const server = /var\s+DIP\s*=\s*['"](https?:\/\/[^'"<>]+)['"]\s*;/i.exec(result.page.html)?.[1];
    const upId = /var\s+UP_URL\s*=\s*['"](\d+)['"]\s*;/i.exec(result.page.html)?.[1];
    if (!server || !upId) {
      throw new Error("transfiles download url not found");
    }
    const base = server.replace(/\/+$/, "");
    return {
      url: `${base}/getFiles/${upId}`,
      filename: result.page.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
