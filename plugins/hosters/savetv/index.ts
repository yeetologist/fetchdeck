import { parseJsonObject } from "../../lib/common.ts";
import { form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:(?:www\\.)?save\\.tv/STV/M/obj/(?:archive/VideoArchiveDetails|archive/VideoArchiveStreaming|TC/SendungsDetails)\\.cfm\\?TelecastID=\\d+(?:[&#].*)?|[A-Za-z0-9-]+\\.save\\.tv/\\d+_\\d+_.+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TELECAST_URL_RE =
  /^https?:\/\/(?:www\.)?save\.tv\/STV\/M\/obj\/(?:archive\/VideoArchiveDetails|archive\/VideoArchiveStreaming|TC\/SendungsDetails)\.cfm\?TelecastID=(\d+)(?:[&#].*)?(?:[/?#].*)?$/i;
const DIRECT_URL_RE = /^https?:\/\/[A-Za-z0-9-]+\.save\.tv\/\d+_(\d+)_.+(?:[/?#].*)?$/i;

const API_BASE = "https://api.save.tv/v3";
const AUTH_URL = "https://auth.save.tv/token";
const CLIENT_ID = "2005d51304a04a6398bfbc1f3c2a1c8b";
const CLIENT_SECRET = "3711128ae57644e9a6278adda57a85de457a257fc3ca4130ab5ac863940923be";
const RECORD_FIELDS =
  "adfreeavailable%2Cformats%2Cformats.recordformat.id%2Ctelecast.title%2Ctelecast.subtitle";

interface StoredSession {
  readonly accessToken: string;
  readonly refreshToken?: string;
}

interface TokenResponse {
  readonly access_token?: string;
  readonly refresh_token?: string;
  readonly error?: string;
  readonly error_description?: string;
}

interface UserResponse {
  readonly contract?: {
    readonly isRunning?: boolean;
    readonly packageName?: string;
  };
}

interface RecordResponse {
  readonly adFreeAvailable?: boolean;
  readonly formats?: readonly {
    readonly recordFormat?: {
      readonly id?: number;
    };
  }[];
  readonly telecast?: {
    readonly title?: string;
    readonly subTitle?: string;
  };
}

interface DownloadResponse {
  readonly downloadUrl?: string;
  readonly fileName?: string;
}

function extractTelecastId(url: string): string | null {
  return TELECAST_URL_RE.exec(url)?.[1] ?? DIRECT_URL_RE.exec(url)?.[1] ?? null;
}

function parseSession(raw: string | undefined): StoredSession | null {
  if (!raw) {
    return null;
  }
  const parsed = parseJson<Partial<StoredSession>>(raw);
  if (parsed && typeof parsed.accessToken === "string" && parsed.accessToken.length > 0) {
    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : undefined,
    };
  }
  return { accessToken: raw };
}

async function requestToken(
  ctx: HostContext,
  params: Readonly<Record<string, string>>,
): Promise<StoredSession> {
  const resp = await ctx.http.fetch(AUTH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form(params),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const data = parseJson<TokenResponse>(resp.text);
  if (resp.status === 400 || resp.status === 401 || data?.error) {
    throw accountError("invalid", data?.error_description || "save.tv rejected the credentials");
  }
  if (resp.status < 200 || resp.status >= 300 || !data?.access_token) {
    throw new Error(`save.tv auth returned HTTP ${resp.status}`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  };
}

async function fetchUserContract(ctx: HostContext, accessToken: string): Promise<boolean> {
  const resp = await ctx.http.fetch(
    `${API_BASE}/user?fields=contract.isrunning%2C%20contract.packagename`,
    {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 401) {
    throw accountError("invalid", "save.tv access token expired");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`save.tv user returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<UserResponse>(resp.text, "save.tv user");
  return data.contract?.isRunning === true;
}

function pickBestFormatId(record: RecordResponse): number {
  let best = 5;
  for (const entry of record.formats ?? []) {
    const id = entry.recordFormat?.id;
    if (typeof id === "number" && id > best) {
      best = id;
    }
  }
  return best;
}

export default defineHosterPlugin({
  manifest: {
    id: "savetv",
    name: "Save.TV",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const existing = parseSession(account.session);
      if (existing) {
        try {
          const premium = await fetchUserContract(ctx, existing.accessToken);
          return {
            valid: true,
            premium,
            session: premium ? JSON.stringify(existing) : undefined,
          };
        } catch (e) {
          if (!(e instanceof Error && e.message.startsWith("[fetchdeck-account:invalid]"))) {
            throw e;
          }
          if (existing.refreshToken) {
            try {
              const refreshed = await requestToken(ctx, {
                grant_type: "refresh_token",
                client_id: CLIENT_ID,
                client_secret: CLIENT_SECRET,
                refresh_token: existing.refreshToken,
              });
              const premium = await fetchUserContract(ctx, refreshed.accessToken);
              return {
                valid: true,
                premium,
                session: premium ? JSON.stringify(refreshed) : undefined,
              };
            } catch (refreshErr) {
              if (
                !(
                  refreshErr instanceof Error &&
                  refreshErr.message.startsWith("[fetchdeck-account:invalid]")
                )
              ) {
                throw refreshErr;
              }
            }
          }
        }
      }

      const fresh = await requestToken(ctx, {
        grant_type: "password",
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        username: account.username,
        password: account.password,
      });
      const premium = await fetchUserContract(ctx, fresh.accessToken);
      return {
        valid: true,
        premium,
        session: premium ? JSON.stringify(fresh) : undefined,
      };
    });
  },

  async checkOnline(_ctx, url) {
    const telecastId = extractTelecastId(url);
    if (!telecastId) {
      return { state: "offline" };
    }
    return {
      state: "unknown",
      filename: `${telecastId}.mp4`,
    };
  },

  async resolveDownload(ctx, url, account) {
    const telecastId = extractTelecastId(url);
    if (!telecastId) {
      throw new Error("invalid save.tv url");
    }
    const session = parseSession(account?.session);
    if (!session) {
      throw new Error("save.tv requires a premium account");
    }

    const authHeader = {
      Accept: "application/json",
      Authorization: `Bearer ${session.accessToken}`,
    };
    const recResp = await ctx.http.fetch(
      `${API_BASE}/records/${encodeURIComponent(telecastId)}?fields=${RECORD_FIELDS}`,
      { headers: authHeader },
    );
    if (isChallenge(recResp)) {
      throw blockedError();
    }
    if (recResp.status === 401) {
      throw accountError("invalid", "save.tv session expired");
    }
    if (recResp.status === 404) {
      throw new Error("recording not found on save.tv");
    }
    if (recResp.status < 200 || recResp.status >= 300) {
      throw new Error(`save.tv records returned HTTP ${recResp.status}`);
    }

    const record = parseJsonObject<RecordResponse>(recResp.text, "save.tv record");
    const formatId = pickBestFormatId(record);
    const adFree = record.adFreeAvailable === true;

    const dlResp = await ctx.http.fetch(
      `${API_BASE}/records/${encodeURIComponent(telecastId)}/downloads/${formatId}?adfree=${adFree}`,
      { headers: authHeader },
    );
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status === 401) {
      throw accountError("invalid", "save.tv session expired");
    }
    if (dlResp.status === 404) {
      throw new Error("recording download not found on save.tv");
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`save.tv download returned HTTP ${dlResp.status}`);
    }

    const dlData = parseJsonObject<DownloadResponse>(dlResp.text, "save.tv download");
    const downloadUrl = dlData.downloadUrl?.trim();
    if (!downloadUrl) {
      throw new Error("save.tv returned no download url");
    }
    const fallbackTitle = record.telecast?.title?.trim()
      ? `${record.telecast.title.trim()}.mp4`
      : `${telecastId}.mp4`;
    return {
      url: downloadUrl,
      filename: dlData.fileName?.trim() || fallbackTitle,
    };
  },
});
