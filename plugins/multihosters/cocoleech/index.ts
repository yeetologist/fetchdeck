import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://members.cocoleech.com/auth/api";

// Lower-cased `message` strings from the API; every answer also carries status "100".
const CODES: ErrorCodes<string> = {
  invalid: ["incorrect api key.", "incorrect log-in or password."],
  hostDown: [],
  quota: [],
};

interface Reply {
  message?: string;
}

/** The API occasionally prefixes its JSON with a stray byte, so parsing starts at the first brace. */
function check<T>(resp: HttpResponse): T {
  const start = resp.text.indexOf("{");
  const body = parseJson<T & Reply>(start < 0 ? resp.text : resp.text.slice(start));
  const message = body?.message;
  if (message !== undefined) {
    throw apiError(CODES, message.toLowerCase(), `cocoleech: ${message}`);
  }
  if (body === undefined) {
    throw new Error(`cocoleech: invalid response (HTTP ${resp.status})`);
  }
  if (resp.status >= 400) {
    throw new Error(`cocoleech: HTTP ${resp.status}`);
  }
  return body;
}

export default defineMultihostPlugin({
  manifest: {
    id: "cocoleech",
    name: "Cocoleech",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from members.cocoleech.com/settings.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = encodeURIComponent(account.password);
      const info = check<{ type?: string; expire_date?: string }>(
        await apiFetch(ctx, `${API}/info?key=${key}`),
      );
      const status = check<{ result?: { host?: string; status?: string }[] }>(
        await apiFetch(ctx, `${API}/hosts-status`),
      );
      // `expire_date` is "yyyy-MM-dd HH:mm:ss" on the service clock; read it as UTC.
      const until = info.expire_date
        ? Date.parse(`${info.expire_date.replace(" ", "T")}Z`)
        : Number.NaN;
      const hosts = (status.result ?? []).flatMap((h) =>
        h.host && h.status?.toLowerCase() === "online" ? [h.host.toLowerCase()] : [],
      );
      return {
        valid: true,
        premium: info.type?.toLowerCase() === "premium" || until > Date.now(),
        expiresAt: Number.isFinite(until) ? until : undefined,
        hosts: [...new Set(hosts)],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const key = encodeURIComponent(account.password);
    const data = check<{ download?: string }>(
      await apiFetch(ctx, `${API}?key=${key}&link=${encodeURIComponent(url)}`),
    );
    if (!data.download) {
      throw new Error("cocoleech: no download link in response");
    }
    return { url: data.download };
  },
});
