import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse, hostUnavailableError } from "../../sdk/index.ts";

const API = "https://bestdebrid.com/api/v1";

const CODES: ErrorCodes<number> = {
  invalid: [1],
  hostDown: [],
  quota: [],
};

interface Reply {
  error?: number;
  message?: string;
}

interface HostEntry {
  name?: string;
  status?: string;
  domains?: string[];
}

const BAD_TOKEN = /bad token/i;

function failure(body: Reply, status: number): Error {
  const message = body.message ?? `HTTP ${status}`;
  const code = body.error === 1 || BAD_TOKEN.test(message) ? 1 : undefined;
  return apiError(CODES, code, `bestdebrid: ${message}`);
}

function check<T extends Reply>(resp: HttpResponse): T {
  const body = parseJson<T>(resp.text);
  if (body === undefined) {
    throw new Error(`bestdebrid: invalid response (HTTP ${resp.status})`);
  }
  if (body.error !== 0 || body.message) {
    throw failure(body, resp.status);
  }
  return body;
}

export default defineMultihostPlugin({
  manifest: {
    id: "bestdebrid",
    name: "BestDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const auth = encodeURIComponent(account.password);
      const user = check<Reply & { expire?: string }>(
        await apiFetch(ctx, `${API}/user?auth=${auth}`),
      );
      const hostsResp = await apiFetch(ctx, `${API}/hosts?auth=${auth}`);
      const hosts = parseJson<HostEntry[] | Reply>(hostsResp.text);
      if (!Array.isArray(hosts)) {
        throw failure(hosts ?? {}, hostsResp.status);
      }
      const until = user.expire ? Date.parse(`${user.expire.replace(" ", "T")}Z`) : Number.NaN;
      return {
        valid: true,
        premium: Number.isFinite(until) && until > Date.now(),
        expiresAt: Number.isFinite(until) ? until : undefined,
        hosts: [
          ...new Set(
            hosts
              .filter((h) => h.status?.toLowerCase() === "up")
              .flatMap((h) => h.domains ?? (h.name ? [h.name] : []))
              .map((d) => d.toLowerCase()),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const resp = await apiFetch(
      ctx,
      `${API}/generateLink?auth=${encodeURIComponent(account.password)}&link=${encodeURIComponent(url)}`,
    );
    const body = parseJson<Reply & { link?: string }>(resp.text);
    if (body === undefined) {
      throw new Error(`bestdebrid: invalid response (HTTP ${resp.status})`);
    }
    if (body.link) {
      return { url: body.link };
    }
    if (body.error === 1 || BAD_TOKEN.test(body.message ?? "")) {
      throw failure(body, resp.status);
    }
    throw hostUnavailableError(`bestdebrid: ${body.message || "link request failed"}`);
  },
});
