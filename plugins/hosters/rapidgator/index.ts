import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  parseJsonObject,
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

const API_BASE = "https://rapidgator.net/api/v2/";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:rapidgator\\.net|rapidgator\\.asia|rg\\.to)/file/([a-z0-9]{32}|\\d+)(?:/([^/?#]+)\\.html)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface StartTimerResponse {
  readonly state?: string;
  readonly sid?: string;
}

interface GetLinkResponse {
  readonly state?: string;
  readonly code?: string;
}

interface ApiEnvelope<T> {
  readonly status?: number;
  readonly details?: string | null;
  readonly response?: T | null;
}

interface ApiLogin {
  readonly token?: string;
}

interface ApiUserInfo {
  readonly user?: {
    readonly is_premium?: boolean;
    readonly premium_end_time?: number;
    readonly traffic?: { readonly left?: number | null };
  };
}

interface ApiDownload {
  readonly download_url?: string;
}

/** API v2 answers `{"status":…,"details":…,"response":…}`; 401 is a bad password or a dead session. */
async function apiCall<T>(ctx: HostContext, path: string): Promise<T> {
  const resp = await ctx.http.fetch(`${API_BASE}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // 401 comes with a JSON body, so the body is parsed before the HTTP status is judged.
  let data: ApiEnvelope<T> | undefined;
  try {
    data = JSON.parse(resp.text) as ApiEnvelope<T>;
  } catch {
    data = undefined;
  }
  if (data?.status === 200 && data.response) {
    return data.response;
  }
  if (data?.status === 401) {
    throw accountError("invalid", data.details ?? "rapidgator rejected the login");
  }
  if (data?.details) {
    throw new Error(`rapidgator api: ${data.details}`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rapidgator api returned HTTP ${resp.status}`);
  }
  throw new Error(`rapidgator api: status ${data?.status ?? "unknown"}`);
}

function toAccountInfo(
  info: ApiUserInfo,
  token: string,
): {
  valid: true;
  premium: boolean;
  expiresAt?: number;
  trafficLeftBytes?: number;
  session?: string;
} {
  const user = info.user;
  const premium = user?.is_premium === true;
  const endSeconds = user?.premium_end_time;
  const left = user?.traffic?.left;
  return {
    valid: true,
    premium,
    // Premium runs to the end of the day of `premium_end_time`; one day is added like the site does.
    expiresAt:
      premium && typeof endSeconds === "number" && endSeconds > 0
        ? endSeconds * 1000 + 86_400_000
        : undefined,
    trafficLeftBytes: premium && typeof left === "number" && left >= 0 ? left : undefined,
    // Free and expired accounts keep the free web path, so no token is stored for them.
    session: premium ? token : undefined,
  };
}

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
  readonly html: string;
  readonly finalUrl: string;
}

function parseUrl(url: string): { fileId: string; fallbackName: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fileId = match[1];
  const slugName = match[2] ? decodeURIComponent(match[2]) : fileId;
  return { fileId, fallbackName: slugName };
}

function isOfflineHtml(status: number, finalUrl: string, html: string, fileId: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  if (/>\s*404 File not found/i.test(html)) {
    return true;
  }
  if (
    finalUrl &&
    !finalUrl.includes(fileId) &&
    !/\/site\/PleaseLogin|\/subscription\/create/i.test(finalUrl)
  ) {
    return true;
  }
  return false;
}

