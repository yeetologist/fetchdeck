import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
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

const URL_PATTERN = '^https?://(?:www\\.)?data\\.hu/get/(\\d+)/([^<>"/?#]+)(?:[?#].*)?$';
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://data.hu/api.php";

interface LinkEntry {
  readonly status?: string;
  readonly filename?: string;
  readonly filesize?: string | number;
  readonly info?: string;
}

interface CheckLinksResponse {
  readonly error?: string | number;
  readonly msg?: string;
  readonly link_info?: Readonly<Record<string, LinkEntry>>;
}

interface LoginResponse {
  readonly error?: string | number;
  readonly msg?: string;
  readonly type?: string;
  readonly expiration_date?: string;
}

interface DirectLinkResponse {
  readonly error?: string | number;
  readonly msg?: string;
  readonly direct_link?: string;
}

interface CaptchaSubmitResponse {
  readonly redirect?: string;
  readonly message?: string;
}

function parseLink(url: string): { fid: string; contentUrl: string; fallbackName: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fid = match[1];
  const rawName = match[2].replace(/\.html$/i, "");
  let fallbackName = rawName;
  try {
    fallbackName = decodeURIComponent(rawName);
  } catch {
    // Keep raw segment if percent-encoding is malformed.
  }
  return {
    fid,
    contentUrl: `https://data.hu/get/${fid}/${rawName}`,
    fallbackName,
  };
}

function parseSizeField(raw: string | number | undefined): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : undefined;
  }
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  return parseHumanSize(trimmed);
}

