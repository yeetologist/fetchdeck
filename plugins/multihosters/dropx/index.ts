import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { accountError, defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://dropx.to/api/jd";

// 102 host temporarily unavailable, 103 no filehost account, 105 host unsupported, 106 maintenance.
// Status 1–50 are permanent account errors (bad or removed key); the rest stay plain errors.
const CODES: ErrorCodes<number> = {
  invalid: [],
  hostDown: [102, 103, 105, 106],
  quota: [],
};

interface Reply {
  success?: boolean;
  status?: number;
  msg?: string;
  account?: {
    type?: string;
    trafficleft?: number;
    timeleft?: number | null;
  };
  supportedhosts?: { host?: string; currently_working?: boolean }[];
  data?: { link?: string; filename?: string };
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body?.success === true) {
    return body;
  }
  const status = body?.status;
  const message = body?.msg ?? `HTTP ${resp.status}`;
  if (status !== undefined && status >= 1 && status <= 50) {
    throw accountError("invalid", `dropx: ${message}`);
  }
  throw apiError(CODES, status, `dropx: ${message}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "dropx",
    name: "DropX",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the download-manager API token from the DropX panel (Security page).
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = account.password;
      const info = check(await apiFetch(ctx, `${API}/account`, key, ""));
      const hosts = check(await apiFetch(ctx, `${API}/hosts`, key, "")).supportedhosts ?? [];
      const plan = info.account ?? {};
      const premium = plan.type !== undefined && plan.type.toLowerCase() !== "free";
      return {
        valid: true,
        premium,
        expiresAt: premium && plan.timeleft ? Date.now() + plan.timeleft : undefined,
        trafficLeftBytes: plan.trafficleft,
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
    const resp = await apiFetch(ctx, `${API}/download`, account.password, form({ url }));
    const data = check(resp).data ?? {};
    if (!data.link) {
      throw new Error("dropx: no download link in response");
    }
    return data.filename ? { url: data.link, filename: data.filename } : { url: data.link };
  },
});
