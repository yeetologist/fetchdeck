import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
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

const API_BASE = "https://api.1fichier.com/v1";

const HOSTS =
  "(?:1fichier\\.com|alterupload\\.com|cjoint\\.net|desfichiers\\.net|desfichiers\\.com|dfichiers\\.com|megadl\\.fr|mesfichiers\\.org|piecejointe\\.net|pjointe\\.com|tenvoi\\.com|dl4free\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?(${HOSTS})/\\?([a-z0-9]{5,20})(?:&.*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const MAX_WAIT_SECS = 600;

function parseUrl(url: string): { host: string; fileId: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return { host: match[1].toLowerCase(), fileId: match[2] };
}

function hasLongWaitOrLimit(html: string): boolean {
  return (
    /you must wait\s+(?:at least|up to)\s+\d+\s*minutes/i.test(html) ||
    />\s*You must wait\s+\d+\s*minutes/i.test(html) ||
    />\s*Vous devez attendre encore\s+\d+\s*minutes/i.test(html) ||
    />\s*IP Locked|>\s*Will be unlocked within 1h/i.test(html) ||
    />\s*Free downloads are limited|>\s*Free download is temporarily limited/i.test(html) ||
    /all free (?:guest|download) slots are currently in use/i.test(html) ||
    /can (?:only )?download (?:only )?one file at a time/i.test(html) ||
    /must wait between downloads|already downloading (?:some|a) file/i.test(html) ||
    /You already downloaded for free more than/i.test(html) ||
    /Your requests are too fast/i.test(html)
  );
}

