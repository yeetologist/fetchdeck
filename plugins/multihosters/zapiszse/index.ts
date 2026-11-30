import { apiError, type ErrorCodes, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://zapisz.se/api/v1";

// Failures come as `{error:{code}}`; INVALID_API_KEY is the only definite credential rejection, so an
// IP or rate limit, a 5xx or any other code stays a plain error. A per-link result carries its own
// `error_code`: HOSTING-NOT-SUPPORTED means this host cannot be fetched.
const CODES: ErrorCodes<string> = {
  invalid: ["INVALID_API_KEY"],
  hostDown: [],
  quota: [],
};

interface HostEntry {
  domains?: string[];
  enabled?: boolean;
  active?: boolean;
}

interface AddResult {
  status?: string;
  file_id?: number;
  error_code?: string;
}

interface Reply {
  error?: { code?: string };
  account?: { transfer_balance_bytes?: number };
  hosts?: HostEntry[];
  results?: AddResult[];
  download?: { url?: string };
}

/** GET, or POST with a JSON body; the API key goes in the bearer header. */
function call(ctx: HostContext, path: string, key: string, body?: string): Promise<HttpResponse> {
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return ctx.http.fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  });
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`zapisz.se: unexpected response (HTTP ${resp.status})`);
  }
  if (body.error === undefined) {
    return body;
  }
  const code = body.error.code;
  throw apiError(CODES, code, `zapisz.se: ${code ?? `HTTP ${resp.status}`}`);
}

/** 32 hex chars of [A-Za-z0-9_-], the range the API requires for `Idempotency-Key`. */
function idempotencyKey(): string {
  return Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0x1_0000_0000)
      .toString(16)
      .padStart(8, "0"),
  ).join("");
}

export default defineMultihostPlugin({
  manifest: {
    id: "zapiszse",
    name: "Zapisz.se",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the `za_…` API key from the profile's API page.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = account.password;
      const info = check(await call(ctx, "/account", key));
      const { hosts } = check(await call(ctx, "/hosts", key));
      return {
        valid: true,
        // Every usable account is premium; the plan is bought as a traffic balance.
        premium: true,
        trafficLeftBytes: info.account?.transfer_balance_bytes,
        hosts: [
          ...new Set(
            (hosts ?? []).flatMap((host) =>
              host.enabled === true && host.active === true
                ? (host.domains ?? []).flatMap((domain) => {
                    const bare = domain.toLowerCase().replace(/^www\./, "");
                    return bare.includes(".") ? [bare] : [];
                  })
                : [],
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const key = account.password;
    const added = check(
      await ctx.http.fetch(`${API}/files`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          // Required by the API; a fresh key for an already added file never charges transfer again.
          "Idempotency-Key": idempotencyKey(),
        },
        body: JSON.stringify({ links: [url] }),
      }),
    );
    const result = added.results?.[0];
    if (result?.status !== "added" || result.file_id === undefined) {
      const code = result?.error_code;
      if (code === "HOSTING-NOT-SUPPORTED") {
        throw hostUnavailableError("zapisz.se: host not supported");
      }
      throw new Error(`zapisz.se: link not added (${code ?? result?.status ?? "no result"})`);
    }
    const resp = await call(ctx, `/files/${result.file_id}/download`, key, "");
    // shortcut: no 409 polling; a file their side still has to prepare parks the host.
    if (resp.status === 409) {
      throw hostUnavailableError("zapisz.se: file is still being prepared on their side");
    }
    const { download } = check(resp);
    if (!download?.url) {
      throw new Error("zapisz.se: no download link in response");
    }
    return { url: download.url };
  },
});
