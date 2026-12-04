import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  headerValue,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?webmshare\\.com/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NON_VIDEO_IDS = new Set([
  "terms",
  "privacy",
  "about",
  "contact",
  "faq",
  "login",
  "register",
  "upload",
  "random",
]);

function extractFileId(url: string): string | null {
  const fid = URL_RE.exec(url)?.[1] ?? null;
  if (!fid || NON_VIDEO_IDS.has(fid.toLowerCase())) {
    return null;
  }
  return fid;
}

function directUrl(fid: string): string {
  return `https://webmshare.com/download-webm/${fid}`;
}

async function fetchMediaInfo(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; fid: string; mediaUrl: string; filename: string; sizeBytes?: number }
> {
  const fid = extractFileId(url);
  if (!fid) {
    return { found: false };
  }
  const pageUrl = `https://webmshare.com/${fid}`;
  let resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`webmshare returned HTTP ${resp.status}`);
  }

  const adultForm = ctx.html.select(resp.text, "form#is_adult")[0];
  if (adultForm) {
    const curUrl = resp.finalUrl || pageUrl;
    const actionAttr = adultForm.attrs.action?.trim() ?? "";
    const action =
      (actionAttr ? resolveRelativeUrl(curUrl, decodeHtmlEntities(actionAttr)) : null) ?? curUrl;
    const fields = collectFormFields(ctx, adultForm.html);
    resp = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: curUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { found: false };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`webmshare adult confirm returned HTTP ${resp.status}`);
    }
  }

  const reportRe = new RegExp(`report_id\\s*:\\s*'${fid}`, "i");
  const isVideo = reportRe.test(resp.text) || resp.text.includes(`/play/${fid}`);
  if (!isVideo) {
    return { found: false };
  }

  const ogTitle =
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim() ??
    /property="og:title"\s+content="([^"]+)"/i.exec(resp.text)?.[1];
  let filename = `${fid}.webm`;
  if (ogTitle) {
    const clean = decodeHtmlEntities(ogTitle)
      .replace(/\s*[—-]\s*webmshare\s*$/i, "")
      .trim();
    if (clean && !clean.startsWith(`webmshare_${fid}`)) {
      filename = /\.webm$/i.test(clean) ? clean : `${clean}.webm`;
    }
  }

  const mediaUrl = directUrl(fid);
  const headResp = await ctx.http.fetch(mediaUrl, {
    method: "HEAD",
    headers: { Referer: resp.finalUrl || pageUrl },
  });
  if (isChallenge(headResp)) {
    throw blockedError();
  }
  if (headResp.status === 403 || headResp.status === 404 || headResp.status === 410) {
    throw new Error(`webmshare media returned HTTP ${headResp.status}`);
  }
  if (headResp.status < 200 || headResp.status >= 300) {
    throw new Error(`webmshare media returned HTTP ${headResp.status}`);
  }
  const ct = (headerValue(headResp.headers, "content-type") ?? "").toLowerCase();
  if (ct.includes("text/html")) {
    throw new Error("webmshare media returned HTML instead of video");
  }
  const cl = headerValue(headResp.headers, "content-length");
  const parsedLen = cl ? Number.parseInt(cl, 10) : Number.NaN;
  const sizeBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined;

  return {
    found: true,
    fid,
    mediaUrl,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "webmshare",
    name: "Webmshare",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractFileId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const info = await fetchMediaInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMediaInfo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on webmshare");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
    };
  },
});