function extractCountdownSeconds(html: string): number | null {
  const match =
    /\b(?:var|let|const)\s+ct\s*=\s*(\d+)/i.exec(html) ??
    /(?:You must|Please)\s+wait\s+(\d+)\s*seconds?/i.exec(html);
  if (!match) {
    return null;
  }
  const secs = Number.parseInt(match[1], 10);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

async function handlePageErrorsAndWait(ctx: HostContext, html: string): Promise<void> {
  if (/>\s*File not found/i.test(html)) {
    throw new Error("file not found on 1fichier");
  }
  if (/name=["']pass["']/i.test(html)) {
    throw new Error("1fichier file is password protected");
  }
  if (
    /not possible to free unregistered users|reserved access to the subscribers|Access to this file is protected/i.test(
      html,
    )
  ) {
    throw new Error("1fichier file requires account or access permission");
  }
  if (hasLongWaitOrLimit(html)) {
    throw new Error("download limit: retry later");
  }
  const waitSecs = extractCountdownSeconds(html);
  if (waitSecs !== null) {
    if (waitSecs > MAX_WAIT_SECS) {
      throw new Error("download limit: retry later");
    }
    await ctx.wait(waitSecs);
  }
}

function extractFilename(ctx: HostContext, html: string): string | undefined {
  const cells = ctx.html.select(html, "table.premium td.normal");
  if (cells.length > 0) {
    const name = decodeHtmlEntities(cells[0].text).trim();
    if (name.length > 0) {
      return name;
    }
  }
  const match = /File\s*Name\s*:\s*<\/td>\s*<td[^>]*>([^<]+)</i.exec(html);
  return match ? decodeHtmlEntities(match[1]).trim() : undefined;
}

function extractDownloadUrl(ctx: HostContext, html: string, baseUrl: string): string | null {
  for (const anchor of ctx.html.select(html, "a[href]")) {
    const href = anchor.attrs.href?.trim();
    if (!href) {
      continue;
    }
    if (/Click here to download|Start your download/i.test(anchor.text)) {
      return resolveRelativeUrl(baseUrl, decodeHtmlEntities(href));
    }
  }
  const direct =
    /href=["'](https?:\/\/[a-z0-9_-]+\.(?:1fichier|desfichiers)\.com\/[a-z0-9]+[^"'<>]*)["']/i.exec(
      html,
    );
  return direct ? decodeHtmlEntities(direct[1]) : null;
}

interface ApiAnswer {
  readonly status?: string;
  readonly message?: string;
}

interface ApiUserInfo extends ApiAnswer {
  /** 0 = free, 1 = premium, 2 = access, 3 = gold. */
  readonly offer?: number | string;
  readonly subscription_end?: string;
}

interface ApiToken extends ApiAnswer {
  readonly url?: string;
}

/** Posts one JSON API call authenticated with the account's API key. */
async function apiPost<T extends ApiAnswer>(
  ctx: HostContext,
  path: string,
  key: string,
  body: string,
): Promise<T> {
  const resp = await ctx.http.fetch(`${API_BASE}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  let data: T | undefined;
  try {
    data = JSON.parse(resp.text) as T;
  } catch {
    data = undefined;
  }
  if (data === undefined || typeof data !== "object") {
    throw new Error(`1fichier api returned HTTP ${resp.status}`);
  }
  return data;
}

/** Only a rejected API key is `invalid`; flood control, IP locks and bans stay plain errors. */
function checkApiError(data: ApiAnswer): void {
  if (data.status?.toUpperCase() !== "KO") {
    return;
  }
  const message = data.message ?? "1fichier api error";
  if (/^(?:Not authenticated|No such user|Owner locked)\s*#\d+/i.test(message)) {
    throw accountError("invalid", message);
  }
  throw new Error(message);
}

export default defineHosterPlugin({
  manifest: {
    id: "onefichier",
    name: "1fichier",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // API-key login only (no website form): the paid API hands out direct links.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = await apiPost<ApiUserInfo>(ctx, "user/info.cgi", account.password, "");
      checkApiError(info);
      const premium = info.offer !== undefined && Number(info.offer) !== 0;
      return {
        valid: true,
        premium,
        expiresAt: premium ? parseUtcDateTime(info.subscription_end) : undefined,
        // The API key doubles as the premium marker: only paid keys may download via the API.
        session: premium ? account.password : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const contentUrl = `https://${parsed.host}/?${parsed.fileId}`;
    const resp = await ctx.http.fetch("https://1fichier.com/check_links.pl", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: "LG=en",
      },
      body: `links[]=${encodeURIComponent(contentUrl)}`,
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`1fichier check_links returned HTTP ${resp.status}`);
    }

    const line = resp.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.includes(parsed.fileId));
    if (!line) {
      return { state: "offline" };
    }
    const parts = line.split(";");
    if (parts.length === 3) {
      const sizeBytes = Number.parseInt(parts[2], 10);
      return {
        state: "online",
        filename: decodeHtmlEntities(parts[1]).trim() || parsed.fileId,
        sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : undefined,
      };
    }
    if (parts.length >= 4) {
      const status = parts[3].trim().toUpperCase();
      if (status === "NOT FOUND" || status === "BAD LINK") {
        return { state: "offline" };
      }
      if (status === "PRIVATE") {
        return { state: "online", filename: parsed.fileId };
      }
    }
    return { state: "unknown" };
  },

  async resolveDownload(ctx, url, account) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid 1fichier url");
    }
    if (account?.session !== undefined) {
      // Premium: the API trades the file for a direct link, no countdown and no captcha.
      const token = await apiPost<ApiToken>(
        ctx,
        "download/get_token.cgi",
        account.session,
        JSON.stringify({ url: `https://${parsed.host}/?${parsed.fileId}`, pass: null, no_ssl: 0 }),
      );
      checkApiError(token);
      if (!token.url) {
        throw new Error(token.message ?? "1fichier api returned no download url");
      }
      return { url: token.url };
    }

    const pageUrl = `https://${parsed.host}/?${parsed.fileId}&lg=en`;
    const resp = await ctx.http.fetch(pageUrl, {
      headers: { Cookie: "LG=en" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on 1fichier");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`1fichier returned HTTP ${resp.status}`);
    }

    const currentUrl = resp.finalUrl || pageUrl;
    await handlePageErrorsAndWait(ctx, resp.text);

    const filename = extractFilename(ctx, resp.text);
    const directOnFirst = extractDownloadUrl(ctx, resp.text, currentUrl);
    if (directOnFirst) {
      return { url: directOnFirst, filename };
    }

    const formEl = ctx.html.select(resp.text, "form")[0];
    if (!formEl) {
      throw new Error("1fichier download form not found");
    }
    const fields = collectFormFields(ctx, formEl.html);
    fields.delete("save");
    fields.set("did", "1");

    const action = formEl.attrs.action
      ? (resolveRelativeUrl(currentUrl, decodeHtmlEntities(formEl.attrs.action)) ?? currentUrl)
      : currentUrl;

    const postResp = await ctx.http.fetch(action, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: "LG=en",
        Referer: currentUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status === 404 || postResp.status === 410) {
      throw new Error("file not found on 1fichier");
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`1fichier download submit returned HTTP ${postResp.status}`);
    }

    await handlePageErrorsAndWait(ctx, postResp.text);

    const downloadUrl = extractDownloadUrl(ctx, postResp.text, postResp.finalUrl || action);
    if (!downloadUrl) {
      throw new Error("1fichier download url not found");
    }
    return {
      url: downloadUrl,
      filename: filename ?? extractFilename(ctx, postResp.text),
    };
  },
});
