import { collectFormFields, encodeFormBody, headerValue } from "../../lib/common.ts";
import { form, loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const BASE = "https://www.contasturbo.com";

function extractCookies(headers: Readonly<Record<string, string>>): string | undefined {
  const raw = headerValue(headers, "set-cookie");
  if (!raw) {
    return undefined;
  }
  const pairs: string[] = [];
  for (const part of raw.split(/,\s*(?=[^;=]+=)/)) {
    const pair = part.split(";")[0].trim();
    const eq = pair.indexOf("=");
    if (eq <= 0) {
      continue;
    }
    const val = pair.slice(eq + 1).trim();
    if (val.length === 0 || val.toLowerCase() === "deleted") {
      continue;
    }
    pairs.push(pair);
  }
  return pairs.length > 0 ? pairs.join("; ") : undefined;
}

function hasAuthCookies(cookieStr: string | undefined): boolean {
  if (!cookieStr) {
    return false;
  }
  return /\bct_auth=[^;\s]+/i.test(cookieStr) && /\bct_user=[^;\s]+/i.test(cookieStr);
}

function isSessionRejected(resp: HttpResponse): boolean {
  const setCookie = headerValue(resp.headers, "set-cookie") ?? "";
  if (/\bct_user=deleted\b/i.test(setCookie)) {
    return true;
  }
  if (/\/login\/?$/i.test(resp.finalUrl)) {
    return true;
  }
  return /<form[^>]+action=["'][^"']*\/login/i.test(resp.text);
}

function parseHosts(html: string): string[] {
  const out = new Set<string>();
  const re = /class=["']logo_servers["'][^>]*>\s*<div[^>]*>\s*<span>([^<>"]+)<\/span>/gi;
  for (let m = re.exec(html); m !== null; m = re.exec(html)) {
    const host = m[1].trim().toLowerCase();
    if (host.includes(".")) {
      out.add(host);
    }
  }
  return [...out];
}

async function freshLogin(
  ctx: HostContext,
  account: { readonly username: string; readonly password: string },
): Promise<string> {
  const pageResp = await ctx.http.fetch(`${BASE}/login/`);
  if (isChallenge(pageResp)) {
    throw blockedError();
  }
  const formEl = ctx.html
    .select(pageResp.text, "form")
    .find((el) => /login/i.test(el.attrs.action ?? "") || /name=["']email["']/i.test(el.html));
  const fields = formEl ? collectFormFields(ctx, formEl.html) : new Map<string, string>();
  fields.set("email", account.username);
  fields.set("password", account.password);
  fields.set("remember", "1");

  const resp = await ctx.http.fetch(`${BASE}/login/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: `${BASE}/login/`,
    },
    body: encodeFormBody(fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const cookies = extractCookies(resp.headers);
  if (!hasAuthCookies(cookies)) {
    throw accountError("invalid", "contasturbo: invalid email or password");
  }
  return cookies as string;
}

async function readAccount(ctx: HostContext, cookies: string) {
  const resp = await ctx.http.fetch(`${BASE}/gerador/`, {
    headers: { Cookie: cookies },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isSessionRejected(resp)) {
    throw accountError("invalid", "contasturbo: stored session rejected");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`contasturbo account check returned HTTP ${resp.status}`);
  }

  const expiryMatch = /Premium válida por (\d+) dias(?: e (\d+) horas)?/i.exec(resp.text);
  let premium = false;
  let expiresAt: number | undefined;
  let trafficLeftBytes: number | undefined;
  if (expiryMatch) {
    premium = true;
    const days = Number.parseInt(expiryMatch[1], 10);
    const hours = expiryMatch[2] ? Number.parseInt(expiryMatch[2], 10) : 0;
    expiresAt = Date.now() + (days * 24 + hours) * 3_600_000;
  } else {
    trafficLeftBytes = 0;
  }

  return {
    premium,
    expiresAt,
    trafficLeftBytes,
    hosts: parseHosts(resp.text),
  };
}

async function requestUnlock(
  ctx: HostContext,
  url: string,
  cookies: string,
): Promise<{ readonly rejected: boolean; readonly status: number; readonly dlUrl?: string }> {
  const resp = await ctx.http.fetch(`${BASE}/api/ext/linkRequest/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookies,
    },
    body: form({ links: url }),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 401 || isSessionRejected(resp)) {
    return { rejected: true, status: resp.status };
  }
  const dlUrl =
    /"(https?:\/\/cdn\.contasturbo\.com\/dl\/[^<>"]*)"/i.exec(resp.text)?.[1] ??
    /"(https?:\/\/[^"'\s<>]+\/dl\/[^"'\s<>]+)"/i.exec(resp.text)?.[1];
  return { rejected: false, status: resp.status, dlUrl };
}

export default defineMultihostPlugin({
  manifest: {
    id: "contasturbo",
    name: "ContasTurbo",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      let cookies = hasAuthCookies(account.session) ? account.session : undefined;
      let info: Awaited<ReturnType<typeof readAccount>> | undefined;
      if (cookies !== undefined) {
        try {
          info = await readAccount(ctx, cookies);
        } catch (e) {
          if (!(e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]"))) {
            throw e;
          }
          cookies = undefined;
        }
      }
      if (info === undefined || cookies === undefined) {
        cookies = await freshLogin(ctx, account);
        info = await readAccount(ctx, cookies);
      }
      return {
        valid: true,
        premium: info.premium,
        expiresAt: info.expiresAt,
        trafficLeftBytes: info.trafficLeftBytes,
        session: info.premium ? cookies : undefined,
        hosts: info.hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    let cookies = hasAuthCookies(account.session)
      ? (account.session as string)
      : await freshLogin(ctx, account);
    let res = await requestUnlock(ctx, url, cookies);

    if (res.rejected && account.session !== undefined) {
      cookies = await freshLogin(ctx, account);
      res = await requestUnlock(ctx, url, cookies);
    }
    if (res.rejected) {
      throw accountError("invalid", "contasturbo: session rejected");
    }
    if (!res.dlUrl) {
      throw new Error(`contasturbo: no download link (HTTP ${res.status})`);
    }
    return { url: res.dlUrl };
  },
});
