import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://www.premiumize.me/api";

// Enum `code` values from the public API docs; older answers only carry a `message`.
const CODES: ErrorCodes<string> = {
  invalid: ["authentication_failed", "permission_denied"],
  hostDown: ["service_unsupported", "service_down", "service_limit_reached"],
  // Quota sticks until a manual recheck: fair-use and rate limits stay plain errors (5 min park).
  quota: ["topup_required"],
};

interface Reply {
  status?: string;
  code?: string;
  error?: string;
  message?: string;
}

/** Enum code of an error reply, falling back to the known message texts. */
function codeOf(body: Reply | undefined, status: number): string | undefined {
  if (body?.code) {
    return body.code;
  }
  const msg = body?.message ?? "";
  if (status === 401 || /not logged in|customer_id and pin|apikey/i.test(msg)) {
    return "authentication_failed";
  }
  if (body?.error === "topup_required" || /fair use/i.test(msg)) {
    return "account_limit_reached";
  }
  if (/not supported|linklimit for this service/i.test(msg)) {
    return "service_unsupported";
  }
  return undefined;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<T & Reply>(resp.text);
  if (resp.status < 400 && body?.status === "success") {
    return body;
  }
  throw apiError(
    CODES,
    codeOf(body, resp.status),
    `premiumize: ${body?.message ?? `HTTP ${resp.status}`}`,
  );
}

export default defineMultihostPlugin({
  manifest: {
    id: "premiumize",
    name: "Premiumize.me",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from premiumize.me/account.
  // shortcut: API key only; add the OAuth device-code flow if users ask for password login.
  login(ctx, account) {
    const key = encodeURIComponent(account.password);
    return loginOrInvalid(async () => {
      const info = check<{ premium_until?: number | false | null }>(
        await apiFetch(ctx, `${API}/account/info?apikey=${key}`),
      );
      const services = check<{
        directdl?: string[];
        aliases?: Record<string, string[]>;
      }>(await apiFetch(ctx, `${API}/services/list?apikey=${key}`));
      // `queue` and `cache` hosts need a server-side transfer first, so only directdl ones are listed.
      const hosts = (services.directdl ?? []).flatMap((d) => [d, ...(services.aliases?.[d] ?? [])]);
      const until = typeof info.premium_until === "number" ? info.premium_until * 1000 : undefined;
      return {
        valid: true,
        premium: until !== undefined && until > Date.now(),
        expiresAt: until,
        hosts: [...new Set(hosts)],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<{ content?: { path?: string; link?: string }[] }>(
      await apiFetch(
        ctx,
        `${API}/transfer/directdl?apikey=${encodeURIComponent(account.password)}`,
        undefined,
        form({ src: url }),
      ),
    );
    const file = data.content?.[0];
    if (!file?.link) {
      throw new Error("premiumize: no download link in response");
    }
    return { url: file.link, filename: file.path?.split("/").pop() };
  },
});
