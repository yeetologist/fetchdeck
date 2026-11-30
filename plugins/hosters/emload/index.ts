import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import { form, loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:emload\\.(?:com|al)|wdupload\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:v2/)?file/([A-Za-z0-9_-]+)(?:/[^?#]*)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.emload.com";
const LOGIN_PAGE = `${BASE}/v2/user/login`;

const OFFLINE_RE =
  />\s*The file you are trying to download is no longer available|>\s*The file has been removed because/i;

interface FileMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

interface AccountPage {
  readonly bw?: { readonly avl?: number; readonly cons?: number };
  readonly pro?: { readonly expiry?: number };
}

interface LoginAnswer {
  readonly result?: string;
  readonly doz?: string;
  readonly message?: string;
}

/** The site keeps the signed-in user in a `userdata` cookie holding the encoded `doz` value. */
function userdataCookie(session: string): Record<string, string> {
  return { Cookie: `userdata=${encodeURIComponent(session)}` };
}

async function assertSession(ctx: HostContext, session: string): Promise<void> {
  const probe = await ctx.http.fetch(`${BASE}/v2/notifications`, {
    headers: userdataCookie(session),
  });
  if (isChallenge(probe)) {
    throw blockedError();
  }
  if (probe.status < 200 || probe.status >= 300) {
    throw new Error(`emload session check returned HTTP ${probe.status}`);
  }
  if (!/\/user\/logout/i.test(probe.text)) {
    throw accountError("invalid", "emload session is stale");
  }
}

async function fetchAccountPage(ctx: HostContext, session: string): Promise<string> {
  await assertSession(ctx, session);
  const resp = await ctx.http.fetch(`${BASE}/v2/me/`, { headers: userdataCookie(session) });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`emload account page returned HTTP ${resp.status}`);
  }
  return resp.text;
}

function describeAccount(html: string, session: string) {
  const raw = /ume = (\{.*?\}), /.exec(html)?.[1];
  if (!raw) {
    throw new Error("emload account info not found");
  }
  const info = parseJsonObject<AccountPage>(raw, "emload account info");
  const premium = info.pro !== undefined && info.pro !== null;
  const avl = info.bw?.avl;
  const cons = info.bw?.cons;
  return {
    valid: true as const,
    premium,
    expiresAt:
      premium && typeof info.pro?.expiry === "number" && info.pro.expiry > 0
        ? info.pro.expiry * 1000
        : undefined,
    trafficLeftBytes:
      premium && typeof avl === "number" && typeof cons === "number"
        ? Math.max(0, avl - cons)
        : undefined,
    // Free accounts only mirror anonymous downloads, so they keep the free web path.
    session: premium ? session : undefined,
  };
}

function extractMeta(html: string, fid: string): FileMeta {
  const rawName = /filename wordwrap"[^>]*>([^<]+)</i.exec(html)?.[1];
  const rawSize = /filesize"[^>]*>([^<]+)</i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize ? decodeHtmlEntities(rawSize) : undefined),
  };
}

function isPremiumOnly(html: string): boolean {
  const raw = /premium_only_files"\s*:\s*"([^"]*)"/i.exec(html)?.[1];
  if (!raw) {
    return false;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed !== "[]";
}

export default defineHosterPlugin({
  manifest: {
    id: "emload",
    name: "Emload",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Website form login against the JSON API; the returned `doz` value becomes the session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.session !== undefined) {
        try {
          return describeAccount(await fetchAccountPage(ctx, account.session), account.session);
        } catch (e) {
          if (!(e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]"))) {
            throw e;
          }
        }
      }
      const page = await ctx.http.fetch(LOGIN_PAGE);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`emload login page returned HTTP ${page.status}`);
      }
      if (/g-recaptcha/i.test(page.text)) {
        // shortcut: captcha logins are out of scope, sign in without one or retry later.
        throw new Error("emload login demands a captcha");
      }
      const script = await ctx.http.fetch(`${BASE}/java/mycloud.js`);
      if (script.status < 200 || script.status >= 300) {
        throw new Error(`emload login script returned HTTP ${script.status}`);
      }
      const accessToken = /app:\s*'([^']+)'/.exec(script.text)?.[1];
      if (!accessToken) {
        throw new Error("emload login token not found");
      }
      const resp = await ctx.http.fetch(`${BASE}/api/0/signmein`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
          Origin: BASE,
          Referer: LOGIN_PAGE,
        },
        body: form({
          email: account.username,
          password: account.password,
          keep: "1",
          useraccess: "",
          access_token: accessToken,
        }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const answer = parseJsonObject<LoginAnswer>(resp.text, "emload login");
      if (answer.result === undefined) {
        throw new Error(`emload login: ${answer.message ?? "unexpected answer"}`);
      }
      if (answer.result !== "ok") {
        // Only the API's explicit non-ok result is a definite credential rejection.
        throw accountError("invalid", answer.message ?? `emload login result: ${answer.result}`);
      }
      if (!answer.doz) {
        throw new Error("emload login returned no session");
      }
      return describeAccount(await fetchAccountPage(ctx, answer.doz), answer.doz);
    });
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`emload returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url, account) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid emload url");
    }
    if (account?.session !== undefined) {
      // Premium: no countdown and no captcha; the logged-in file page carries the link.
      await assertSession(ctx, account.session);
      const cookie = userdataCookie(account.session);
      const resp = await ctx.http.fetch(url, { headers: cookie });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
        throw new Error("file not found on emload");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`emload returned HTTP ${resp.status}`);
      }
      const rawLink =
        /"(https?:\/\/[^/]+\/v2\/dl[^"]+)"/i.exec(resp.text)?.[1] ??
        /href="(https?:\/\/[^"]+)"[^>]*>\s*Download Now/i.exec(resp.text)?.[1];
      if (!rawLink) {
        throw new Error("emload premium download link not found");
      }
      return {
        url: decodeHtmlEntities(rawLink),
        filename: extractMeta(resp.text, fid).filename,
      };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on emload");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`emload returned HTTP ${resp.status}`);
    }
    if (isPremiumOnly(resp.text)) {
      throw new Error("emload file requires a premium account");
    }

    const server =
      /freeaccess="(http[^"]+)"/i.exec(resp.text)?.[1] ??
      /data-srv="(http[^"]+)"/i.exec(resp.text)?.[1];
    const token =
      /freetoken="([^"]+)"/i.exec(resp.text)?.[1] ?? /data-dl="([^"]+)"/i.exec(resp.text)?.[1];
    if (!server || !token) {
      throw new Error("emload free download data not found");
    }

    const base = decodeHtmlEntities(server);
    const downloadUrl = `${base.endsWith("/") ? base : `${base}/`}download.php?accesstoken=${encodeURIComponent(
      decodeHtmlEntities(token),
    )}`;
    return {
      url: downloadUrl,
      filename: extractMeta(resp.text, fid).filename,
      headers: { Referer: url },
    };
  },
});
