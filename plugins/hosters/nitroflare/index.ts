import { decodeHtmlEntities, parseJsonObject, parseUtcDateTime } from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:nitroflare\\.com|nitroflare\\.net|nitro\\.download)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:view|watch)/([A-Za-z0-9]+)(?:/[^?#]*)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://nitroflare.com/api/v2";
const MAX_WAIT_SECS = 600;

interface ApiEnvelope<T> {
  readonly type?: string;
  readonly message?: string;
  readonly code?: number;
  readonly result?: T;
}

interface KeyInfo {
  readonly status?: string;
  readonly trafficLeft?: number;
  readonly trafficMax?: number;
  readonly expiryDate?: string | number;
}

interface DownloadLink {
  readonly url?: string;
}

/** API error codes: 8 = rejected login, 12 = captcha gate; a daily cap clears by itself, so it stays plain. */
function apiFailure(data: ApiEnvelope<unknown>, action: string): Error {
  const message = data.message ?? `nitroflare ${action} failed`;
  if (data.code === 8) {
    return accountError("invalid", message);
  }
  if (data.code === 12) {
    // shortcut: the API captcha is a site-side bot gate; report it instead of solving it here.
    return new Error("nitroflare api demands a captcha");
  }
  return new Error(message);
}

async function apiGet<T>(ctx: HostContext, path: string): Promise<ApiEnvelope<T>> {
  const resp = await ctx.http.fetch(`${API_BASE}/${path}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`nitroflare api returned HTTP ${resp.status}`);
  }
  return parseJsonObject<ApiEnvelope<T>>(resp.text, "nitroflare api");
}

interface NitroFileEntry {
  readonly status?: string;
  readonly name?: string;
  readonly size?: number | string;
  readonly premiumOnly?: boolean;
  readonly password?: string | null;
}

interface NitroInfoResponse {
  readonly result?: {
    readonly files?: Readonly<Record<string, NitroFileEntry>> | readonly unknown[];
  };
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function checkPageErrors(text: string): void {
  if (/This file is available with [Pp]remium(?: key)? only/i.test(text)) {
    throw new Error("nitroflare file requires a premium account");
  }
  if (/Free downloading is not possible/i.test(text)) {
    throw new Error("download limit: retry later");
  }
  if (/You can't use free download with a VPN|To continue this download please/i.test(text)) {
    throw new Error("nitroflare free download blocked on VPN or proxy");
  }
  if (/Free download is currently unavailable due to overloading/i.test(text)) {
    throw new Error("nitroflare free download overloaded");
  }
  if (/Your ip (?:has|is) been blocked/i.test(text)) {
    throw new Error("nitroflare IP blocked");
  }
}

async function fetchFileInfo(
  ctx: HostContext,
  fileId: string,
): Promise<{ found: false } | { found: true; entry: NitroFileEntry }> {
  const resp = await ctx.http.fetch(
    `https://nitroflare.com/api/v2/getFileInfo?files=${encodeURIComponent(fileId)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`nitroflare api returned HTTP ${resp.status}`);
  }
  if (/In these moments we are upgrading the site system/i.test(resp.text)) {
    throw new Error("nitroflare is in maintenance mode");
  }
  const data = parseJsonObject<NitroInfoResponse>(resp.text, "nitroflare getFileInfo");
  const files = data.result?.files;
  if (!files || Array.isArray(files)) {
    return { found: false };
  }
  const entry = (files as Readonly<Record<string, NitroFileEntry>>)[fileId];
  if (!entry) {
    return { found: false };
  }
  if (entry.status?.toLowerCase() !== "online") {
    return { found: false };
  }
  return { found: true, entry };
}

function detectCaptcha(
  html: string,
): { provider: "hcaptcha" | "recaptcha"; siteKey: string } | null {
  const hcaptchaKey =
    /class=["'][^"']*h-captcha[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1] ??
    /data-sitekey=["']([^"']+)["'][^>]*class=["'][^"']*h-captcha[^"']*["']/i.exec(html)?.[1];
  if (hcaptchaKey) {
    return { provider: "hcaptcha", siteKey: hcaptchaKey };
  }
  const recaptchaKey =
    /class=["'][^"']*g-recaptcha[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1] ??
    /data-sitekey=["']([^"']+)["'][^>]*class=["'][^"']*g-recaptcha[^"']*["']/i.exec(html)?.[1];
  if (recaptchaKey) {
    return { provider: "recaptcha", siteKey: recaptchaKey };
  }
  return null;
}

function extractDownloadUrl(html: string): string | null {
  const anchor = /href=["'](https?:\/\/[^"']+)["'][^>]*>\s*Click here to download/i.exec(html)?.[1];
  if (anchor) {
    return decodeHtmlEntities(anchor);
  }
  const direct =
    /["'](https?:\/\/[a-z0-9\-_]+\.(?:nitroflare\.com|nitroflare\.net|nitro\.download)\/[^"']+)["']/i.exec(
      html,
    )?.[1];
  return direct ? decodeHtmlEntities(direct) : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "nitroflare",
    name: "NitroFlare",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Email + premium key through the API; only a paid, unexpired key keeps the session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const data = await apiGet<KeyInfo>(
        ctx,
        `getKeyInfo?user=${encodeURIComponent(account.username)}&premiumKey=${encodeURIComponent(account.password)}`,
      );
      if (typeof data.code === "number") {
        throw apiFailure(data, "login");
      }
      const info = data.result;
      if (!info) {
        throw new Error("nitroflare api returned no key info");
      }
      const active = info.status?.toLowerCase() === "active";
      const expiry = info.expiryDate === undefined ? "" : String(info.expiryDate);
      const premium = active && expiry.length > 0 && expiry !== "0";
      return {
        valid: true,
        premium,
        expiresAt: premium ? parseUtcDateTime(expiry) : undefined,
        trafficLeftBytes: typeof info.trafficLeft === "number" ? info.trafficLeft : undefined,
        session: premium ? account.password : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      return { state: "offline" };
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      return { state: "offline" };
    }
    const rawSize = info.entry.size;
    const parsedSize =
      typeof rawSize === "number"
        ? rawSize
        : typeof rawSize === "string"
          ? Number.parseInt(rawSize, 10)
          : undefined;
    return {
      state: "online",
      filename: info.entry.name?.trim() || fileId,
      sizeBytes: parsedSize !== undefined && Number.isFinite(parsedSize) ? parsedSize : undefined,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid nitroflare url");
    }
    if (account?.session !== undefined) {
      // Premium: the API trades user + key for a direct link, no timer and no captcha.
      const data = await apiGet<DownloadLink>(
        ctx,
        `getDownloadLink?user=${encodeURIComponent(account.username)}&premiumKey=${encodeURIComponent(account.session)}&file=${encodeURIComponent(fileId)}`,
      );
      if (typeof data.code === "number") {
        throw apiFailure(data, "download");
      }
      const direct = data.result?.url;
      if (!direct) {
        throw new Error("nitroflare api returned no download url");
      }
      return { url: direct };
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      throw new Error("file not found on nitroflare");
    }
    if (info.entry.premiumOnly === true) {
      throw new Error("nitroflare file requires a premium account");
    }
    if (info.entry.password) {
      throw new Error("nitroflare file is password protected");
    }
    const filename = info.entry.name?.trim() || fileId;

    const viewUrl = `https://nitroflare.com/view/${fileId}`;
    const viewResp = await ctx.http.fetch(viewUrl);
    if (isChallenge(viewResp)) {
      throw blockedError();
    }
    if (
      viewResp.status === 404 ||
      viewResp.status === 410 ||
      />\s*This file has been removed|>\s*File doesn't exist</i.test(viewResp.text)
    ) {
      throw new Error("file not found on nitroflare");
    }
    if (viewResp.status < 200 || viewResp.status >= 300) {
      throw new Error(`nitroflare returned HTTP ${viewResp.status}`);
    }
    checkPageErrors(viewResp.text);

    const ajaxHeaders = {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Referer: viewResp.finalUrl || viewUrl,
    };

    const cookieResp = await ctx.http.fetch("https://nitroflare.com/ajax/setCookie.php", {
      method: "POST",
      headers: ajaxHeaders,
      body: `fileId=${encodeURIComponent(fileId)}`,
    });
    if (isChallenge(cookieResp)) {
      throw blockedError();
    }

    const freeResp = await ctx.http.fetch(viewResp.finalUrl || viewUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: viewResp.finalUrl || viewUrl,
      },
      body: "goToFreePage=",
    });
    if (isChallenge(freeResp)) {
      throw blockedError();
    }
    if (freeResp.status < 200 || freeResp.status >= 300) {
      throw new Error(`nitroflare free page returned HTTP ${freeResp.status}`);
    }
    checkPageErrors(freeResp.text);

    const freePageUrl = freeResp.finalUrl || `${viewUrl}/free`;
    const timerResp = await ctx.http.fetch("https://nitroflare.com/ajax/freeDownload.php", {
      method: "POST",
      headers: {
        ...ajaxHeaders,
        Referer: freePageUrl,
      },
      body: `method=startTimer&fileId=${encodeURIComponent(fileId)}`,
    });
    if (isChallenge(timerResp)) {
      throw blockedError();
    }
    if (timerResp.status < 200 || timerResp.status >= 300) {
      throw new Error(`nitroflare startTimer returned HTTP ${timerResp.status}`);
    }
    checkPageErrors(timerResp.text);
    if (!/^\s*1\s*$/.test(timerResp.text)) {
      throw new Error("nitroflare failed to start free download timer");
    }

    const waitStr = /id=["']CountDownTimer["'][^>]*data-timer=["'](\d+)["']/i.exec(
      freeResp.text,
    )?.[1];
    if (waitStr) {
      const waitSecs = Number.parseInt(waitStr, 10);
      if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
        throw new Error("download limit: retry later");
      }
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        await ctx.wait(waitSecs);
      }
    }

    const captcha = detectCaptcha(freeResp.text);
    let fetchBody = "method=fetchDownload";
    if (captcha) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: captcha.provider,
        siteKey: captcha.siteKey,
        pageUrl: freePageUrl,
      });
      if (captcha.provider === "hcaptcha") {
        fetchBody += `&g-recaptcha-response=${encodeURIComponent(token)}&h-captcha-response=${encodeURIComponent(token)}`;
      } else {
        fetchBody += `&captcha=${encodeURIComponent(token)}&g-recaptcha-response=${encodeURIComponent(token)}`;
      }
    }

    const dlResp = await ctx.http.fetch("https://nitroflare.com/ajax/freeDownload.php", {
      method: "POST",
      headers: {
        ...ajaxHeaders,
        Referer: freePageUrl,
      },
      body: fetchBody,
    });
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`nitroflare fetchDownload returned HTTP ${dlResp.status}`);
    }
    checkPageErrors(dlResp.text);
    if (/The captcha wasn't entered correctly|You have to fill the captcha/i.test(dlResp.text)) {
      throw new Error("nitroflare captcha rejected");
    }

    const downloadUrl = extractDownloadUrl(dlResp.text);
    if (!downloadUrl) {
      throw new Error("nitroflare download url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: freePageUrl },
    };
  },
});
