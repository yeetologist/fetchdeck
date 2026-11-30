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

const URL_PATTERN = "^https?://(?:www\\.)?filestore\\.to/\\?d=([A-Za-z0-9]+)(?:&.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LOGIN_PAGE = "https://filestore.to/login";
const ACCOUNT_PAGE = "https://filestore.to/konto";
const MAX_WAIT_SECS = 600;

const OFFLINE_RE =
  />\s*Datei nicht gefunden|>\s*DIE DATEI EXISTIERT LEIDER NICHT MEHR|>\s*Datei gesperrt|Entweder wurde die Datei von unseren Servern entfernt|>\s*Für diese Datei ist eine Take Down-Meldung eingegangen/i;

const LIMIT_RE =
  /keinen freien Downloadslots|keine freien Downloadslots|Es steht aktuell kein Server zum Download zur Verfügung|Derzeit haben wir Serverprobleme/i;

function extractMeta(html: string, fid: string): { filename: string; sizeBytes?: number } {
  const rawName = /class=["']file["'][^>]*>\s*([^<]+?)\s*</i.exec(html)?.[1];
  const rawSize =
    /<small>\s*(?:Dateigröße|Filesize)\s*<\/small>\s*<div[^>]*class=["']size["'][^>]*>\s*([^<]+)</i.exec(
      html,
    )?.[1] ?? /class=["']size["'][^>]*>\s*(\d[^<]+)</i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
  };
}

function findFormWithButton(
  ctx: HostContext,
  html: string,
  buttonPattern: RegExp,
): { action: string; fields: Map<string, string> } | null {
  for (const form of ctx.html.select(html, "form")) {
    if (!buttonPattern.test(form.html)) {
      continue;
    }
    const fields = collectFormFields(ctx, form.html);
    return {
      action: form.attrs.action?.trim() || "",
      fields,
    };
  }
  return null;
}

async function submitForm(
  ctx: HostContext,
  baseUrl: string,
  form: { action: string; fields: Map<string, string> },
  session?: string,
): Promise<{ html: string; finalUrl: string }> {
  const target = form.action
    ? resolveRelativeUrl(baseUrl, decodeHtmlEntities(form.action))
    : baseUrl;
  if (!target) {
    throw new Error("invalid filestore form action");
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Referer: baseUrl,
  };
  if (session !== undefined) {
    headers.Cookie = session;
  }
  const resp = await ctx.http.fetch(target, {
    method: "POST",
    headers,
    body: encodeFormBody(form.fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    throw new Error("file not found on filestore.to");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filestore.to returned HTTP ${resp.status}`);
  }
  return {
    html: resp.text,
    finalUrl: resp.finalUrl || target,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filestore",
    name: "Filestore.to",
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
        throw new Error(`filestore.to login page returned HTTP ${page.status}`);
      }
      const form = ctx.html
        .select(page.text, "form")
        .find((element) => /name=["']Email["']/i.test(element.html));
      const rawAction = form?.attrs.action?.trim();
      const action = rawAction
        ? resolveRelativeUrl(page.finalUrl || LOGIN_PAGE, decodeHtmlEntities(rawAction))
        : undefined;
      if (!form || !action) {
        throw new Error("filestore.to login form not found");
      }
      const fields = collectFormFields(ctx, form.html);
      fields.set("Email", account.username);
      fields.set("Password", account.password);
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
        throw new Error(`filestore.to login returned HTTP ${resp.status}`);
      }
      const session = cookieHeader(resp.headers);
      const accountResp = await ctx.http.fetch(
        ACCOUNT_PAGE,
        session === undefined ? {} : { headers: { Cookie: session } },
      );
      if (isChallenge(accountResp)) {
        throw blockedError();
      }
      if (accountResp.status < 200 || accountResp.status >= 300) {
        throw new Error(`filestore.to account page returned HTTP ${accountResp.status}`);
      }
      if (!/logout/i.test(accountResp.text)) {
        // The login form coming back on the account page is a definite refusal.
        if (/name=["']Password["']/i.test(accountResp.text)) {
          throw accountError("invalid", "filestore.to rejected the login");
        }
        throw new Error("filestore.to login landed on an unknown page");
      }
      // A Premium account shows its end date here; there is no such block for free accounts.
      const premiumRaw =
        /Premium-Status\s*<\/small>\s*<div[^>]*class=["'][^"']*text-success[^"']*["'][^>]*>\s*([^<]+?)\s*Uhr/i.exec(
          accountResp.text,
        )?.[1];
      const date =
        /(\d{2})\.(\d{2})\.(\d{4})(?:\s*-\s*(\d{2}):(\d{2}))?/.exec(premiumRaw ?? "") ?? undefined;
      return {
        valid: true,
        premium: premiumRaw !== undefined,
        expiresAt: date
          ? Date.UTC(
              Number.parseInt(date[3], 10),
              Number.parseInt(date[2], 10) - 1,
              Number.parseInt(date[1], 10),
              Number.parseInt(date[4] ?? "0", 10),
              Number.parseInt(date[5] ?? "0", 10),
            )
          : undefined,
        session: premiumRaw === undefined ? undefined : session,
      };
    });
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const pageUrl = `https://filestore.to/?d=${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filestore.to returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return {
      state: "online",
      filename: meta.filename,
      sizeBytes: meta.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filestore.to url");
    }
    const session = account?.session;
    const fid = match[1];
    const pageUrl = `https://filestore.to/?d=${fid}`;
    const resp = await ctx.http.fetch(
      pageUrl,
      session === undefined ? {} : { headers: { Cookie: session } },
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on filestore.to");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filestore.to returned HTTP ${resp.status}`);
    }

    const meta = extractMeta(resp.text, fid);
    let html = resp.text;
    let currentUrl = resp.finalUrl || pageUrl;

    if (currentUrl.includes("/error/limit") || LIMIT_RE.test(html)) {
      throw new Error("filestore.to free download limit reached");
    }

    const form1 = findFormWithButton(ctx, html, />\s*Download\s*<\/button>/i);
    if (form1) {
      const next = await submitForm(ctx, currentUrl, form1, session);
      html = next.html;
      currentUrl = next.finalUrl;
    }

    const form2 = findFormWithButton(ctx, html, />\s*Download starten\s*<\/button>/i);
    if (form2) {
      // A Premium account skips the countdown.
      const waitStr = /data-wait=["'](\d+)["']/i.exec(html)?.[1];
      const waitSecs = waitStr ? Number.parseInt(waitStr, 10) : 10;
      if (session === undefined && Number.isFinite(waitSecs) && waitSecs > 0) {
        if (waitSecs > MAX_WAIT_SECS) {
          throw new Error("filestore.to wait time too long");
        }
        await ctx.wait(waitSecs);
      }
      const next = await submitForm(ctx, currentUrl, form2, session);
      html = next.html;
      currentUrl = next.finalUrl;
    }

    const rawUrl =
      /<a[^>]+href=["']([^"']+)["'][^>]*>\s*hier\s*<\/a>/i.exec(html)?.[1] ??
      /<iframe[^>]+class=["']downframe["'][^>]+src=["']([^"']+)["']/i.exec(html)?.[1];
    if (!rawUrl) {
      if (currentUrl.includes("/error/limit") || LIMIT_RE.test(html)) {
        throw new Error("filestore.to free download limit reached");
      }
      throw new Error("filestore.to download link not found");
    }
    const resolved = resolveRelativeUrl(currentUrl, decodeHtmlEntities(rawUrl));
    if (!resolved) {
      throw new Error("invalid filestore.to download link");
    }

    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: currentUrl },
    };
  },
});
