import { apiError, type ErrorCodes, form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
} from "../../sdk/index.ts";

const BASE = "https://linksvip.net";
// Their default-UA block answers a JSON login error instead of the account page.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

// `/login/` answers `{"status":"0","message":...}` for rejected credentials; nothing else is a code.
const CODES: ErrorCodes<string> = { invalid: ["0"], hostDown: [], quota: [] };

const COOKIE_ATTRIBUTES = new Set([
  "path",
  "expires",
  "max-age",
  "domain",
  "samesite",
  "secure",
  "httponly",
  "priority",
]);

interface Reply {
  status?: string;
  message?: string;
  linkvip?: string;
}

function call(
  ctx: HostContext,
  path: string,
  cookie?: string,
  body?: string,
): Promise<HttpResponse> {
  const headers: Record<string, string> = {
    "User-Agent": UA,
    "X-Requested-With": "XMLHttpRequest",
  };
  if (cookie !== undefined) {
    headers.Cookie = cookie;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
  }
  return ctx.http.fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  });
}

/** `name=value` pairs from every `set-cookie` header, without the attributes. */
function cookies(resp: HttpResponse): string[] {
  const raw = Object.entries(resp.headers).find(([key]) => key.toLowerCase() === "set-cookie")?.[1];
  if (raw === undefined) {
    return [];
  }
  const out: string[] = [];
  const pair = /(?:^|,\s*|;\s*)([A-Za-z0-9_-]+)=([^;,]*)/g;
  let match = pair.exec(raw);
  while (match !== null) {
    if (!COOKIE_ATTRIBUTES.has(match[1].toLowerCase())) {
      out.push(`${match[1]}=${match[2]}`);
    }
    match = pair.exec(raw);
  }
  return out;
}

function loggedIn(resp: HttpResponse): boolean {
  return resp.text.includes("/login/logout.php");
}

async function freshLogin(
  ctx: HostContext,
  account: { username: string; password: string },
): Promise<string> {
  const resp = await call(
    ctx,
    "/login/",
    undefined,
    form({ auto_login: "checked", u: account.username, p: account.password }),
  );
  const body = parseJson<Reply>(resp.text);
  if (body?.status !== "1") {
    throw apiError(CODES, body?.status, `linksvip: ${body?.message ?? `HTTP ${resp.status}`}`);
  }
  const first = cookies(resp);
  const done = await call(ctx, "/login/logined.php", first.join("; ") || undefined);
  if (!loggedIn(done)) {
    throw accountError("invalid", "linksvip: login was not accepted");
  }
  const all = [...new Set([...first, ...cookies(done)])];
  if (all.length === 0) {
    throw new Error("linksvip: login set no cookies");
  }
  return all.join("; ");
}

/** `dd/MM/yyyy hh:mm AM|PM`, read as UTC+7 (the site's timezone). */
function expiresAt(text: string): number | undefined {
  const m = /Hạn dùng <span [^>]*?>(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}) (AM|PM)<\/span>/.exec(
    text,
  );
  if (m === null) {
    return undefined;
  }
  const hour = (Number(m[4]) % 12) + (m[6].toUpperCase() === "PM" ? 12 : 0);
  return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), hour - 7, Number(m[5]));
}

/**
 * Rows of /host-support.html: FREE, VIP and PRE columns, the account's tier decides the column.
 * shortcut: only down.gif rows are dropped; a down host without one is parked on its first resolve.
 */
function hostsFrom(html: string, column: number): string[] {
  const out = new Set<string>();
  for (const row of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const domain = /<strong>\s*([^<>]+?)\s*<\/strong>/i.exec(row)?.[1]?.trim().toLowerCase();
    if (domain === undefined || !domain.includes(".") || row.includes("down.gif")) {
      continue;
    }
    const cell = (row.match(/<td>\s*<center>[\s\S]*?<\/center>\s*<\/td>/gi) ?? [])[column];
    if (cell !== undefined && (cell.includes("policy_02") || cell.includes("Limited"))) {
      out.add(domain);
    }
  }
  return [...out];
}

async function readAccount(ctx: HostContext, cookie: string) {
  const home = await call(ctx, "/", cookie);
  if (!loggedIn(home)) {
    throw accountError("invalid", "linksvip: stored session was rejected");
  }
  const column = /class="badge[^"]*"[^>]*>[^<]*Premium[^<]*<\/span>/i.test(home.text)
    ? 2
    : /class="badge[^"]*"[^>]*>[^<]*VIP[^<]*<\/span>/i.test(home.text)
      ? 1
      : 0;
  const support = await call(ctx, "/host-support.html", cookie);
  return {
    premium: column > 0,
    expiresAt: expiresAt(home.text),
    hosts: hostsFrom(support.text, column),
  };
}

async function getLink(ctx: HostContext, url: string, cookie: string): Promise<Reply> {
  const resp = await call(
    ctx,
    "/GetLinkFs",
    cookie,
    form({ pass: "undefined", hash: "undefined", captcha: "", link: url }),
  );
  return parseJson<Reply>(resp.text) ?? {};
}

export default defineMultihostPlugin({
  manifest: {
    id: "linksvip",
    name: "Links VIP",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The username is the e-mail; the login only sets cookies, kept as the sealed session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      let cookie = account.session;
      let info: Awaited<ReturnType<typeof readAccount>> | undefined;
      if (cookie !== undefined) {
        try {
          info = await readAccount(ctx, cookie);
        } catch (e) {
          if (!(e instanceof Error) || !e.message.startsWith("[fetchdeck-account:invalid]")) {
            throw e;
          }
        }
      }
      if (info === undefined) {
        cookie = await freshLogin(ctx, account);
        info = await readAccount(ctx, cookie);
      }
      return {
        valid: true,
        premium: info.premium,
        expiresAt: info.expiresAt,
        session: cookie,
        hosts: info.hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    let cookie = account.session ?? (await freshLogin(ctx, account));
    let data = await getLink(ctx, url, cookie);
    if (!data.linkvip && account.session !== undefined) {
      cookie = await freshLogin(ctx, account);
      data = await getLink(ctx, url, cookie);
    }
    if (!data.linkvip) {
      throw new Error("linksvip: no download link in response");
    }
    return { url: data.linkvip };
  },
});
