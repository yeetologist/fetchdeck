import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://debrid-link.com/api/v2";

// Error strings from debrid-link.com/api_doc/v2/errors. `*Host` variants are per host; maxLink/maxData are account-wide.
const CODES: ErrorCodes<string> = {
  invalid: ["badToken", "accountLocked"],
  hostDown: [
    "notDebrid",
    "hostNotValid",
    "disabledHost",
    "notFreeHost",
    "maintenanceHost",
    "noServerHost",
    "maxLinkHost",
    "maxDataHost",
    "maxSimultaneousFilesHost",
    "disabledServerHost",
    "freeServerOverload",
  ],
  // Quota sticks until a manual recheck: daily caps and flood limits stay plain errors (5 min park).
  quota: ["serverNotAllowed"],
};

interface Envelope<T> {
  success?: boolean;
  error?: string;
  value?: T;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Envelope<T>>(resp.text);
  if (body?.success === true && body.value !== undefined) {
    return body.value;
  }
  const code = body?.error ?? (resp.status === 401 ? "badToken" : undefined);
  throw apiError(CODES, code, `debrid-link: ${code ?? `HTTP ${resp.status}`}`);
}

interface Host {
  domains?: string[];
  status?: number;
  isFree?: boolean;
}

export default defineMultihostPlugin({
  manifest: {
    id: "debridlink",
    name: "Debrid-Link",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds an API key from debrid-link.com/webapp/apikey.
  // shortcut: API key only; add the OAuth device-code flow if users ask for password login.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check<{ accountType?: number; premiumLeft?: number }>(
        await apiFetch(ctx, `${API}/account/infos`, account.password),
      );
      const hosts = check<Host[]>(
        await apiFetch(
          ctx,
          `${API}/downloader/hosts?keys=status%2CisFree%2Cname%2Cdomains`,
          account.password,
        ),
      );
      // 0 free, 1 premium (premiumLeft seconds), 2 lifetime.
      const left = info.premiumLeft ?? 0;
      const premium = info.accountType === 2 || (info.accountType === 1 && left > 0);
      return {
        valid: true,
        premium,
        expiresAt: info.accountType === 1 && left > 0 ? Date.now() + left * 1000 : undefined,
        // Status 0 / -1 is down or disabled; free accounts only get free hosts.
        hosts: hosts
          .filter((h) => (h.status ?? 0) > 0 && (premium || h.isFree === true))
          .flatMap((h) => h.domains ?? []),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<{ downloadUrl?: string; name?: string }>(
      await apiFetch(ctx, `${API}/downloader/add`, account.password, form({ url })),
    );
    if (!data.downloadUrl) {
      throw new Error("debrid-link: no download link in response");
    }
    return { url: data.downloadUrl, filename: data.name };
  },
});
