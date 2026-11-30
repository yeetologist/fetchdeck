import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://prembox.com/uapi";

// `success:false` replies carry an `error` code: rejected credentials → invalid; a host this account
// cannot fetch right now → host-unavailable. `invalidUrl` is a bad or oversized link and stays a
// plain error, so it never disables the account.
const CODES: ErrorCodes<string> = {
  invalid: ["loginFailed", "invalidLoginOrPassword"],
  hostDown: ["invalidAccount", "notPossibleToDownload", "tooManyConcurrentDownloads"],
  quota: [],
};

/** `invalidUrl` is host-level only when the description says so; otherwise it is this one file. */
const UNSUPPORTED_HOST = /host unsupported/i;

interface Period {
  left?: number;
  expireTstamp?: number;
}

interface HostEntry {
  host?: string;
  tmpTurnedOff?: string;
  serverOnly?: string;
}

interface Reply<T> {
  success?: boolean;
  error?: string;
  errorDescr?: string[];
  data?: T;
  downloadLink?: string;
}

function check<T>(resp: HttpResponse): Reply<T> {
  const body = parseJson<Reply<T>>(resp.text);
  if (body?.success === true) {
    return body;
  }
  const code = body?.error;
  const detail = body?.errorDescr?.[0] ?? code ?? `HTTP ${resp.status}`;
  if (code === "invalidUrl" && UNSUPPORTED_HOST.test(detail)) {
    throw hostUnavailableError(`prembox: ${detail}`);
  }
  throw apiError(CODES, code, `prembox: ${detail}`);
}

export default defineMultihostPlugin({
  manifest: {
    id: "prembox",
    name: "Prembox",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The API takes the username and password on every call, so there is no session to keep.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check<{
        accountType?: string;
        traffic?: { standard?: Period; daily?: Period };
      }>(
        await apiFetch(
          ctx,
          `${API}/login`,
          undefined,
          form({ login: account.username, pass: account.password }),
        ),
      ).data;
      const standard = info?.traffic?.standard ?? {};
      const daily = info?.traffic?.daily ?? {};
      const until = Math.max(standard.expireTstamp ?? 0, daily.expireTstamp ?? 0) * 1000;
      const { data } = check<HostEntry[]>(await apiFetch(ctx, `${API}/supportedHosts`));
      return {
        valid: true,
        premium: info?.accountType === "premium" && until > Date.now(),
        expiresAt: until > Date.now() ? until : undefined,
        trafficLeftBytes: Math.max(standard.left ?? 0, 0) + Math.max(daily.left ?? 0, 0),
        hosts: [
          ...new Set(
            (data ?? []).flatMap((entry) => {
              const host = entry.host?.toLowerCase();
              // `tmpTurnedOff: "0"` is a host the service switched off.
              // shortcut: cloud-only hosts, when job polling lands; they need a server-side copy
              // step that the direct download path below cannot wait for.
              return host && entry.tmpTurnedOff !== "0" && entry.serverOnly !== "1" ? [host] : [];
            }),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const body = check<unknown>(
      await apiFetch(
        ctx,
        `${API}/downloadLink`,
        undefined,
        form({
          login: account.username,
          pass: account.password,
          url,
          directDownload: "1",
        }),
      ),
    );
    if (!body.downloadLink) {
      throw new Error("prembox: no download link in response");
    }
    return { url: body.downloadLink };
  },
});
