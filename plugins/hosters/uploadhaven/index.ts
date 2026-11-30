import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?uploadhaven\\.com/download/([a-f0-9]{32})(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_WAIT_SECS = 600;

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function extractMetadata(html: string, fid: string): { filename: string; sizeBytes?: number } {
  const rawName =
    /File\s*:\s*([^<>"]+)<br/i.exec(html)?.[1] ??
    />\s*Download file\s*-\s*([^<>"]+?)\s*</i.exec(html)?.[1];
  const rawSize = /Size\s*:\s*([0-9.,]+\s*(?:[KMGT]?i?B))/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

async function fetchDownloadPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; fid: string }> {
  const fid = extractFileId(url);
  if (!fid) {
    return { found: false };
  }
  const pageUrl = `https://uploadhaven.com/download/${fid}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    !finalUrl.toLowerCase().includes(fid.toLowerCase())
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uploadhaven returned HTTP ${resp.status}`);
  }
  return { found: true, html: resp.text, finalUrl, fid };
}

export default defineHosterPlugin({
  manifest: {
    id: "uploadhaven",
    name: "UploadHaven",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchDownloadPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(page.html, page.fid);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchDownloadPage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on uploadhaven");
    }
    const { filename } = extractMetadata(page.html, page.fid);

    const form = ctx.html.select(page.html, "form#form-join, form#form-download")[0];
    if (!form) {
      throw new Error("uploadhaven download form not found");
    }
    const fields = collectFormFields(ctx, form.html);
    const action = form.attrs.action?.trim()
      ? resolveRelativeUrl(page.finalUrl, decodeHtmlEntities(form.attrs.action.trim()))
      : page.finalUrl;
    if (!action) {
      throw new Error("invalid uploadhaven form action");
    }

    const waitStr =
      /var\s+seconds\s*=\s*(\d+)\s*;/i.exec(page.html)?.[1] ??
      /class=["'][^"']*download-timer-seconds[^"']*["'][^>]*>\s*(\d+)/i.exec(page.html)?.[1];
    const waitSecs = waitStr ? Number.parseInt(waitStr, 10) : 5;
    if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
      throw new Error("download limit: retry later");
    }
    if (Number.isFinite(waitSecs) && waitSecs > 0) {
      await ctx.wait(waitSecs);
    }

    const postResp = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: page.finalUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`uploadhaven form submit returned HTTP ${postResp.status}`);
    }

    const downloadUrl =
      /downloadFile"\)\.attr\("src",\s*"(https?[^">]+)/i.exec(postResp.text)?.[1] ??
      /(https?:\/\/[A-Za-z0-9-]+\.uploadhaven\.com\/[^"]+key=[^"]+)/i.exec(postResp.text)?.[1];
    if (!downloadUrl) {
      throw new Error("uploadhaven download url not found");
    }

    return {
      url: decodeHtmlEntities(downloadUrl),
      filename,
      headers: { Referer: postResp.finalUrl || page.finalUrl },
    };
  },
});
