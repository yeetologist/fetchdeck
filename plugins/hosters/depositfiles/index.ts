import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  parseUtcDateTime,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://depositfiles.com/api";
const API_ERROR_INVALID_LOGIN = "LoginInvalid";
const API_ERROR_CAPTCHA_REQUIRED = "CaptchaRequired";

const HOSTS = "(?:depositfiles\\.com|depositfiles\\.org|dfiles\\.eu|dfiles\\.ru|dfiles\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}(?:/[a-z]{1,3})?/files/([A-Za-z0-9]+)/?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const DEFAULT_TURNSTILE_KEY = "0x4AAAAAABpm3gTLyzhq7c8b";
const DEFAULT_RECAPTCHA_KEY = "6LdyfgcTAAAAAArE1fk9cGyExtKfT4a12dWcViye";
const MAX_WAIT_SECS = 120;

function extractFileId(url: string): string | null {
  const match = URL_RE.exec(url);
  return match ? match[1] : null;
}

function isOfflineHtml(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return (
    /class=["']no_download_msg["']/i.test(html) ||
    /html_download_api-not_exists/i.test(html) ||
    /This file does not exist, the access to the following file is limited/i.test(html) ||
    /Zugang zur folgenden Datei ist begrenzt oder Datei wurde entfernt/i.test(html) ||
    /Entweder existiert diese Datei nicht/i.test(html)
  );
}

function checkPageErrors(html: string): void {
  if (/name=["']file_password["']/i.test(html)) {
    throw new Error("depositfiles file is password protected");
  }
  if (
    /html_download_api-temporary_unavailable|The site is temporarily unavailable for we are making some important upgrades/i.test(
      html,
    )
  ) {
    throw new Error("depositfiles temporarily unavailable");
  }
  if (
    /Leider, sind alle Slots f|but all downloading slots for your country|But currently no free download slots for/i.test(
      html,
    )
  ) {
    throw new Error("download limit: no free slots available");
  }
  if (
    /Sie haben ein Limit|You used up your limit|You have reached your download time limit|Try in \d+ (?:minutes|seconds)|Anschlusslimit|Sie haben Ihre Download Zeitfrist erreicht|You cannot download more than one file in parallel|Von Ihren IP-Addresse werden schon einige/i.test(
      html,
    )
  ) {
    throw new Error("download limit: retry later");
  }
}

function extractFilenameAndSize(
  html: string,
  fallbackId: string,
): { filename: string; sizeBytes?: number } {
  const nameMatch =
    /(?:File\s*name|Dateiname):\s*<b[^>]*title=["']([^"']+)["']/i.exec(html) ??
    /(?:File\s*name|Dateiname):\s*<b[^>]*>([^<]+)<\/b>/i.exec(html);
  const sizeMatch = />\s*(?:File\s*size|Datei\s*Gr.{1,4}sse):\s*<b>\s*([^<]+)\s*<\/b>/i.exec(html);
  let filename = nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() : fallbackId;
  const qIdx = filename.indexOf("?");
  if (qIdx > 0) {
    filename = filename.slice(0, qIdx);
  }
  return {
    filename: filename || fallbackId,
    sizeBytes: parseHumanSize(sizeMatch ? decodeHtmlEntities(sizeMatch[1]) : undefined),
  };
}

function extractDirectLink(ctx: HostContext, html: string, baseUrl: string): string | null {
  const dlAnchor = ctx.html.select(html, ".download_url a[href]")[0]?.attrs.href?.trim();
  if (dlAnchor) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(dlAnchor));
  }
  const authMatch =
    /["']((?:https?:)?\/\/(?:fileshare\d+\.[^/"']+|(?:[a-z0-9-]+\.)?dfiles\.eu)\/auth[^"']*)["']/i.exec(
      html,
    );
  if (authMatch) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(authMatch[1]));
  }
  const formAction = /<form[^>]*action=["']((?:https?:)?\/\/[^"']+)["']/i.exec(html);
  if (formAction) {
    return resolveRelativeUrl(baseUrl, decodeHtmlEntities(formAction[1]));
  }
  return null;
}

