import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?uupload\\.ir/view/([^/?#]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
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
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    resp.text.includes('class="message_box"') ||
    /<h1>\s*پیام سیستم/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uupload.ir returned HTTP ${resp.status}`);
  }

  const rawName = /<h1><b>([^<>"]+)<\/b><\/h1>/i.exec(resp.text)?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).replace("دانلود ", "").trim() || fid : fid;
  const rawSize = /File Size:<br>\s*([^<>"]+)<\//i.exec(resp.text)?.[1];
  return {
    found: true,
    html: resp.text,
    finalUrl: resp.finalUrl || url,
    filename,
    sizeBytes: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "uupload",
    name: "Uupload.ir",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchPage(ctx, url);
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
    const page = await fetchPage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on uupload.ir");
    }
    const tokenName = /'filename'\s*:\s*'([^<>"']+)'/i.exec(page.html)?.[1];
    if (!tokenName) {
      throw new Error("uupload.ir download token not found");
    }

    const postResp = await ctx.http.fetch("https://uupload.ir/linkbuild.php", {
      method: "POST",
      headers: {
        Origin: "https://uupload.ir",
        "X-Requested-With": "XMLHttpRequest",
        Referer: page.finalUrl,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `filename=${encodeURIComponent(tokenName)}`,
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`uupload.ir linkbuild returned HTTP ${postResp.status}`);
    }

    const dlUrl = /(https?:\/\/[^/]+\/filelink\/[^<>"']+)/i.exec(postResp.text)?.[1];
    if (!dlUrl) {
      throw new Error("uupload.ir download url not found");
    }
    return {
      url: decodeHtmlEntities(dlUrl),
      filename: page.filename,
      headers: { Referer: page.finalUrl },
    };
  },
});
