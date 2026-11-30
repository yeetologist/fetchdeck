import {
  collectFormFields,
  cookieHeader,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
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

const URL_PATTERN = "^https?://(?:www\\.)?uploadhaven\\.com/download/([a-f0-9]{32})(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LOGIN_PAGE = "https://uploadhaven.com/account/login";
const MAX_WAIT_SECS = 600;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** `Jan 01, 2027` (the account page's billing cycle) as epoch milliseconds. */
function parseBillingDate(raw: string | undefined): number | undefined {
  const match = raw ? /([A-Za-z]{3})[A-Za-z]* (\d{1,2}), (\d{4})/.exec(raw) : null;
  const month = match ? MONTHS[match[1].toLowerCase()] : undefined;
  return match && month !== undefined
    ? Date.UTC(Number.parseInt(match[3], 10), month, Number.parseInt(match[2], 10))
    : undefined;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function extractMetadata(html: string, fid: string): { filename: string; sizeBytes?: number } {
  const rawName =
    /File\s*:\s*([^<>"]+)<br/i.exec(html)?.[1] ??
    />\s*Download file\s*-\s*([^<>"]+?)\s*</i.exec(html)?.[1];
  const rawSize = /Size\s*:\s*([0-9.,]+\s*(?:[KMGT]?i?B))/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

async function fetchDownloadPage(
  ctx: HostContext,
  url: string,
  session?: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; fid: string }> {
  const fid = extractFileId(url);
  if (!fid) {
    return { found: false };
  }
  const pageUrl = `https://uploadhaven.com/download/${fid}`;
  const resp = await ctx.http.fetch(
    pageUrl,
    session === undefined ? {} : { headers: { Cookie: session } },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (session !== undefined && /\/account\/login/i.test(finalUrl)) {
    // A stored session the site no longer honours: log in once more instead of looping.
    throw accountError("invalid", "uploadhaven session is stale");
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    !finalUrl.toLowerCase().includes(fid.toLowerCase())
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uploadhaven returned HTTP ${resp.status}`);
  }
  return { found: true, html: resp.text, finalUrl, fid };
}

export default defineHosterPlugin({
  manifest: {
    id: "uploadhaven",
    name: "UploadHaven",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // Website form (e-mail + password); the session cookies are kept for Premium accounts only.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const page = await ctx.http.fetch(LOGIN_PAGE);
      if (isChallenge(page)) {
        throw blockedError();
      }
      if (page.status < 200 || page.status >= 300) {
        throw new Error(`uploadhaven login page returned HTTP ${page.status}`);
      }
      const form = ctx.html
        .select(page.text, "form[action]")
        .find((element) => /\/account\/login/i.test(element.attrs.action?.trim() ?? ""));
      const rawAction = form?.attrs.action?.trim();
      const action = rawAction
        ? resolveRelativeUrl(page.finalUrl || LOGIN_PAGE, decodeHtmlEntities(rawAction))
        : undefined;
      if (!form || !action) {
        throw new Error("uploadhaven login form not found");
      }
      const fields = collectFormFields(ctx, form.html);
      if (fields.has("email")) {
        fields.set("email", account.username);
      } else {
        fields.set("username", account.username);
      }
      fields.set("password", account.password);
      const resp = await ctx.http.fetch(action, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: LOGIN_PAGE,
        },
        body: encodeFormBody(fields),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`uploadhaven login returned HTTP ${resp.status}`);
      }
      if (!/\/account\/logout/i.test(resp.text)) {
        // The login form coming back is the site's only clear "credentials refused" answer.
        if (/name=["']password["']/i.test(resp.text)) {
          throw accountError("invalid", "uploadhaven rejected the login");
        }
        throw new Error("uploadhaven login landed on an unknown page");
      }
      // The account page flags Premium with a badge and the next billing cycle.
      const premium =
        /class=["']uh-badge-pro["']/i.test(resp.text) || /Next Billing Cycle/i.test(resp.text);
      const cycle = /Next Billing Cycle[\s\S]{0,160}?([A-Za-z]{3,9} \d{1,2}, \d{4})/i.exec(
        resp.text,
      )?.[1];
      return {
        valid: true,
        premium,
        expiresAt: premium ? parseBillingDate(cycle) : undefined,
        session: premium ? cookieHeader(resp.headers) : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const page = await fetchDownloadPage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(page.html, page.fid);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url, account) {
    const session = account?.session;
    const page = await fetchDownloadPage(ctx, url, session);
    if (!page.found) {
      throw new Error("file not found on uploadhaven");
    }
    const { filename } = extractMetadata(page.html, page.fid);

    const form = ctx.html.select(page.html, "form#form-join, form#form-download")[0];
    if (!form) {
      throw new Error("uploadhaven download form not found");
    }
    const fields = collectFormFields(ctx, form.html);
    const action = form.attrs.action?.trim()
      ? resolveRelativeUrl(page.finalUrl, decodeHtmlEntities(form.attrs.action.trim()))
      : page.finalUrl;
    if (!action) {
      throw new Error("invalid uploadhaven form action");
    }

    if (session === undefined) {
      // A Premium account skips the countdown.
      const waitStr =
        /var\s+seconds\s*=\s*(\d+)\s*;/i.exec(page.html)?.[1] ??
        /class=["'][^"']*download-timer-seconds[^"']*["'][^>]*>\s*(\d+)/i.exec(page.html)?.[1];
      const waitSecs = waitStr ? Number.parseInt(waitStr, 10) : 5;
      if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
        throw new Error("download limit: retry later");
      }
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        await ctx.wait(waitSecs);
      }
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: page.finalUrl,
    };
    if (session !== undefined) {
      headers.Cookie = session;
    }
    const postResp = await ctx.http.fetch(action, {
      method: "POST",
      headers,
      body: encodeFormBody(fields),
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`uploadhaven form submit returned HTTP ${postResp.status}`);
    }

    const downloadUrl =
      /downloadFile"\)\.attr\("src",\s*"(https?[^">]+)/i.exec(postResp.text)?.[1] ??
      /(https?:\/\/[A-Za-z0-9-]+\.uploadhaven\.com\/[^"]+key=[^"]+)/i.exec(postResp.text)?.[1];
    if (!downloadUrl) {
      throw new Error("uploadhaven download url not found");
    }

    return {
      url: decodeHtmlEntities(downloadUrl),
      filename,
      headers: { Referer: postResp.finalUrl || page.finalUrl },
    };
  },
});
