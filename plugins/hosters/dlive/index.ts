import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?dlive\.tv\/p\/(?:dlive-)?([^+/]+\+[A-Za-z0-9_-]+)/i;
const GRAPHQL_URL = "https://graphigo.prd.dlive.tv/";
const PERSISTED_HASH = "7e87892585655973d4a7659b3bc3cbdcbbbc2e2bd0b45367e2d42245ea9a1184";

interface Broadcast {
  readonly title?: string;
  readonly createdAt?: number | string;
  readonly playbackUrl?: string;
  readonly creator?: { readonly username?: string };
}

interface GraphqlResponse {
  readonly errors?: readonly { readonly message?: string }[];
  readonly data?: { readonly pastBroadcastV2?: Broadcast | null };
}

function requestBody(permlink: string): string {
  return JSON.stringify({
    operationName: "PastBroadcastPage",
    variables: {
      permlink,
      commentsFirst: 20,
      topContributionsFirst: 10,
      isLoggedIn: false,
    },
    extensions: { persistedQuery: { version: 1, sha256Hash: PERSISTED_HASH } },
  });
}

function utcDate(createdAt: number | string | undefined): string | null {
  const millis = typeof createdAt === "number" ? createdAt : Number(createdAt);
  if (!Number.isFinite(millis) || millis <= 0) {
    return null;
  }
  const date = new Date(millis);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

async function readBroadcast(ctx: HostContext, permlink: string): Promise<Broadcast | null> {
  const resp = await ctx.http.fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: requestBody(permlink),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dlive returned HTTP ${resp.status}`);
  }
  const root = parseJsonObject<GraphqlResponse>(resp.text, "dlive");
  if (root.errors !== undefined) {
    // e.g. {"errors":[{"message":"PersistedQueryNotFound"}]}: the permlink is gone.
    return null;
  }
  return root.data?.pastBroadcastV2 ?? null;
}

function extractPermlink(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "dlive",
    name: "DLive",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?dlive\\.tv/p/(?:dlive-)?[^+/]+\\+[A-Za-z0-9_-]+"],
  },

  canHandle(url: string): boolean {
    return extractPermlink(url) !== null;
  },

  async checkOnline(ctx, url) {
    const permlink = extractPermlink(url);
    if (!permlink) {
      throw new Error("invalid dlive url");
    }
    const broadcast = await readBroadcast(ctx, permlink);
    if (!broadcast?.playbackUrl) {
      return { state: "offline" };
    }
    const date = utcDate(broadcast.createdAt);
    const base = [broadcast.creator?.username, date, broadcast.title].filter(Boolean).join("_");
    return { state: "online", filename: safeName(base, permlink, ".mp4") };
  },

  async resolveDownload(ctx, url) {
    const permlink = extractPermlink(url);
    if (!permlink) {
      throw new Error("invalid dlive url");
    }
    const broadcast = await readBroadcast(ctx, permlink);
    if (!broadcast?.playbackUrl) {
      throw new Error("dlive broadcast not found");
    }
    const date = utcDate(broadcast.createdAt);
    const base = [broadcast.creator?.username, date, broadcast.title].filter(Boolean).join("_");
    // `playbackUrl` is the HLS master playlist; the core downloads the variant it wants.
    return { url: broadcast.playbackUrl, filename: safeName(base, permlink, ".mp4") };
  },
});
