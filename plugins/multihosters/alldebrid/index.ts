import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://api.alldebrid.com/v4.1";
// The API asks every client to name itself.
const AGENT = "agent=fetchdeck";

// String codes from docs.alldebrid.com (all errors).
const CODES: ErrorCodes<string> = {
  invalid: [
    "AUTH_MISSING_APIKEY",
    "AUTH_BAD_APIKEY",
    "AUTH_USER_BANNED",
    "AUTH_BLOCKED",
    "ACCOUNT_INVALID",
  ],
  hostDown: [
    "LINK_HOST_NOT_SUPPORTED",
    "LINK_HOST_UNAVAILABLE",
    "LINK_HOST_FULL",
    "LINK_HOST_LIMIT_REACHED",
    "MUST_BE_PREMIUM",
  ],
  // Quota sticks until a manual recheck, so only limits the user must act on; MAINTENANCE is a plain error.
  quota: ["FREE_TRIAL_LIMIT_REACHED", "INSUFFICIENT_BALANCE", "NO_SERVER"],
};

interface Envelope<T> {
  status?: string;
  data?: T;
  error?: { code?: string; message?: string };
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Envelope<T>>(resp.text);
  if (body?.status === "success" && body.data) {
    return body.data;
  }
  const code = body?.error?.code ?? (resp.status === 401 ? "AUTH_BAD_APIKEY" : undefined);
  throw apiError(
    CODES,
    code,
    `alldebrid: ${body?.error?.message ?? `HTTP ${resp.status}`}${code ? ` (${code})` : ""}`,
  );
}

interface HostEntry {
  domains?: string[];
  status?: boolean;
}

export default defineMultihostPlugin({
  manifest: {
    id: "alldebrid",
    name: "AllDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds an API key from alldebrid.com/apikeys.
  // shortcut: API key only; add the PIN flow if users ask for password login.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const { user } = check<{
        user?: { isPremium?: boolean; premiumUntil?: number };
      }>(await apiFetch(ctx, `${API}/user?${AGENT}`, account.password));
      const { hosts } = check<{ hosts?: Record<string, HostEntry> }>(
        await apiFetch(ctx, `${API}/user/hosts?${AGENT}`, account.password),
      );
      // Hosts flagged `status: false` are kept: they often still work, and a failure only parks the host.
      const domains = Object.values(hosts ?? {}).flatMap((h) => h.domains ?? []);
      return {
        valid: true,
        premium: user?.isPremium === true,
        expiresAt: user?.premiumUntil ? user.premiumUntil * 1000 : undefined,
        hosts: domains,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<{ link?: string; filename?: string; delayed?: unknown }>(
      await apiFetch(ctx, `${API}/link/unlock?${AGENT}`, account.password, form({ link: url })),
    );
    if (data.delayed !== undefined || !data.link) {
      // shortcut: delayed (server-side) and stream-only links are skipped; poll /link/delayed or pick a stream if users need them.
      throw hostUnavailableError("alldebrid: link needs server-side preparation");
    }
    return { url: data.link, filename: data.filename };
  },
});
