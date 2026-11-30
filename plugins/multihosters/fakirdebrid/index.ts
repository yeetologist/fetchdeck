import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://api.fakirdebrid.net";

// CODE1/2/3/34 = bad PIN, 5/10 = suspended/banned, 35 = VIP only.
// CODE6/7 = paid transfer exhausted -> quota; CODE8/9 are account-wide daily caps (plain errors).
// CODE13–16 = per-host daily/weekly caps, 17–21/23/26/27/29 = unsupported or unavailable, 30 = host unsupported.
// CODE11/12 = invalid link, 32/33 = file removed: plain errors.
const CODES: ErrorCodes<string> = {
  invalid: ["CODE1", "CODE2", "CODE3", "CODE34", "CODE5", "CODE10", "CODE35"],
  hostDown: [
    "CODE13",
    "CODE14",
    "CODE15",
    "CODE16",
    "CODE17",
    "CODE18",
    "CODE19",
    "CODE20",
    "CODE21",
    "CODE23",
    "CODE26",
    "CODE27",
    "CODE29",
    "CODE30",
  ],
  quota: ["CODE6", "CODE7"],
};

interface Reply<T> {
  success?: boolean;
  code?: string;
  message?: string;
  server_time?: number;
  account?: {
    username?: string;
    plan?: string;
    premium_until?: number;
    traffic?: { left?: number; limit?: number };
  };
  supportedhosts?: { host?: string; currently_working?: boolean }[];
  data?: T;
}

function check<T>(resp: HttpResponse): Reply<T> {
  const body = parseJson<Reply<T>>(resp.text);
  if (body === undefined) {
    throw new Error(`fakirdebrid: invalid response (HTTP ${resp.status})`);
  }
  if (body.success === false) {
    throw apiError(
      CODES,
      body.code,
      `fakirdebrid: ${body.message ?? body.code ?? `HTTP ${resp.status}`}`,
    );
  }
  return body;
}

export default defineMultihostPlugin({
  manifest: {
    id: "fakirdebrid",
    name: "FakirDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API PIN from fakirdebrid.net; the API takes it in the URL.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = encodeURIComponent(account.password);
      const info = check<never>(await apiFetch(ctx, `${API}/account/${key}`));
      const plan = info.account ?? {};
      const until = plan.premium_until ?? 0;
      const serverTime = info.server_time ?? 0;
      const premium = until > serverTime;
      const hosts = check<never>(await apiFetch(ctx, `${API}/hosts/${key}`)).supportedhosts ?? [];
      return {
        valid: true,
        premium,
        expiresAt: premium ? Date.now() + (until - serverTime) * 1000 : undefined,
        trafficLeftBytes: plan.traffic?.left,
        hosts: [
          ...new Set(
            hosts.flatMap((host) =>
              host.host && host.currently_working !== false ? [host.host.toLowerCase()] : [],
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const key = encodeURIComponent(account.password);
    const generated = check<{ link?: string }>(
      await apiFetch(ctx, `${API}/generate/${key}`, undefined, form({ url })),
    );
    const apiLink = generated.data?.link;
    if (!apiLink) {
      throw new Error("fakirdebrid: no API link in response");
    }
    const result = check<{ state?: string; link?: string }>(await apiFetch(ctx, apiLink));
    const state = result.data?.state;
    if (state !== "completed" || !result.data?.link) {
      // shortcut: no polling of the server-side copy, park the host and retry later.
      throw hostUnavailableError(`fakirdebrid: link not ready (${state ?? "unknown state"})`);
    }
    return { url: result.data.link };
  },
});
