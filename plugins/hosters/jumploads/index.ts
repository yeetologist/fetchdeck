import {
  decodeHtmlEntities,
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

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:jumploads\\.com|goloady\\.com)/file/([A-Za-z0-9\\-_]+)(?:/[^?#]+)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const HOST = "https://www.jumploads.com";
const NAME_RE = /filename[^"]+"[^>]*>([^<]+)<\/h2>/i;
const SIZE_RE = /filesize[^"]*"[^>]*>([^<]+)<\/h2>/i;
const DIRECT_RE = /href="((?:https?:\/\/[^/"]+)?\/dl\/[^"]+)"/i;
const SERVER_RE = /(?:freeaccess|data-srv)\s*=\s*"([^"]+)"/i;
const TOKEN_RE = /(?:freetoken|data-dl)\s*=\s*"([^"]+)"/i;

interface PageInfo {
  readonly name?: string;
  readonly sizeBytes?: number;
}

interface SignInAnswer {
  readonly error?: boolean;
  readonly message?: string;
  readonly uid?: string;
  readonly ut?: string;
  readonly ud?: string;
  readonly si?: string;
}

interface AccountPage {
  readonly bw?: { readonly avl?: number; readonly cons?: number };
  readonly pro?: { readonly expiry?: number };
}

function accountSession(answer: SignInAnswer): string | undefined {
  const keys = ["uid", "ut", "ud", "si"] as const;
  const pairs: string[] = [];
  for (const key of keys) {
    const value = answer[key];
    if (value === undefined) {
      return undefined;
    }
    pairs.push(`__${key}=${value}`);
  }
  return pairs.join("; ");
}

async function fetchDrive(ctx: HostContext, session: string): Promise<string> {
  const resp = await ctx.http.fetch(`${HOST}/drive/`, { headers: { Cookie: session } });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`jumploads drive page returned HTTP ${resp.status}`);
  }
  return resp.text;
}

function parseAccountPage(html: string): AccountPage {
  const raw = /ume = (\{.*?\}), /.exec(html)?.[1];
  if (!raw) {
    throw new Error("jumploads account info not found");
  }
  return parseJsonObject<AccountPage>(raw, "jumploads account info");
}

function accountInfo(info: AccountPage, session: string) {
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

function parseInfo(html: string): PageInfo {
  const name = NAME_RE.exec(html)?.[1];
  const size = SIZE_RE.exec(html)?.[1];
  return {
    name: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: size ? parseHumanSize(size) : undefined,
  };
}

function offlineReason(html: string): string | undefined {
  if (html.includes("The file you are trying to download is no longer available")) {
    return "file not found on jumploads";
  }
  if (html.includes("The file has been removed because of")) {
    return "file removed on jumploads";
  }
  if (html.includes("Content you have requested is Private")) {
    return "private content on jumploads";
  }
  return undefined;
}

function freeDownloadUrl(html: string): string | undefined {
  const direct = DIRECT_RE.exec(html)?.[1];
  if (direct) {
    return direct.startsWith("/") ? `https://www.jumploads.com${direct}` : direct;
  }
  const server = SERVER_RE.exec(html)?.[1];
  const token = TOKEN_RE.exec(html)?.[1];
  if (!server || !token || server === "dlsize") {
    return undefined;
  }
  return `${decodeURIComponent(server)}download.php?accesstoken=${token}`;
}

async function fetchPage(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "jumploads",
    name: "Jumploads",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // JSON sign-in; the four returned keys are replayed as the `__*` cookie session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.session !== undefined) {
        try {
          const html = await fetchDrive(ctx, account.session);
          if (/\/user\/logout/i.test(html)) {
            return accountInfo(parseAccountPage(html), account.session);
          }
          throw accountError("invalid", "jumploads session is stale");
        } catch (e) {
          if (!(e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]"))) {
            throw e;
          }
        }
      }
      const page = await ctx.http.fetch(`${HOST}/user/login`);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`jumploads login page returned HTTP ${page.status}`);
      }
      const ts = Date.now();
      // `_tm` cache-buster query is dropped: the anti-bot value is `___uctmp` in the body.
      const resp = await ctx.http.fetch(`${HOST}/app/user/signin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Origin: HOST,
          Referer: `${HOST}/user/login`,
        },
        body: JSON.stringify({
          em: account.username,
          passw: account.password,
          robo: "__",
          ___uctmp: ts,
        }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const answer = parseJsonObject<SignInAnswer>(resp.text, "jumploads login");
      if (answer.error === true) {
        throw accountError("invalid", answer.message ?? "jumploads rejected the login");
      }
      const session = accountSession(answer);
      if (!session) {
        throw new Error("jumploads login returned incomplete cookies");
      }
      const html = await fetchDrive(ctx, session);
      if (!/\/user\/logout/i.test(html)) {
        // The sign-in was accepted, so a page without logout is a site change, not a bad password.
        throw new Error("jumploads login did not establish a session");
      }
      return accountInfo(parseAccountPage(html), session);
    });
  },

  async checkOnline(ctx, url) {
    const resp = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410 || offlineReason(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`jumploads returned HTTP ${resp.status}`);
    }
    const info = parseInfo(resp.text);
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url, account) {
    if (account?.session !== undefined) {
      // Premium: the file page answers with the direct link, no countdown and no captcha.
      const drive = await fetchDrive(ctx, account.session);
      if (!/\/user\/logout/i.test(drive)) {
        // A stored session the site no longer honours: log in once more instead of looping.
        throw accountError("invalid", "jumploads session is stale");
      }
      const resp = await ctx.http.fetch(url, { headers: { Cookie: account.session } });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("file not found on jumploads");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`jumploads returned HTTP ${resp.status}`);
      }
      const reason = offlineReason(resp.text);
      if (reason) {
        throw new Error(reason);
      }
      const direct = DIRECT_RE.exec(resp.text)?.[1];
      if (!direct) {
        throw new Error("jumploads premium download link not found");
      }
      const resolved = resolveRelativeUrl(url, direct) ?? direct;
      return { url: resolved, filename: parseInfo(resp.text).name };
    }
    const resp = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on jumploads");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`jumploads returned HTTP ${resp.status}`);
    }
    const reason = offlineReason(resp.text);
    if (reason) {
      throw new Error(reason);
    }
    if (resp.text.includes('class="passwordLockedFile"')) {
      throw new Error("jumploads password protected files are unsupported");
    }
    const downloadUrl = freeDownloadUrl(resp.text);
    if (!downloadUrl) {
      throw new Error("jumploads download link not found");
    }
    const resolved = resolveRelativeUrl(url, downloadUrl);
    return { url: resolved ?? downloadUrl, filename: parseInfo(resp.text).name };
  },
});