async function checkViaApi(ctx: HostContext, contentUrl: string, fallbackName: string) {
  const resp = await ctx.http.fetch(
    `${API_BASE}?act=check_download_links&links=${encodeURIComponent(contentUrl)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`data.hu api returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<CheckLinksResponse>(resp.text, "data.hu check_download_links");
  if (data.error !== undefined && String(data.error) !== "0") {
    throw new Error(data.msg || "data.hu check_download_links failed");
  }
  const linkInfo = data.link_info;
  const info = linkInfo?.[contentUrl] ?? (linkInfo ? Object.values(linkInfo)[0] : undefined);
  if (info?.status?.toLowerCase() !== "online") {
    return { online: false as const };
  }
  const filename = info.filename?.trim() || fallbackName;
  const sizeBytes = parseSizeField(info.filesize);
  const premiumOnly = /only premium/i.test(info.info ?? "");
  return {
    online: true as const,
    filename,
    sizeBytes,
    premiumOnly,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "datahu",
    name: "Data.hu",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseLink(url) !== null;
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const url = `${API_BASE}?act=check_login_data&username=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`;
      const resp = await ctx.http.fetch(url);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`data.hu login returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<LoginResponse>(resp.text, "data.hu check_login_data");
      if (data.error !== undefined && String(data.error) !== "0") {
        const msg = data.msg?.trim() || "data.hu login failed";
        if (msg === "wrong username or password" || msg === "no premium") {
          throw accountError("invalid", msg);
        }
        throw new Error(msg);
      }
      if (data.type?.toLowerCase() !== "premium") {
        throw accountError("invalid", `unsupported account type (${data.type ?? "unknown"})`);
      }
      return {
        valid: true,
        premium: true,
        expiresAt: parseUtcDateTime(data.expiration_date),
      };
    });
  },

  async checkOnline(ctx, url) {
    const parsed = parseLink(url);
    if (!parsed) {
      throw new Error("invalid data.hu url");
    }
    const checked = await checkViaApi(ctx, parsed.contentUrl, parsed.fallbackName);
    if (!checked.online) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: checked.filename,
      sizeBytes: checked.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const parsed = parseLink(url);
    if (!parsed) {
      throw new Error("invalid data.hu url");
    }
    const checked = await checkViaApi(ctx, parsed.contentUrl, parsed.fallbackName);
    if (!checked.online) {
      throw new Error("data.hu file not found");
    }

    if (account) {
      const apiUrl = `${API_BASE}?act=get_direct_link&link=${encodeURIComponent(parsed.contentUrl)}&username=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`;
      const resp = await ctx.http.fetch(apiUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`data.hu get_direct_link returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<DirectLinkResponse>(resp.text, "data.hu get_direct_link");
      if (data.error !== undefined && String(data.error) !== "0") {
        const msg = data.msg?.trim() || "data.hu account download failed";
        if (msg === "wrong link") {
          throw new Error("data.hu wrong link");
        }
        throw accountError("invalid", msg);
      }
      const direct = data.direct_link?.trim();
      if (!direct) {
        throw new Error("data.hu direct_link missing");
      }
      return {
        url: direct,
        filename: checked.filename,
      };
    }

    if (checked.premiumOnly) {
      throw new Error("data.hu file is premium only");
    }

    const pageResp = await ctx.http.fetch(parsed.contentUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    const pageUrl = pageResp.finalUrl || parsed.contentUrl;
    if (
      pageResp.status === 404 ||
      /\/fajl-nem-letezik/i.test(pageUrl) ||
      /Az adott f[aá]jl (?:nem l[eé]tezik|m[aá]r nem el[eé]rhet[oő])\./i.test(pageResp.text)
    ) {
      throw new Error("data.hu file not found");
    }
    if (
      /class=['"]slow_dl_error_text['"]|\/only_premium\.php/i.test(pageResp.text) ||
      /\/only_premium\.php/i.test(pageUrl)
    ) {
      throw new Error("data.hu file is premium only");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`data.hu returned HTTP ${pageResp.status}`);
    }

    const captchaForm = ctx.html.select(pageResp.text, "form#captcha_form")[0];
    if (captchaForm) {
      const siteKey =
        ctx.html
          .select(captchaForm.html, ".g-recaptcha[data-sitekey]")[0]
          ?.attrs["data-sitekey"]?.trim() ??
        ctx.html
          .select(pageResp.text, ".g-recaptcha[data-sitekey]")[0]
          ?.attrs["data-sitekey"]?.trim();
      if (!siteKey) {
        throw new Error("data.hu recaptcha sitekey not found");
      }
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "recaptcha",
        siteKey,
        pageUrl,
      });
      const fields = collectFormFields(ctx, captchaForm.html);
      fields.set("g-recaptcha-response", token);
      const rawAction = captchaForm.attrs.action?.trim();
      const actionUrl =
        (rawAction ? resolveRelativeUrl(pageUrl, decodeHtmlEntities(rawAction)) : null) ?? pageUrl;

      const headers: Record<string, string> = {
        Accept: "*/*",
        "X-Requested-With": "XMLHttpRequest",
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: pageUrl,
      };
      const cookies = cookieHeader(pageResp.headers);
      if (cookies) {
        headers.Cookie = cookies;
      }

      const ajaxResp = await ctx.http.fetch(actionUrl, {
        method: "POST",
        headers,
        body: encodeFormBody(fields),
      });
      if (isChallenge(ajaxResp)) {
        throw blockedError();
      }
      if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
        throw new Error(`data.hu captcha submit returned HTTP ${ajaxResp.status}`);
      }
      const ajaxJson = parseJsonObject<CaptchaSubmitResponse>(
        ajaxResp.text,
        "data.hu captcha submit",
      );
      const redirect = ajaxJson.redirect?.trim();
      if (!redirect) {
        throw new Error(ajaxJson.message || "data.hu download redirect missing");
      }
      return {
        url: redirect,
        filename: checked.filename,
      };
    }

    const directMatch = /["'](https?:\/\/ddl\d+\.data\.hu\/get\/\d+\/\d+\/[^"']+)["']/i.exec(
      pageResp.text,
    )?.[1];
    if (!directMatch) {
      throw new Error("data.hu download link not found");
    }
    return {
      url: decodeHtmlEntities(directMatch),
      filename: checked.filename,
    };
  },
});