function checkFreeBlockers(html: string, finalUrl: string): void {
  if (
    /This file can be downloaded by premium only/i.test(html) ||
    /You can download files up to [0-9.]+\s*(?:MB|GB) in free mode/i.test(html) ||
    /\/wallet\/BuyFile\/id\/|\/site\/PleaseLogin|\/subscription\/create/i.test(html + finalUrl)
  ) {
    throw new Error("rapidgator file is premium only");
  }
  if (
    /Delay between downloads must be not less than \d+ min/i.test(html) ||
    /You have reached your (?:hourly|daily) downloads? limit/i.test(html) ||
    /You can`t download more than 1 file at a time in free mode/i.test(html)
  ) {
    throw new Error("rapidgator free download limit reached");
  }
}

async function fetchFilePage(
  ctx: HostContext,
  fileId: string,
  fallbackName: string,
): Promise<{ found: false } | { found: true; meta: PageMeta }> {
  const pageUrl = `https://rapidgator.net/file/${fileId}`;
  const resp = await ctx.http.fetch(pageUrl, {
    headers: { Cookie: "lang=en" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOfflineHtml(resp.status, resp.finalUrl, resp.text, fileId)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rapidgator returned HTTP ${resp.status}`);
  }

  const nameMatch =
    /Downloading\s*:\s*<\/strong>\s*<a[^>]*>([^<>"]+)</i.exec(resp.text) ??
    /<title>\s*Download file\s+([^<>"]+)<\/title>/i.exec(resp.text);
  const sizeMatch = /File size:\s*<strong>([^<>"]+)<\/strong>/i.exec(resp.text);
  const filename = nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() : fallbackName;
  const sizeBytes = parseHumanSize(sizeMatch?.[1]);

  return {
    found: true,
    meta: {
      filename,
      sizeBytes,
      html: resp.text,
      finalUrl: resp.finalUrl || pageUrl,
    },
  };
}

function extractDownloadUrl(html: string): string | undefined {
  return (
    /'(https?:\/\/[A-Za-z0-9\-_]+\.[^/]+\/\/\?r=download\/index&session_id=[A-Za-z0-9]+)'/i.exec(
      html,
    )?.[1] ??
    /location\.href\s*=\s*'(https?:\/\/[^']+)'/i.exec(html)?.[1] ??
    /(https?:\/\/[^/"']+\/download\/[^<>"']+)/i.exec(html)?.[1]
  );
}

async function solveCaptchaPage(
  ctx: HostContext,
  captchaHtml: string,
  captchaUrl: string,
): Promise<string> {
  const formEl = ctx.html.select(captchaHtml, "form#captchaform")[0];
  if (!formEl) {
    return captchaHtml;
  }

  const fields = collectFormFields(ctx, formEl.html);
  const turnstileKey =
    ctx.html.select(captchaHtml, ".cf-turnstile[data-sitekey]")[0]?.attrs["data-sitekey"] ??
    /cf-turnstile[^>]+data-sitekey=["']([^"']+)["']/i.exec(captchaHtml)?.[1];
  const recaptchaKey =
    ctx.html.select(captchaHtml, ".g-recaptcha[data-sitekey]")[0]?.attrs["data-sitekey"] ??
    /g-recaptcha[^>]+data-sitekey=["']([^"']+)["']/i.exec(captchaHtml)?.[1];

  let token: string;
  if (turnstileKey) {
    token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey: turnstileKey,
      pageUrl: captchaUrl,
    });
  } else if (recaptchaKey) {
    token = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey: recaptchaKey,
      pageUrl: captchaUrl,
    });
  } else {
    throw new Error("rapidgator presented an unsupported captcha");
  }

  fields.set("DownloadCaptchaForm[verifyCode]", token);
  fields.set("g-recaptcha-response", token);

  const action = formEl.attrs.action
    ? (resolveRelativeUrl(captchaUrl, decodeHtmlEntities(formEl.attrs.action)) ?? captchaUrl)
    : captchaUrl;

  const submitResp = await ctx.http.fetch(action, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: captchaUrl,
    },
    body: encodeFormBody(fields),
  });
  if (isChallenge(submitResp)) {
    throw blockedError();
  }
  if (submitResp.status < 200 || submitResp.status >= 300) {
    throw new Error(`rapidgator captcha submit returned HTTP ${submitResp.status}`);
  }
  if (
    /The verification code is incorrect|Please fix the following input errors/i.test(
      submitResp.text,
    )
  ) {
    throw new Error("rapidgator rejected captcha solution");
  }
  return submitResp.text;
}

export default defineHosterPlugin({
  manifest: {
    id: "rapidgator",
    name: "RapidGator",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // API-only login: the username and password trade for a session token, which is kept while paid.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.session !== undefined) {
        try {
          const info = await apiCall<ApiUserInfo>(
            ctx,
            `user/info?token=${encodeURIComponent(account.session)}`,
          );
          return toAccountInfo(info, account.session);
        } catch (e) {
          if (!(e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]"))) {
            throw e;
          }
        }
      }
      const login = await apiCall<ApiLogin>(
        ctx,
        `user/login?login=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`,
      );
      if (!login.token) {
        throw new Error("rapidgator login returned no token");
      }
      const info = await apiCall<ApiUserInfo>(
        ctx,
        `user/info?token=${encodeURIComponent(login.token)}`,
      );
      return toAccountInfo(info, login.token);
    });
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const result = await fetchFilePage(ctx, parsed.fileId, parsed.fallbackName);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.meta.filename,
      sizeBytes: result.meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid rapidgator url");
    }
    if (account?.session !== undefined) {
      // Premium: the API hands out a direct link, no timer and no captcha.
      const download = await apiCall<ApiDownload>(
        ctx,
        `file/download?token=${encodeURIComponent(account.session)}&file_id=${encodeURIComponent(parsed.fileId)}`,
      );
      if (!download.download_url) {
        throw new Error("rapidgator api returned no download url");
      }
      const filename = parsed.fallbackName === parsed.fileId ? undefined : parsed.fallbackName;
      return { url: download.download_url, filename };
    }

    const result = await fetchFilePage(ctx, parsed.fileId, parsed.fallbackName);
    if (!result.found) {
      throw new Error("file not found on rapidgator");
    }

    const { html, finalUrl, filename } = result.meta;
    const startTimerPath = /var\s+startTimerUrl\s*=\s*'([^']+)'/i.exec(html)?.[1];
    const fid = /var\s+fid\s*=\s*(\d+)/i.exec(html)?.[1];
    const secsStr = /var\s+secs\s*=\s*(\d+)/i.exec(html)?.[1];
    if (!startTimerPath || !fid || !secsStr) {
      checkFreeBlockers(html, finalUrl);
      throw new Error("rapidgator free download parameters not found");
    }

    const timerUrl = resolveRelativeUrl(finalUrl, `${startTimerPath}?fid=${fid}`);
    if (!timerUrl) {
      throw new Error("invalid rapidgator timer url");
    }
    const timerResp = await ctx.http.fetch(timerUrl, {
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/javascript, */*; q=0.01",
        Referer: finalUrl,
      },
    });
    if (isChallenge(timerResp)) {
      throw blockedError();
    }
    const timerData = parseJsonObject<StartTimerResponse>(timerResp.text, "rapidgator startTimer");
    if (timerData.state?.toLowerCase() !== "started" || !timerData.sid) {
      throw new Error(`rapidgator timer did not start: ${timerData.state ?? "unknown"}`);
    }

    const waitSeconds = Number.parseInt(secsStr, 10);
    if (Number.isFinite(waitSeconds) && waitSeconds > 0) {
      await ctx.wait(Math.min(waitSeconds, 600));
    }

    const getLinkUrl = `https://rapidgator.net/download/AjaxGetDownloadLink?sid=${encodeURIComponent(timerData.sid)}`;
    const linkResp = await ctx.http.fetch(getLinkUrl, {
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/javascript, */*; q=0.01",
        Referer: finalUrl,
      },
    });
    if (isChallenge(linkResp)) {
      throw blockedError();
    }
    const linkData = parseJsonObject<GetLinkResponse>(linkResp.text, "rapidgator getLink");
    if (linkData.state?.toLowerCase() !== "done") {
      throw new Error(`rapidgator download link not ready: ${linkData.state ?? "unknown"}`);
    }

    const captchaUrl = "https://rapidgator.net/download/captcha";
    const captchaResp = await ctx.http.fetch(captchaUrl, {
      headers: { Referer: finalUrl },
    });
    if (isChallenge(captchaResp)) {
      throw blockedError();
    }
    if (captchaResp.status < 200 || captchaResp.status >= 300) {
      throw new Error(`rapidgator captcha page returned HTTP ${captchaResp.status}`);
    }
    checkFreeBlockers(captchaResp.text, captchaResp.finalUrl || captchaUrl);

    const postCaptchaHtml = await solveCaptchaPage(
      ctx,
      captchaResp.text,
      captchaResp.finalUrl || captchaUrl,
    );
    const downloadUrl = extractDownloadUrl(postCaptchaHtml);
    if (!downloadUrl) {
      checkFreeBlockers(postCaptchaHtml, captchaUrl);
      throw new Error("rapidgator download url not found");
    }

    return {
      url: downloadUrl,
      filename,
    };
  },
});
