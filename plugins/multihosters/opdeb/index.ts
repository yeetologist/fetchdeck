import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { accountError, defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://opdeb.com/apiv1";

// `message` codes: AUTH_* and the prose "The Api Key … is not authorized" → reject the account;
// GEN_LIMIT is the per-host link cap → host-unavailable. Every other failure touches one link only.
const CODES: ErrorCodes<string> = {
  invalid: [
    "AUTH_KEY_BAD",
    "AUTH_BAD_APIKEY",
    "AUTH_ACCOUNT_BANNED",
    "AUTH_API_BANNED",
    "AUTH_NOT_PREMIUM",
    "VPN_DETECTION",
  ],
  hostDown: ["GEN_LIMIT"],
  quota: [],
};

interface Reply {
  message?: string;
  account?: { username?: string; plan_name?: string; plan_expire?: number }[];
  hosters?: { name?: string; status?: string }[];
  generator?: { link?: string }[];
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`opdeb: invalid response (HTTP ${resp.status})`);
  }
  const message = body.message;
  if (message === undefined) {
    return body;
  }
  const error = message.startsWith("The Api Key")
    ? accountError("invalid", `opdeb: ${message}`)
    : undefined;
  throw error ?? apiError(CODES, message, `opdeb: ${message}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "opdeb",
    name: "Opdeb",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from the Opdeb dashboard; every call carries it in the URL.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = encodeURIComponent(account.password);
      const plan = check(await apiFetch(ctx, `${API}/account?key=${key}`)).account?.[0] ?? {};
      const hosters = check(await apiFetch(ctx, `${API}/hosters?key=${key}`)).hosters ?? [];
      const until = (plan.plan_expire ?? 0) * 1000;
      const premium = until > Date.now();
      return {
        valid: true,
        premium,
        expiresAt: premium ? until : undefined,
        hosts: [
          ...new Set(
            hosters.flatMap((host) => {
              const name = host.name?.toLowerCase();
              return name !== undefined && host.status?.toLowerCase() !== "down" ? [name] : [];
            }),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const key = encodeURIComponent(account.password);
    const body = check(
      await apiFetch(ctx, `${API}/generator?key=${key}&link=${encodeURIComponent(url)}`),
    );
    const link = body.generator?.[0]?.link;
    if (!link) {
      throw new Error("opdeb: no download link in response");
    }
    return { url: link };
  },
});
