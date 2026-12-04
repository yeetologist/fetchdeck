import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?uploadcafe\\.com/(?:download/)?([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VerifyResponse {
  readonly success?: boolean;
  readonly message?: string;
}

function detectCaptcha(
  ctx: HostContext,
  html: string,
): { provider: "turnstile" | "recaptcha" | "hcaptcha"; siteKey: string } | null {
  const turnstileKey =
    ctx.html.select(html, ".cf-turnstile[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim() ??
    /class=["'][^"']*cf-turnstile[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1] ??
    /turnstile\.render\([^)]*sitekey\s*:\s*["']([^"']+)["']/i.exec(html)?.[1];
  if (turnstileKey) {
    return { provider: "turnstile", siteKey: turnstileKey };
  }

  const hcaptchaKey =
    ctx.html.select(html, ".h-captcha[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim() ??
    /class=["'][^"']*h-captcha[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1];
  if (hcaptchaKey) {
    return { provider: "hcaptcha", siteKey: hcaptchaKey };
  }

  const recaptchaKey =
    ctx.html.select(html, ".g-recaptcha[data-sitekey]")[0]?.attrs["data-sitekey"]?.trim() ??
    /class=["'][^"']*g-recaptcha[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1];
  if (recaptchaKey) {
    return { provider: "recaptcha", siteKey: recaptchaKey };
  }

  return null;
}

async function probePage(ctx: HostContext, url: string) {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    return { offline: true as const };
  }
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "adb=0" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || />\s*File Not Found/i.test(resp.text)) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uploadcafe returned HTTP ${resp.status}`);
  }
  if (!/const\s+fileId\s*=\s*\d+\s*;/i.test(resp.text)) {
    return { offline: true as const };
  }

  const rawName =
    /File Name<\/div>\s*<div[^>]*title="([^"]+)"/i.exec(resp.text)?.[1] ??
    /<title>\s*Uploadcafe\s*-\s*Download\s+([^<]+)<\/title>/i.exec(resp.text)?.[1];
  const filename = rawName ? decodeHtmlEntities(rawName).trim() : fid;
  const rawSize = /Size<\/div>\s*<div[^>]*>([^<]+)<\/div>/i.exec(resp.text)?.[1];
  const sizeBytes = parseHumanSize(rawSize);

  return {
    offline: false as const,
    fid,
    pageUrl: resp.finalUrl || url,
    html: resp.text,
    cookies: cookieHeader(resp.headers),
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "uploadcafe",
    name: "Uploadcafe",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probePage(ctx, url);
    if (probed.offline) {
      throw new Error("uploadcafe file not found");
    }

    const csrfToken =
      /const\s+csrfToken\s*=\s*"([^"]+)"/i.exec(probed.html)?.[1] ??
      ctx.html.select(probed.html, 'meta[name="csrf-token"]')[0]?.attrs.content?.trim();
    if (!csrfToken) {
      throw new Error("uploadcafe csrf token missing");
    }

    const captcha = detectCaptcha(ctx, probed.html);
    if (!captcha) {
      throw new Error("uploadcafe captcha sitekey missing");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: captcha.provider,
      siteKey: captcha.siteKey,
      pageUrl: probed.pageUrl,
    });

    const baseCookie = probed.cookies ? `adb=0; ${probed.cookies}` : "adb=0";
    const verifyResp = await ctx.http.fetch(
      `https://uploadcafe.com/download/${probed.fid}/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": csrfToken,
          Cookie: baseCookie,
          Referer: probed.pageUrl,
        },
        body: JSON.stringify({
          "cf-turnstile-response": token,
          "g-recaptcha-response": token,
          "h-captcha-response": token,
        }),
      },
    );
    if (isChallenge(verifyResp)) {
      throw blockedError();
    }
    if (verifyResp.status < 200 || verifyResp.status >= 300) {
      throw new Error(`uploadcafe verify returned HTTP ${verifyResp.status}`);
    }
    const verifyJson = parseJsonObject<VerifyResponse>(verifyResp.text, "uploadcafe verify");
    if (verifyJson.success !== true) {
      throw new Error(verifyJson.message || "uploadcafe verification failed");
    }

    const prepCookies = cookieHeader(verifyResp.headers) ?? baseCookie;
    const prepResp = await ctx.http.fetch(`https://uploadcafe.com/download/${probed.fid}/prepare`, {
      headers: {
        Cookie: prepCookies,
        Referer: probed.pageUrl,
      },
    });
    if (isChallenge(prepResp)) {
      throw blockedError();
    }
    if (prepResp.status < 200 || prepResp.status >= 300) {
      throw new Error(`uploadcafe prepare returned HTTP ${prepResp.status}`);
    }

    const dlForm = ctx.html.select(prepResp.text, "form#download-form")[0];
    if (!dlForm) {
      throw new Error("uploadcafe download form missing");
    }
    const rawAction = dlForm.attrs.action?.trim();
    const actionUrl = rawAction
      ? resolveRelativeUrl(prepResp.finalUrl, decodeHtmlEntities(rawAction))
      : null;
    if (!actionUrl) {
      throw new Error("uploadcafe download form action missing");
    }

    const method = (dlForm.attrs.method ?? "get").trim().toLowerCase();
    const fields = collectFormFields(ctx, dlForm.html);
    let downloadUrl = actionUrl;
    if (method === "get" && fields.size > 0) {
      const sep = actionUrl.includes("?") ? "&" : "?";
      downloadUrl = `${actionUrl}${sep}${encodeFormBody(fields)}`;
    }

    return {
      url: downloadUrl,
      filename: probed.filename,
      headers: {
        Referer: prepResp.finalUrl,
        Cookie: prepCookies,
      },
    };
  },
});
