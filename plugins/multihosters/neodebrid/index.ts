import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { accountError, defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://neodebrid.com/api/v2";

const CODES: ErrorCodes<string> = {
  invalid: ["Wrong credentials"],
  hostDown: ["Filehost not supported", "User not premium"],
  quota: [],
};

const SESSION_REJECTED = ["Token not found.", "Session expired. Please log-in again."];

interface Reply {
  status?: string;
  reason?: string;
  api_token?: string;
  timestamp?: number;
  download?: string;
  filename?: string;
  result?: { host?: string; status?: string }[];
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body !== undefined && (!body.status || body.status === "success")) {
    return body;
  }
  const reason = body?.reason;
  if (reason !== undefined && SESSION_REJECTED.some((text) => reason.startsWith(text))) {
    throw new Error(`neodebrid: ${reason}`);
  }
  throw apiError(CODES, reason, `neodebrid: ${reason ?? `HTTP ${resp.status}`}`);
}

function isRejected(e: unknown): boolean {
  return e instanceof Error && SESSION_REJECTED.some((text) => e.message.endsWith(text));
}

async function hosts(ctx: Parameters<typeof apiFetch>[0]): Promise<string[]> {
  const body = check(await apiFetch(ctx, `${API}/status`));
  return [
    ...new Set(
      (body.result ?? []).flatMap((entry) => {
        const host = entry.host?.toLowerCase();
        return host !== undefined && entry.status?.toLowerCase() === "online" ? [host] : [];
      }),
    ),
  ];
}

async function freshToken(
  ctx: Parameters<typeof apiFetch>[0],
  u: string,
  p: string,
): Promise<string> {
  const token = check(
    await apiFetch(
      ctx,
      `${API}/login?email=${encodeURIComponent(u)}&password=${encodeURIComponent(p)}`,
    ),
  ).api_token;
  if (!token) {
    throw accountError("invalid", "neodebrid: login returned no token");
  }
  return token;
}

export default defineMultihostPlugin({
  manifest: {
    id: "neodebrid",
    name: "NeoDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      let token = account.session;
      let info: { until: number; expired: boolean } | undefined;
      if (token !== undefined) {
        try {
          const body = check(await apiFetch(ctx, `${API}/info?token=${encodeURIComponent(token)}`));
          const until = (body.timestamp ?? 0) * 1000;
          info = { until, expired: until <= Date.now() };
        } catch (e) {
          if (!isRejected(e)) {
            throw e;
          }
        }
      }
      if (info === undefined) {
        token = await freshToken(ctx, account.username, account.password);
        const body = check(await apiFetch(ctx, `${API}/info?token=${encodeURIComponent(token)}`));
        const until = (body.timestamp ?? 0) * 1000;
        info = { until, expired: until <= Date.now() };
      }
      return {
        valid: true,
        premium: !info.expired,
        expiresAt: info.until > 0 ? info.until : undefined,
        session: token,
        hosts: await hosts(ctx),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const via = async (token: string) => {
      const body = check(
        await apiFetch(
          ctx,
          `${API}/download?token=${encodeURIComponent(token)}&link=${encodeURIComponent(url)}`,
        ),
      );
      if (!body.download) {
        throw new Error("neodebrid: no download link in response");
      }
      return body.filename
        ? { url: body.download, filename: body.filename }
        : { url: body.download };
    };
    if (account.session !== undefined) {
      try {
        return await via(account.session);
      } catch (e) {
        if (!isRejected(e)) {
          throw e;
        }
      }
    }
    return via(await freshToken(ctx, account.username, account.password));
  },
});
