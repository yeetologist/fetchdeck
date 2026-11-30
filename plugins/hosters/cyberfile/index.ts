import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import { loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import { createYetiShareHoster, extractDownloadUrl } from "../../lib/yetishare.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const LOGIN_PAGE = "https://cyberfile.me/login";
const ACCOUNT_TYPE_RE = /Account\s*Type\s*:?\s*(?:<[^>]*>\s*)*([^<]{3,})\s*</i;
const EXPIRE_RE =
  /Reverts\s*To\s*Free\s*Account\s*:?\s*<\/[^>]*>\s*<[^>]*>\s*(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/i;
const FID_RE = /^https?:\/\/(?:www\.)?cyberfile\.(?:me|su)\/([A-Za-z0-9]+)/i;
const OFFLINE_RE = /\b(?:File not found|File has been removed|File is not publicly available)\b/i;

const base = createYetiShareHoster({
  id: "cyberfile",
  name: "CyberFile",
  version: "0.1.1",
  sites: [{ host: "cyberfile.me", aliases: ["cyberfile.su"], name: "CyberFile" }],
  urlPatterns: [
    "^https?://(?:www\\.)?cyberfile\\.(?:me|su)/([A-Za-z0-9]+)(?:/([^/?#]+))?(?:[?#].*)?$",
  ],
});

async function fetchAccountPage(ctx: HostContext, session: string): Promise<string> {
  const resp = await ctx.http.fetch("https://cyberfile.me/upgrade", {
    headers: { Cookie: session },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cyberfile account page returned HTTP ${resp.status}`);
  }
  return resp.text;
}

export default defineHosterPlugin({
  ...base,

  // Website form login (`/login`); the session cookies are kept for Premium accounts only.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const page = await ctx.http.fetch(LOGIN_PAGE);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`cyberfile login page returned HTTP ${page.status}`);
      }
      const form = ctx.html
        .select(page.text, "form")
        .find((element) => /name=["']loginPassword["']/i.test(element.html));
      const rawAction = form?.attrs.action?.trim();
      const action = rawAction
        ? resolveRelativeUrl(page.finalUrl || LOGIN_PAGE, decodeHtmlEntities(rawAction))
        : undefined;
      if (!form || !action) {
        throw new Error("cyberfile login form not found");
      }
      if (/g-recaptcha|data-sitekey/i.test(form.html)) {
        // shortcut: a login captcha is out of scope; retry later or paste a session.
        throw new Error("cyberfile login demands a captcha");
      }
      const fields = collectFormFields(ctx, form.html);
      fields.set("loginUsername", account.username);
      fields.set("loginPassword", account.password);
      if (!fields.has("submitme")) {
        fields.set("submitme", "1");
      }
      const resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
          Accept: "application/json",
          Referer: LOGIN_PAGE,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`cyberfile login returned HTTP ${resp.status}`);
      }
      const data = parseJson<{ login_status?: string; error?: string }>(resp.text);
      if (!data) {
        throw new Error("cyberfile login returned invalid JSON");
      }
      if (data.login_status?.toLowerCase() !== "success") {
        // Only its explicit `invalid` status is a definite credential rejection.
        if (data.login_status?.toLowerCase() === "invalid") {
          throw accountError("invalid", "cyberfile rejected the login");
        }
        throw new Error(data.error ?? `cyberfile login status: ${data.login_status ?? "unknown"}`);
      }
      const session = cookieHeader(resp.headers);
      if (session === undefined) {
        throw new Error("cyberfile login returned no session cookies");
      }
      const accountHtml = await fetchAccountPage(ctx, session);
      const typeRaw = ACCOUNT_TYPE_RE.exec(accountHtml)?.[1];
      const premium = /premium|paid user/i.test(typeRaw ?? "");
      const expire = EXPIRE_RE.exec(accountHtml);
      return {
        valid: true,
        premium,
        expiresAt: expire
          ? Date.UTC(
              Number.parseInt(expire[3], 10),
              Number.parseInt(expire[2], 10) - 1,
              Number.parseInt(expire[1], 10),
              Number.parseInt(expire[4], 10),
              Number.parseInt(expire[5], 10),
              Number.parseInt(expire[6], 10),
            )
          : undefined,
        session: premium ? session : undefined,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const fid = FID_RE.exec(url)?.[1];
    const session = account?.session;
    if (session === undefined || !fid) {
      return base.resolveDownload(ctx, url, account);
    }
    // Premium: the file page itself hands out a tokenised link, no timer and no captcha.
    const origin = /^(https?:\/\/[^/]+)/i.exec(url)?.[1] ?? "https://cyberfile.me";
    const pageUrl = `${origin}/${fid}`;
    const resp = await ctx.http.fetch(pageUrl, { headers: { Cookie: session } });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (/form_login|name=["']loginPassword["']/i.test(resp.text)) {
      // A stored session the site no longer honours: log in once more instead of looping.
      throw accountError("invalid", "cyberfile session is stale");
    }
    if (resp.status === 404 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on cyberfile");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`cyberfile returned HTTP ${resp.status}`);
    }
    const internalId = /showFileInformation\(\s*(\d+)\s*\)/i.exec(resp.text)?.[1];
    const downloadUrl = extractDownloadUrl(origin, resp.text, internalId);
    if (downloadUrl) {
      return { url: downloadUrl, headers: { Referer: pageUrl } };
    }
    if (internalId) {
      return {
        url: `${origin}/account/direct_download/${internalId}`,
        headers: { Referer: pageUrl },
      };
    }
    throw new Error("cyberfile download link not found");
  },
});