function detectCaptcha(html: string): { provider: "turnstile" | "recaptcha"; siteKey: string } {
  const turnstileKey =
    /class=["'][^"']*cf-turnstile[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1] ??
    /data-sitekey=["'](0x[A-Za-z0-9_-]+)["']/i.exec(html)?.[1];
  if (turnstileKey) {
    return { provider: "turnstile", siteKey: turnstileKey };
  }
  const recaptchaKey =
    /class=["'][^"']*g-recaptcha[^"']*["'][^>]*data-sitekey=["']([^"']+)["']/i.exec(html)?.[1] ??
    /load_recaptcha\s*\(\s*['"]([^'"]+)['"]/i.exec(html)?.[1];
  if (recaptchaKey || /g-recaptcha|load_recaptcha|check_recaptcha/i.test(html)) {
    return { provider: "recaptcha", siteKey: recaptchaKey ?? DEFAULT_RECAPTCHA_KEY };
  }
  return { provider: "turnstile", siteKey: DEFAULT_TURNSTILE_KEY };
}

interface ApiEnvelope<T> {
  readonly status?: string;
  readonly error?: string;
  readonly data?: T;
}

interface ApiLogin {
  readonly token?: string;
  /** `gold` for a paid account, otherwise `free`. */
  readonly mode?: string;
  readonly gold_expired?: string;
}

interface ApiDownload {
  readonly download_url?: string;
}

async function apiCall<T>(ctx: HostContext, path: string): Promise<ApiEnvelope<T>> {
  const resp = await ctx.http.fetch(`${API_BASE}/${path}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`depositfiles api returned HTTP ${resp.status}`);
  }
  return parseJsonObject<ApiEnvelope<T>>(resp.text, "depositfiles api");
}

function apiError(data: ApiEnvelope<unknown>, action: string): Error {
  return new Error(
    data.error ? `depositfiles ${action}: ${data.error}` : `depositfiles ${action} failed`,
  );
}

export default defineHosterPlugin({
  manifest: {
    id: "depositfiles",
    name: "DepositFiles",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Username + password through the web API; the token is kept only for Gold accounts.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const query = `user/login?login=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`;
      const data = await apiCall<ApiLogin>(ctx, query);
      if (data.error === API_ERROR_CAPTCHA_REQUIRED) {
        // shortcut: a login captcha is out of scope; wait a while before the next attempt.
        throw new Error("depositfiles login demands a captcha");
      }
      if (data.error === API_ERROR_INVALID_LOGIN) {
        throw accountError("invalid", "depositfiles rejected the login");
      }
      if (data.status?.toUpperCase() !== "OK" || !data.data) {
        throw apiError(data, "login");
      }
      const premium = data.data.mode?.toLowerCase() === "gold";
      return {
        valid: true,
        premium,
        expiresAt: premium ? parseUtcDateTime(data.data.gold_expired) : undefined,
        session: premium && data.data.token ? data.data.token : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      return { state: "offline" };
    }
    const pageUrl = `https://depositfiles.com/en/files/${fileId}`;
    const resp = await ctx.http.fetch(pageUrl, {
      headers: { Cookie: "lang_current=en" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOfflineHtml(resp.status, resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`depositfiles returned HTTP ${resp.status}`);
    }
    const { filename, sizeBytes } = extractFilenameAndSize(resp.text, fileId);
    return {
      state: "online",
      filename,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid depositfiles url");
    }
    if (account?.session !== undefined) {
      // Gold: the API hands out a direct link, no gateway, timer or captcha.
      const data = await apiCall<ApiDownload>(
        ctx,
        `download/file?token=${encodeURIComponent(account.session)}&file_id=${encodeURIComponent(fileId)}`,
      );
      if (data.status?.toUpperCase() !== "OK" || !data.data?.download_url) {
        throw apiError(data, "download");
      }
      return { url: data.data.download_url };
    }
    const pageUrl = `https://depositfiles.com/en/files/${fileId}`;
    const resp = await ctx.http.fetch(pageUrl, {
      headers: { Cookie: "lang_current=en" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (isOfflineHtml(resp.status, resp.text)) {
      throw new Error("file not found on depositfiles");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`depositfiles returned HTTP ${resp.status}`);
    }
    checkPageErrors(resp.text);

    const currentUrl = resp.finalUrl || pageUrl;
    const { filename } = extractFilenameAndSize(resp.text, fileId);

    const directOnFirst = extractDirectLink(ctx, resp.text, currentUrl);
    if (directOnFirst) {
      return { url: directOnFirst, filename };
    }

    const postResp = await ctx.http.fetch(currentUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: "lang_current=en",
        Referer: currentUrl,
      },
      body: "gateway_result=1&asm=0",
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (isOfflineHtml(postResp.status, postResp.text)) {
      throw new Error("file not found on depositfiles");
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`depositfiles gateway returned HTTP ${postResp.status}`);
    }
    checkPageErrors(postResp.text);

    const fid =
      /var\s+fid\s*=\s*['"]([^'"]+)['"]/i.exec(postResp.text)?.[1] ??
      /php\?fid=([a-z0-9A-Z]+)/i.exec(postResp.text)?.[1];
    if (!fid) {
      throw new Error("depositfiles download token not found");
    }

    const waitStr =
      /setTimeout\(\s*['"]show_url\((\d+)/i.exec(postResp.text)?.[1] ??
      /var\s+wait_time\s*=\s*(\d+)/i.exec(postResp.text)?.[1];
    if (waitStr) {
      const waitSecs = Number.parseInt(waitStr, 10);
      if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
        throw new Error("download limit: retry later");
      }
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        await ctx.wait(waitSecs);
      }
    }

    const origin =
      /^https?:\/\/[^/]+/i.exec(postResp.finalUrl || currentUrl)?.[0] ?? "https://depositfiles.com";
    const ajaxHeaders = {
      "X-Requested-With": "XMLHttpRequest",
      Accept: "*/*",
      Referer: postResp.finalUrl || currentUrl,
    };

    const prepResp = await ctx.http.fetch(
      `${origin}/get_file.php?abspeed=0&fid=${encodeURIComponent(fid)}`,
      { headers: ajaxHeaders },
    );
    if (isChallenge(prepResp)) {
      throw blockedError();
    }
    if (prepResp.status < 200 || prepResp.status >= 300) {
      throw new Error(`depositfiles get_file returned HTTP ${prepResp.status}`);
    }
    checkPageErrors(prepResp.text);

    const directAfterPrep = extractDirectLink(ctx, prepResp.text, origin);
    if (directAfterPrep) {
      return { url: directAfterPrep, filename };
    }

    const captcha = detectCaptcha(`${postResp.text}\n${prepResp.text}`);
    const token = await ctx.captcha.solve({
      kind: "token",
      provider: captcha.provider,
      siteKey: captcha.siteKey,
      pageUrl: postResp.finalUrl || currentUrl,
    });

    const query =
      captcha.provider === "turnstile"
        ? `fid=${encodeURIComponent(fid)}&g-recaptcha-response=null&cf-turnstile-response=${encodeURIComponent(token)}`
        : `fid=${encodeURIComponent(fid)}&g-recaptcha-response=${encodeURIComponent(token)}`;

    const finalResp = await ctx.http.fetch(`${origin}/get_file.php?${query}`, {
      headers: ajaxHeaders,
    });
    if (isChallenge(finalResp)) {
      throw blockedError();
    }
    if (finalResp.status < 200 || finalResp.status >= 300) {
      throw new Error(`depositfiles captcha submit returned HTTP ${finalResp.status}`);
    }
    checkPageErrors(finalResp.text);

    const downloadUrl = extractDirectLink(ctx, finalResp.text, origin);
    if (!downloadUrl) {
      throw new Error("depositfiles download url not found");
    }
    return {
      url: downloadUrl,
      filename,
      headers: { Referer: postResp.finalUrl || currentUrl },
    };
  },
});
