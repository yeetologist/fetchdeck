import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import {
  type AccountCredentials,
  accountError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
} from "../../sdk/index.ts";

const API = "https://www.esoubory.cz/api";

// `error` strings from the API: bad email/token → invalid, an empty credit balance → quota.
// `invalid-file-url` covers dead or unsupported links, so it stays a plain error (no host-down code).
const CODES: ErrorCodes<string> = {
  invalid: ["invalid-email", "invalid-api-access"],
  hostDown: [],
  quota: ["not-enough-credits"],
};

interface Reply<T> {
  error?: string;
  data?: T;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Reply<T>>(resp.text);
  if (body !== undefined && !body.error) {
    return (body.data ?? {}) as T;
  }
  const error = body?.error;
  throw apiError(CODES, error, `esoubory: ${error || `HTTP ${resp.status}`}`);
}

interface AccountData {
  credit?: number;
  last_login?: string | null;
}

/** A token is valid only when `last_login` is set; a stale one answers `credit: 0` with no login. */
function readAccount(resp: HttpResponse): AccountData | undefined {
  const body = parseJson<Reply<AccountData>>(resp.text);
  if (body !== undefined && !body.error && body.data?.last_login) {
    return body.data;
  }
  return undefined;
}

/** The login response carries only a token; the account data comes from `/accountinfo`. */
async function loginToken(
  ctx: HostContext,
  account: AccountCredentials,
): Promise<{ token: string; account: AccountData }> {
  const data = check<{ token?: string }>(
    await apiFetch(
      ctx,
      `${API}/login?email=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`,
    ),
  );
  if (!data.token) {
    throw new Error("esoubory: no token in login response");
  }
  const info = readAccount(
    await apiFetch(ctx, `${API}/accountinfo?token=${encodeURIComponent(data.token)}`),
  );
  if (info === undefined) {
    throw accountError("invalid", "esoubory: fresh token was rejected");
  }
  return { token: data.token, account: info };
}

function domains(list: string): string[] {
  const out = new Set<string>();
  for (const entry of list.split(";")) {
    const host = entry
      .trim()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      ?.toLowerCase()
      .replace(/^www\./, "");
    if (host?.includes(".")) {
      out.add(host);
    }
  }
  return [...out];
}

export default defineMultihostPlugin({
  manifest: {
    id: "esoubory",
    name: "eSoubory",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The username is the e-mail address; the API trades it for a token that is kept as the session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      let token = account.session;
      let info =
        token === undefined
          ? undefined
          : readAccount(
              await apiFetch(ctx, `${API}/accountinfo?token=${encodeURIComponent(token)}`),
            );
      if (info === undefined) {
        const fresh = await loginToken(ctx, account);
        token = fresh.token;
        info = fresh.account;
      }
      const list = check<{ list?: string }>(await apiFetch(ctx, `${API}/list`));
      const credit = info.credit ?? 0;
      return {
        valid: true,
        premium: credit > 0,
        trafficLeftBytes: credit * 1024 * 1024,
        session: token,
        hosts: domains(list.list ?? ""),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    let token = account.session;
    if (token === undefined) {
      const fresh = await loginToken(ctx, account);
      token = fresh.token;
    }
    const data = check<{ link?: string }>(
      await apiFetch(
        ctx,
        `${API}/filelink?token=${encodeURIComponent(token)}&url=${encodeURIComponent(url)}`,
      ),
    );
    if (!data.link) {
      throw new Error("esoubory: no download link in response");
    }
    return { url: data.link };
  },
});
