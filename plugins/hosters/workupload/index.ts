import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|en\\.)?workupload\\.com/(?:file|start|report)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface WorkuploadServerResponse {
  readonly success?: boolean;
  readonly data?: {
    readonly url?: string;
  };
}

function isBotGate(resp: HttpResponse): boolean {
  return (
    isChallenge(resp) ||
    /class=["']fa fa-shield-check["']/i.test(resp.text) ||
    /<title>\s*workupload\s*-\s*Are you a human\?/i.test(resp.text)
  );
}

function isOffline(resp: HttpResponse): boolean {
  return (
    resp.status === 404 ||
    resp.status === 410 ||
    /img\/404\.jpg"|>Whoops!\s*404|>\s*Datei gesperrt/i.test(resp.text)
  );
}

function extractMetadata(html: string, fileId: string): { filename: string; sizeBytes?: number } {
  const filename =
    /<td>\s*Dateiname\s*:\s*(?:&nbsp;)?\s*<\/td>\s*<td[^>]*>\s*([^<>"]+?)\s*</i.exec(html)?.[1] ??
    /class=["']intro["'][^>]*>\s*<b>([^<>"]+)<\/b>/i.exec(html)?.[1] ??
    /<title>([^<]+)<\/title>/i.exec(html)?.[1];
  const sizeStr =
    /<td>\s*Dateigr(?:ö|&ouml;)ße\s*:\s*(?:&nbsp;)?\s*<\/td>\s*<td[^>]*>\s*([^<>"]+?)\s*</i.exec(
      html,
    )?.[1] ?? /(\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB|B(?:ytes?)?))\b/i.exec(html)?.[1];
  return {
    filename: filename ? decodeHtmlEntities(filename).trim() || fileId : fileId,
    sizeBytes: parseHumanSize(sizeStr ? decodeHtmlEntities(sizeStr) : undefined),
  };
}

async function fetchFilePage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; fileId: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fileId = match[1];
  const pageUrl = `https://workupload.com/file/${fileId}`;
  const resp = await ctx.http.fetch(pageUrl, {
    headers: { "User-Agent": BROWSER_UA },
  });
  if (isBotGate(resp)) {
    throw blockedError("workupload anti-bot check");
  }
  if (isOffline(resp)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`workupload returned HTTP ${resp.status}`);
  }
  return { found: true, html: resp.text, finalUrl: resp.finalUrl || pageUrl, fileId };
}

export default defineHosterPlugin({
  manifest: {
    id: "workupload",
    name: "workupload",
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
    const { filename, sizeBytes } = extractMetadata(page.html, page.fileId);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on workupload");
    }
    if (/id=["']passwordprotected_file_password["']/i.test(page.html)) {
      throw new Error("workupload file is password protected");
    }
    const { filename } = extractMetadata(page.html, page.fileId);

    const startResp = await ctx.http.fetch(`https://workupload.com/start/${page.fileId}`, {
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: page.finalUrl,
      },
    });
    if (isBotGate(startResp)) {
      throw blockedError("workupload anti-bot check");
    }
    if (startResp.status < 200 || startResp.status >= 300) {
      throw new Error(`workupload start returned HTTP ${startResp.status}`);
    }

    const apiResp = await ctx.http.fetch(
      `https://workupload.com/api/file/getDownloadServer/${page.fileId}`,
      {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
          Referer: startResp.finalUrl || `https://workupload.com/start/${page.fileId}`,
        },
      },
    );
    if (isBotGate(apiResp)) {
      throw blockedError("workupload anti-bot check");
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(`workupload API returned HTTP ${apiResp.status}`);
    }
    const parsed = parseJsonObject<WorkuploadServerResponse>(apiResp.text, "workupload API");
    if (parsed.success === false) {
      throw new Error("workupload download currently unavailable");
    }
    const downloadUrl = parsed.data?.url?.trim();
    if (!downloadUrl) {
      throw new Error("workupload download url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: page.finalUrl,
      },
    };
  },
});
