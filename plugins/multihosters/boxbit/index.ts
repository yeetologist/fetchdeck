import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import {
  type AccountCredentials,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
} from "../../sdk/index.ts";

const API = "https://api.boxbit.app";
// Both routes embed the user's subscription in the answer.
const WITH = "?with[]=subscription&with[]=current_subscription_filehosts";

// Codes from boxbit.readme.io: 401 is a rejected token/password; the rest are per-filehost.
const CODES: ErrorCodes<string> = {
  // No active paid subscription means the account cannot fetch anything.
  invalid: ["UNAUTHENTICATED", "subscription_not_active"],
  hostDown: [
    "unsupported_filehost",
    "user_missing_filehost",
    "filehost_unavailable",
    "filehost_links_quota_exceeded",
    "filehost_traffic_quota_exceeded",
  ],
  quota: [],
};

interface Envelope {
  message?: string;
  errors?: unknown;
}

/** `errors` is a string array on link requests and an object on validation failures. */
function firstError(errors: unknown): string | undefined {
  if (Array.isArray(errors) && typeof errors[0] === "string") {
    return errors[0];
  }
  return undefined;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<T & Envelope>(resp.text);
  const code = resp.status === 401 ? "UNAUTHENTICATED" : firstError(body?.errors);
  if (resp.status < 400 && body !== undefined && code === undefined) {
    return body;
  }
  throw apiError(
    CODES,
    code,
    `boxbit: ${body?.message ?? `HTTP ${resp.status}`}${code ? ` (${code})` : ""}`,
  );
}

interface Session {
  token: string;
  uuid: string;
}

function readSession(value: string | undefined): Session | undefined {
  const parsed = value === undefined ? undefined : parseJson<Session>(value);
  return parsed?.token && parsed.uuid ? parsed : undefined;
}

function authed(ctx: HostContext, token: string, url: string): Promise<HttpResponse> {
  return ctx.http.fetch(url, { headers: { Authorization: `Bearer ${token}` } });
}

async function loginSession(ctx: HostContext, account: AccountCredentials): Promise<Session> {
  const resp = await ctx.http.fetch(`${API}/auth/login?with[]=subscription`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: account.username,
      password: account.password,
    }),
  });
  const body = check<{
    user?: { uuid?: string };
    auth?: { access_token?: string };
  }>(resp);
  const token = body.auth?.access_token;
  const uuid = body.user?.uuid;
  if (!token || !uuid) {
    throw new Error("boxbit: no token in login response");
  }
  return { token, uuid };
}

interface User {
  subscription?: {
    current?: {
      is_active?: boolean;
      end_date?: string;
      filehosts?: { details?: { identifier?: string; status?: string } }[];
    };
  };
}

export default defineMultihostPlugin({
  manifest: {
    id: "boxbit",
    name: "Boxbit",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // Username + password; the token and user id travel together in the sealed session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      let session = readSession(account.session);
      let user: User | undefined;
      if (session !== undefined) {
        const resp = await authed(ctx, session.token, `${API}/users/${session.uuid}${WITH}`);
        if (resp.status === 401) {
          session = undefined;
        } else {
          user = check<User>(resp);
        }
      }
      if (session === undefined) {
        session = await loginSession(ctx, account);
        user = check<User>(await authed(ctx, session.token, `${API}/users/${session.uuid}${WITH}`));
      }
      const current = user?.subscription?.current;
      const domains = check<Record<string, string[]>>(
        await apiFetch(ctx, `${API}/filehosts/domains`),
      );
      const expiresAt = current?.end_date ? Date.parse(current.end_date) : Number.NaN;
      const hosts = (current?.filehosts ?? []).flatMap((h) => {
        const id = h.details?.identifier;
        return h.details?.status === "working" && id !== undefined ? (domains[id] ?? []) : [];
      });
      return {
        valid: true,
        premium: current?.is_active === true,
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
        session: JSON.stringify(session),
        hosts: [...new Set(hosts.map((d) => d.toLowerCase()))],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const session = readSession(account.session) ?? (await loginSession(ctx, account));
    const resp = await ctx.http.fetch(`${API}/users/${session.uuid}/downloader/request-file`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ link: url }),
    });
    const data = check<{ link?: string; name?: string }>(resp);
    if (!data.link) {
      throw new Error("boxbit: no download link in response");
    }
    return { url: data.link, filename: data.name };
  },
});
