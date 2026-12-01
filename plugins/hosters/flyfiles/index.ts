import { decodeHtmlEntities, encodeFormBody, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?flyfiles\\.net/([a-z0-9]{10})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://flyfiles.net/";
const INFO_RE = /id="file_det"[^>]*>\s+(.+) - ([\d.]+ (?:KB|MB|GB|TB))<br>/i;
const SITEKEY_RE = /'sitekey'\s*:\s*'([^']+)'/i;
const WAIT_RE = /var\s+timeWait\s+=\s+(\d+);/i;
const LINK_RE = /#downlink\|(https?:\/\/\w+\.flyfiles\.net\/\w+\/.+)/i;

function fileId(url: string): string {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    throw new Error("invalid flyfiles url");
  }
  return fid;
}

async function loadPage(ctx: HostContext, fid: string): Promise<HttpResponse> {
  const page = await ctx.http.fetch(`${BASE}${fid}`, {
    headers: { "Accept-Language": "en" },
  });
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || />\s*File not found!/i.test(page.text)) {
    throw new Error("file not found on flyfiles");
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`flyfiles returned HTTP ${page.status}`);
  }
  return page;
}

export default defineHosterPlugin({
  manifest: {
    id: "flyfiles",
    name: "FlyFiles",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    let page: HttpResponse;
    try {
      page = await loadPage(ctx, fileId(url));
    } catch (error) {
      if (error instanceof Error && error.message === "file not found on flyfiles") {
        return { state: "offline" };
      }
      throw error;
    }
    const info = INFO_RE.exec(page.text);
    return {
      state: "online",
      filename: info ? decodeHtmlEntities(info[1]).trim() : undefined,
      sizeBytes: parseHumanSize(info?.[2]),
    };
  },

  async resolveDownload(ctx, url) {
    const fid = fileId(url);
    const page = await loadPage(ctx, fid);
    if (/available for downloading only for premium users/i.test(page.text)) {
      throw new Error("flyfiles file requires a premium account");
    }
    const wait = Number(WAIT_RE.exec(page.text)?.[1] ?? 0);
    if (wait > 0) {
      throw new Error(`flyfiles download limit reached, retry in ${wait} seconds`);
    }
    const fields = new Map<string, string>([
      ["getDownLink", fid],
      ["human", "1"],
    ]);
    const siteKey = SITEKEY_RE.exec(page.text)?.[1];
    if (/"\/captcha\/[^<>"]*"/.test(page.text)) {
      // shortcut: the captcha image is binary and ctx.http only returns text, upgrade when the host can fetch bytes
      throw new Error("flyfiles image captcha is not supported");
    }
    if (siteKey) {
      const hcaptcha = /Hu?CaptchaDownload/i.test(page.text);
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: hcaptcha ? "hcaptcha" : "recaptcha",
        siteKey,
        pageUrl: page.finalUrl,
      });
      fields.set(hcaptcha ? "h-captcha-response" : "g-recaptcha-response", token);
    }
    const resp = await ctx.http.fetch(BASE, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: page.finalUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (/#downlinkCaptcha\|0/.test(resp.text)) {
      throw new Error("flyfiles rejected the captcha answer (IP or VPN blocked?)");
    }
    if (/#downlink\|#/.test(resp.text)) {
      throw new Error("flyfiles connection limit reached, retry in 10 minutes");
    }
    // A redirect to the file host is followed by fetch, so finalUrl is then the link.
    const link =
      LINK_RE.exec(resp.text)?.[1] ??
      (resp.finalUrl !== BASE && /^https?:\/\//.test(resp.finalUrl) ? resp.finalUrl : undefined);
    if (!link) {
      throw new Error("flyfiles download link not found (premium only?)");
    }
    const info = INFO_RE.exec(page.text);
    return {
      url: link.trim(),
      filename: info ? decodeHtmlEntities(info[1]).trim() : undefined,
      headers: { Referer: BASE },
    };
  },
});
