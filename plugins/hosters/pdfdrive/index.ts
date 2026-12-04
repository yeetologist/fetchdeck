import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?pdfdrive\\.com/([a-z0-9-]+)-(?:e|d)(\\d+)\\.html(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PdfDrivePage {
  readonly fid: string;
  readonly finalUrl: string;
  readonly html: string;
  readonly filename: string;
  readonly sizeBytes?: number;
}

async function fetchBookPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: PdfDrivePage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const slug = match[1];
  const fid = match[2];
  const pageUrl = `https://www.pdfdrive.com/${slug}-e${fid}.html`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.text.trim().length < 100) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pdfdrive returned HTTP ${resp.status}`);
  }

  let sizeBytes: number | undefined;
  for (const el of ctx.html.select(resp.text, ".info-green")) {
    const candidate = el.text.trim();
    if (/^\d+(?:\.\d{1,2})?\s*[A-Za-z]{1,3}$/.test(candidate)) {
      const parsed = parseHumanSize(candidate);
      if (parsed !== undefined) {
        sizeBytes = parsed;
        break;
      }
    }
  }

  const title = slug.replace(/-/g, " ").trim() || fid;
  return {
    found: true,
    page: {
      fid,
      finalUrl: resp.finalUrl || pageUrl,
      html: resp.text,
      filename: `${title}.pdf`,
      sizeBytes,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "pdfdrive",
    name: "PDF Drive",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchBookPage(ctx, url);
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
    const result = await fetchBookPage(ctx, url);
    if (!result.found) {
      throw new Error("book not found on pdfdrive");
    }

    const session = /session=([a-f0-9]+)/i.exec(result.page.html)?.[1];
    if (!session) {
      throw new Error("pdfdrive session token not found");
    }

    const brokenUrl = `https://www.pdfdrive.com/ebook/broken?id=${encodeURIComponent(result.page.fid)}&session=${encodeURIComponent(session)}`;
    const brokenResp = await ctx.http.fetch(brokenUrl, {
      headers: { Referer: result.page.finalUrl },
    });
    if (isChallenge(brokenResp)) {
      throw blockedError();
    }
    if (brokenResp.status < 200 || brokenResp.status >= 300) {
      throw new Error(`pdfdrive download endpoint returned HTTP ${brokenResp.status}`);
    }
    if (/welib\.org/i.test(brokenResp.text)) {
      throw new Error("pdfdrive external welib.org downloads are not supported");
    }

    const rawLink =
      /["'](\/download\.pdf[^"']+ext=pdf[^"']*)["']/i.exec(brokenResp.text)?.[1] ??
      /href=["'](https?:\/\/[^"']+)["'][^>]*>\s*Go to PDF/i.exec(brokenResp.text)?.[1];
    if (!rawLink) {
      throw new Error("pdfdrive download url not found");
    }
    const downloadUrl = resolveRelativeUrl(
      brokenResp.finalUrl || "https://www.pdfdrive.com/",
      decodeHtmlEntities(rawLink),
    );
    if (!downloadUrl) {
      throw new Error("invalid pdfdrive download url");
    }
    return {
      url: downloadUrl,
      filename: result.page.filename,
      headers: { Referer: brokenResp.finalUrl || result.page.finalUrl },
    };
  },
});
