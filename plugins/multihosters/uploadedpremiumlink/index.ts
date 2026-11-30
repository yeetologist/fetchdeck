import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://api.uploadedpremiumlink.net/wp-json/api";

// `category_error` from the public API docs: only the two API-key rejections are definite credential
// failures, so a banned user or IP, a rate/daily cap or a fault stays a plain error. HOSTER_* /
// UNSUPPORTED_HOSTER / SERVER_TRAFFIC_LIMIT_REACHED mean this host cannot deliver right now;
// TRAFFIC_LIMIT_EXCEEDED is the account's paid traffic running out.
const CODES: ErrorCodes<string> = {
  invalid: ["AUTH_BAD_APIKEY", "AUTH_MISSING_APIKEY"],
  hostDown: [
    "HOSTER_DAILY_LIMIT_EXCEEDED",
    "HOSTER_MAINTENANCE",
    "HOSTER_NOT_AVAILABLE_BY_API",
    "HOSTER_TEMPORARILY_UNAVAILABLE",
    "SERVER_TRAFFIC_LIMIT_REACHED",
    "UNSUPPORTED_HOSTER",
  ],
  quota: ["TRAFFIC_LIMIT_EXCEEDED"],
};

interface HostEntry {
  primary_domain?: string;
  alternatives_domain?: string[];
  status?: string;
}

interface Data {
  type?: string;
  expire_date_timestamp?: number;
  daily_traffic_left?: number;
  hosters?: HostEntry[];
  link?: string;
  filename?: string;
  delayed?: string;
  message?: string;
  category_error?: string;
  error_category?: string;
}

/** Auth errors carry `category_error`, link errors `error_category`; the docs use both. */
function errorCode(data: Data | undefined): string | undefined {
  return data?.category_error ?? data?.error_category;
}

function check(resp: HttpResponse): Data {
  const body = parseJson<{ success?: boolean; data?: Data }>(resp.text);
  if (body?.success === true && body.data !== undefined) {
    return body.data;
  }
  const data = body?.data;
  const code = errorCode(data);
  const message = data?.message ?? `HTTP ${resp.status}`;
  throw apiError(CODES, code, `uploadedpremiumlink: ${message}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "uploadedpremiumlink",
    name: "UploadedPremiumLink",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from the account page.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const data = check(
        await apiFetch(ctx, `${API}/user`, undefined, form({ api_key: account.password })),
      );
      return {
        valid: true,
        premium: (data.type ?? "").toLowerCase() === "premium",
        expiresAt:
          data.expire_date_timestamp === undefined ? undefined : data.expire_date_timestamp * 1000,
        trafficLeftBytes: data.daily_traffic_left,
        // Only hosts the API reports online: offline ones are broken or repairing.
        hosts: [
          ...new Set(
            (data.hosters ?? []).flatMap((host) =>
              (host.status ?? "").toLowerCase() !== "online"
                ? []
                : [host.primary_domain, ...(host.alternatives_domain ?? [])].flatMap((domain) => {
                    const bare = domain?.toLowerCase().replace(/^www\./, "");
                    return bare?.includes(".") ? [bare] : [];
                  }),
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check(
      await apiFetch(
        ctx,
        `${API}/generate_link_by_api`,
        undefined,
        form({ api_key: account.password, link: url }),
      ),
    );
    if (data.link) {
      return data.filename ? { url: data.link, filename: data.filename } : { url: data.link };
    }
    // shortcut: no delayed-link polling; a file their side still has to fetch parks the host.
    if (data.delayed !== undefined) {
      throw hostUnavailableError("uploadedpremiumlink: file is still being fetched on their side");
    }
    throw new Error("uploadedpremiumlink: no download link in response");
  },
});
