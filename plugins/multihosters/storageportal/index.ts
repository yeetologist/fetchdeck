import { apiError, type ErrorCodes, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://www.storage-portal.com/api/external/v1";

// Stable numeric statuses from the API docs: 1 rejects the API key; 54/101/105/107 mean this host
// cannot deliver right now; 52 is the account's paid traffic running out for that file. 2/55/56 are
// account state and concurrency, 102/103/104/106/108..111 touch one link: plain errors.
// shortcut: the portal serves only approved clients (status 111 otherwise), so a user needs API
// access approved in Profile for these calls to work.
const CODES: ErrorCodes<number> = {
  invalid: [1],
  hostDown: [54, 101, 105, 107],
  quota: [52],
};

interface Envelope<T> {
  success?: boolean;
  status?: number;
  msg?: string;
  data?: T;
}

interface HostEntry {
  domains?: string[];
  currently_working?: boolean;
}

interface Unrestricted {
  download_ready?: boolean;
  link?: string | null;
  filename?: string;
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

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Envelope<T>>(resp.text);
  if (body?.success === true && body.data !== undefined) {
    return body.data;
  }
  const status = body?.status;
  throw apiError(CODES, status, `storageportal: ${body?.msg ?? `HTTP ${resp.status}`}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "storageportal",
    name: "Storage Portal",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the `obb_…` API key from the service's Profile → API access page.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = account.password;
      const info = check<{ accountType?: string; trafficleft?: number }>(
        await call(ctx, "/account", key),
      );
      const { supportedhosts } = check<{ supportedhosts?: HostEntry[] }>(
        await call(ctx, "/hosts/grouped", key),
      );
      return {
        valid: true,
        premium: (info.accountType ?? "").toLowerCase() === "premium",
        trafficLeftBytes: info.trafficleft,
        hosts: [
          ...new Set(
            (supportedhosts ?? []).flatMap((entry) =>
              entry.currently_working === false
                ? []
                : (entry.domains ?? []).flatMap((domain) => {
                    const bare = domain.toLowerCase().replace(/^www\./, "");
                    return bare.includes(".") ? [bare] : [];
                  }),
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<Unrestricted>(
      await call(ctx, "/unrestrict", account.password, JSON.stringify({ url })),
    );
    if (data.download_ready !== true || !data.link) {
      // shortcut: no job polling; the portal copies the file to its own storage first, so the host is
      // parked and the next attempt picks up the finished transfer.
      throw hostUnavailableError("storageportal: file is still being transferred on their side");
    }
    return data.filename ? { url: data.link, filename: data.filename } : { url: data.link };
  },
});
