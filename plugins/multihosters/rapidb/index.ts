import { loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://rapidb.it/api";

const SESSION_REJECTED = 106;

interface Reply {
  error?: number;
  access_token?: string;
  level_id?: number;
  points?: number;
  points_free_used?: number;
  levels?: { points_free_mb?: number }[];
  filehostings?: { status?: number; domains?: string[] }[];
  file_id?: string;
  result?: { download_url?: string | null; filename?: string }[];
}

interface Account {
  premium: boolean;
  trafficLeftBytes: number;
  hosts: string[];
}

function call(
  ctx: HostContext,
  path: string,
  token?: string,
  body?: string,
): Promise<HttpResponse> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== undefined) {
    headers.Auth = token;
  }
  return ctx.http.fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  });
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`rapidb: unexpected response (HTTP ${resp.status})`);
  }
  const code = body.error;
  if (code === undefined || code === 0) {
    return body;
  }
  if (code === SESSION_REJECTED) {
    throw new Error("rapidb: stored session was rejected");
  }
  throw new Error(`rapidb: error ${code}`);
}

function isRejectedSession(e: unknown): boolean {
  return e instanceof Error && e.message === "rapidb: stored session was rejected";
}

async function freshToken(ctx: HostContext, username: string, password: string): Promise<string> {
  const resp = await call(
    ctx,
    "/users/login",
    undefined,
    JSON.stringify({ email: username, password, googleauth: null, never_expires: true }),
  );
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`rapidb: unexpected login response (HTTP ${resp.status})`);
  }
  if (body.access_token === undefined) {
    if (body.error !== undefined && body.error !== 101001) {
      throw new Error(`rapidb: login error ${body.error}`);
    }
    throw accountError("invalid", "rapidb: e-mail or password rejected");
  }
  return body.access_token;
}

async function readAccount(ctx: HostContext, token: string): Promise<Account> {
  const me = check(await call(ctx, "/users/me", token));
  const config = check(await call(ctx, "/system/config", token));
  const level = config.levels?.[(me.level_id ?? 0) - 1];
  return {
    premium: (me.level_id ?? 0) > 0,
    trafficLeftBytes:
      (me.points ?? 0) + (level?.points_free_mb ?? 0) * 1_000_000 - (me.points_free_used ?? 0),
    hosts: [
      ...new Set(
        (config.filehostings ?? []).flatMap((host) =>
          host.status !== 1
            ? []
            : (host.domains ?? []).flatMap((domain) => {
                const bare = domain.toLowerCase().replace(/^www\./, "");
                return bare.includes(".") ? [bare] : [];
              }),
        ),
      ),
    ],
  };
}

export default defineMultihostPlugin({
  manifest: {
    id: "rapidb",
    name: "Rapidb.it",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      let token = account.session;
      let info: Account | undefined;
      if (token !== undefined) {
        try {
          info = await readAccount(ctx, token);
        } catch (e) {
          if (!isRejectedSession(e)) {
            throw e;
          }
        }
      }
      if (info === undefined) {
        token = await freshToken(ctx, account.username, account.password);
        info = await readAccount(ctx, token);
      }
      return {
        valid: true,
        premium: info.premium,
        trafficLeftBytes: info.trafficLeftBytes,
        session: token,
        hosts: info.hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const via = async (token: string) => {
      const job = check(
        await call(
          ctx,
          "/services/downloadfile",
          token,
          JSON.stringify({
            url,
            group_id: String(Math.floor(Date.now() / 1000)),
            notif_db: false,
            notif_email: false,
          }),
        ),
      );
      if (job.file_id === undefined) {
        throw new Error("rapidb: no file id in response");
      }
      const { result } = check(
        await call(
          ctx,
          `/files?id=${encodeURIComponent(job.file_id)}&sort=id&order=asc&offset=0&limit=1`,
          token,
        ),
      );
      const file = result?.[0];
      if (!file?.download_url) {
        throw hostUnavailableError("rapidb: file is still being fetched on their side");
      }
      return file.filename
        ? { url: file.download_url, filename: file.filename }
        : { url: file.download_url };
    };
    if (account.session !== undefined) {
      try {
        return await via(account.session);
      } catch (e) {
        if (!isRejectedSession(e)) {
          throw e;
        }
      }
    }
    return via(await freshToken(ctx, account.username, account.password));
  },
});
