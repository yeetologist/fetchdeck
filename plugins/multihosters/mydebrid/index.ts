import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://api.mydebrid.com/v1";

// `error` strings from the API: bad credentials → invalid, per-host limit or a host that cannot be
// fetched right now → host-unavailable. Dead or unsupported links stay plain errors.
const CODES: ErrorCodes<string> = {
  invalid: ["INVALID_CREDENTIALS"],
  hostDown: ["LIMIT_EXCEEDED", "HOST_UNAVAILABLE"],
  quota: [],
};

interface Reply {
  success?: boolean;
  error?: string;
  token?: string;
  accountType?: string;
  expiryDate?: string;
  remainingTraffic?: number;
  hosts?: { name?: string }[];
  downloadUrl?: string;
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body?.success === true) {
    return body;
  }
  const error = body?.error;
  throw apiError(CODES, error, `mydebrid: ${error ?? `HTTP ${resp.status}`}`);
}

/** A session token the API no longer accepts: the credentials still work, so a fresh login replaces it. */
function isRejectedSession(e: unknown): boolean {
  return e instanceof Error && /^mydebrid: (TOKEN_EXPIRED|INVALID_TOKEN)$/.test(e.message);
}

/** `MM-dd-yyyy`; `expired` and anything else mean no running plan. */
function expiresAt(raw: string | undefined): number | undefined {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw ?? "");
  return m === null ? undefined : Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
}

async function callApi(ctx: Parameters<typeof apiFetch>[0], path: string, body?: string) {
  return check(await apiFetch(ctx, `${API}${path}`, undefined, body));
}

async function freshToken(
  ctx: Parameters<typeof apiFetch>[0],
  u: string,
  p: string,
): Promise<string> {
  const token = (await callApi(ctx, "/login", form({ username: u, password: p }))).token;
  if (!token) {
    throw new Error("mydebrid: login returned no token");
  }
  return token;
}

export default defineMultihostPlugin({
  manifest: {
    id: "mydebrid",
    name: "MyDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // Username + password trade for a session token, kept sealed and reused while the API accepts it.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      let token = account.session;
      let info: Reply | undefined;
      if (token !== undefined) {
        try {
          info = await callApi(ctx, "/account-status", form({ token }));
        } catch (e) {
          if (!isRejectedSession(e)) {
            throw e;
          }
        }
      }
      if (info === undefined) {
        token = await freshToken(ctx, account.username, account.password);
        info = await callApi(ctx, "/account-status", form({ token }));
      }
      const list = (await callApi(ctx, "/get-hosts", form({ token }))).hosts ?? [];
      return {
        valid: true,
        premium: (info.accountType ?? "").toLowerCase() === "premium",
        expiresAt: expiresAt(info.expiryDate),
        trafficLeftBytes: info.remainingTraffic,
        session: token,
        hosts: [
          ...new Set(
            list.flatMap((host) => {
              const name = host.name?.toLowerCase();
              return name?.includes(".") ? [name] : [];
            }),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const via = async (token: string) => {
      const body = await callApi(ctx, "/get-download-url", form({ token, fileUrl: url }));
      if (!body.downloadUrl) {
        throw new Error("mydebrid: no download link in response");
      }
      return { url: body.downloadUrl };
    };
    if (account.session !== undefined) {
      try {
        return await via(account.session);
      } catch (e) {
        if (!isRejectedSession(e)) {
          throw e;
        }
      }
    }
    return via(await freshToken(ctx, account.username, account.password));
  },
});
