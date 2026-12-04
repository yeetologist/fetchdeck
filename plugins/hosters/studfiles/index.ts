import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  splitOriginAndPath,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:studfiles\\.net|studfile\\.net|studfiles\\.ru)/preview/(\\d+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface StudfilesApiResponse {
  readonly download_url?: string;
}

async function fetchPreviewPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; fileId: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`studfiles returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    fileId: match[1],
  };
}

function extractMetadata(
  ctx: HostContext,
  html: string,
  fileId: string,
): { filename: string; sizeBytes?: number } {
  const pageTitle = /var\s+pageTitle\s*=\s*"([^<>"]+)"\s*;/i.exec(html)?.[1];
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  const rawTitle = pageTitle ?? ogTitle;
  const filename = rawTitle ? decodeHtmlEntities(rawTitle).trim() : `${fileId}.pdf`;

  const sizeMatch =
    />\s*Размер\s*:\s*<\/span>\s*<div[^>]*class=["'][^"']*details[^"']*["'][^>]*>([^<>"]+)<\//i.exec(
      html,
    );
  const normalizedSize = sizeMatch?.[1]
    ? decodeHtmlEntities(sizeMatch[1])
        .replace(/Mб/gi, "MB")
        .replace(/Мб/gi, "MB")
        .replace(/Кб/gi, "KB")
        .replace(/Гб/gi, "GB")
        .replace(/Б/gi, "B")
    : undefined;
  return {
    filename: filename || `${fileId}.pdf`,
    sizeBytes: parseHumanSize(normalizedSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "studfiles",
    name: "StudFiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchPreviewPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(ctx, page.html, page.fileId);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchPreviewPage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on studfiles");
    }
    const { filename } = extractMetadata(ctx, page.html, page.fileId);
    const origin = splitOriginAndPath(page.finalUrl)?.origin ?? "https://studfile.net";
    const apiUrl = `${origin}/api/files.json.php?method=checkDownloadStatus&file_id=${encodeURIComponent(page.fileId)}`;
    const apiResp = await ctx.http.fetch(apiUrl, {
      headers: {
        Accept: "application/json, text/plain, */*",
        Referer: page.finalUrl,
        "X-Requested-With": "XMLHttpRequest",
      },
    });
    if (isChallenge(apiResp)) {
      throw blockedError();
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(`studfiles API returned HTTP ${apiResp.status}`);
    }
    const data = parseJsonObject<StudfilesApiResponse>(apiResp.text, "studfiles API");
    const downloadUrl = data.download_url?.trim();
    if (!downloadUrl) {
      throw new Error("studfiles download url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
