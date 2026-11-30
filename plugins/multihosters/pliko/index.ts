import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import {
  accountError,
  defineMultihostPlugin,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://pliko.pl/jd2";

// Status codes from the API docs: 1 invalid login, 2 account inactive, 3 plan expired → invalid;
// 52/53 per-host traffic caps and 103/104/110 unusable host → host-unavailable; 51 paid traffic
// exhausted → quota. 102/105/109 touch one link only and stay plain errors.
const CODES: ErrorCodes<number> = {
  invalid: [1, 2, 3],
  hostDown: [52, 53, 103, 104, 110],
  quota: [51],
};

/** 4 = the API token is stale; the credentials are fine, a fresh login replaces it. */
const TOKEN_EXPIRED = 4;
/** 120/121 = the file is still being copied onto Pliko storage, so there is no link yet. */
const NOT_READY = [120, 121];

interface Data {
  apikey?: string;
  premium?: boolean;
  trafficleft?: number;
  timeleft?: number;
  direct_url?: string;
  filename?: string;
  supportedhosts?: { host?: string; domains?: string[]; currently_working?: boolean }[];
}

interface Reply {
  success?: boolean;
  status?: number;
  msg?: string;
  data?: Data;
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body?.success === true) {
    return body;
  }
  const status = body?.status;
  const message = body?.msg ?? `HTTP ${resp.status}`;
  if (status === TOKEN_EXPIRED) {
    throw new Error(`pliko: stale token: ${message}`);
  }
  if (status !== undefined && NOT_READY.includes(status)) {
    // shortcut: no job polling in the sandbox; the domain is parked and the next try resumes the job.
    throw hostUnavailableError(`pliko: ${message}`);
  }
  throw apiError(CODES, status, `pliko: ${message}`);
}

function isExpiredToken(e: unknown): boolean {
  return e instanceof Error && e.message.startsWith("pliko: stale token:");
}

function hostList(data: Data | undefined): string[] {
  const out = new Set<string>();
  for (const host of data?.supportedhosts ?? []) {
    if (host.currently_working === false) {
      continue;
    }
    for (const domain of [host.host, ...(host.domains ?? [])]) {
      const bare = domain?.toLowerCase().replace(/^www\./, "");
      if (bare?.includes(".")) {
        out.add(bare);
      }
    }
  }
  return [...out];
}

async function readAccount(ctx: Parameters<typeof apiFetch>[0], key: string) {
  return check(await apiFetch(ctx, `${API}/account.php?apikey=${encodeURIComponent(key)}`)).data;
}

async function freshLogin(
  ctx: Parameters<typeof apiFetch>[0],
  u: string,
  p: string,
): Promise<{ key: string; data: Data }> {
  const data = check(
    await apiFetch(ctx, `${API}/account.php`, undefined, form({ login: u, password: p })),
  ).data;
  const key = data?.apikey;
  if (!key) {
    throw accountError("invalid", "pliko: login returned no API key");
  }
  return { key, data };
}

export default defineMultihostPlugin({
  manifest: {
    id: "pliko",
    name: "Pliko.pl",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // Username + password trade for a short-lived API key, kept sealed and refreshed when it expires.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      let key = account.session;
      let data: Data | undefined;
      if (key !== undefined) {
        try {
          data = await readAccount(ctx, key);
        } catch (e) {
          if (!isExpiredToken(e)) {
            throw e;
          }
        }
      }
      if (data === undefined) {
        const fresh = await freshLogin(ctx, account.username, account.password);
        key = fresh.key;
        data = fresh.data;
      }
      const until = data.timeleft ?? 0;
      return {
        valid: true,
        premium: data.premium === true,
        expiresAt: data.premium === true && until > 0 ? Date.now() + until : undefined,
        trafficLeftBytes: data.trafficleft,
        session: key,
        hosts: hostList(data),
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const via = async (key: string) => {
      const data = check(
        await apiFetch(ctx, `${API}/download.php`, undefined, form({ apikey: key, link: url })),
      ).data;
      if (!data?.direct_url) {
        throw new Error("pliko: no download link in response");
      }
      return data.filename
        ? { url: data.direct_url, filename: data.filename }
        : { url: data.direct_url };
    };
    if (account.session !== undefined) {
      try {
        return await via(account.session);
      } catch (e) {
        if (!isExpiredToken(e)) {
          throw e;
        }
      }
    }
    const fresh = await freshLogin(ctx, account.username, account.password);
    return via(fresh.key);
  },
});
