import { decodeHtmlEntities, parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const WATCH_URL_RE = /^https?:\/\/(?:www\.)?nicovideo\.jp\/watch\/((?:sm|so|nm)?\d+)(?:[/?#].*)?$/i;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asObject(value: unknown): JsonObject | undefined {
  return isObject(value) ? value : undefined;
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function stringArray(source: JsonObject | undefined, key: string): string[] {
  const value = source?.[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Walk a dotted path of object keys. */
function walk(source: unknown, path: readonly string[]): JsonObject | undefined {
  let current: unknown = source;
  for (const key of path) {
    current = asObject(current)?.[key];
  }
  return asObject(current);
}

function pageEntries(html: string): JsonObject | undefined {
  const raw =
    /data-api-data="([^"]+)/.exec(html)?.[1] ??
    /type\s*=\s*"application\/ld\+json"[^>]*>([\s\S]*?)<\/script/.exec(html)?.[1];
  if (!raw) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(decodeHtmlEntities(raw.replace(/&quot;/g, '"')));
    return asObject(parsed);
  } catch {
    return undefined;
  }
}

function titleOf(entries: JsonObject | undefined, html: string): string | undefined {
  const video = asObject(entries?.video) ?? entries;
  const fromJson = stringField(video, "title") ?? stringField(video, "name");
  if (fromJson) {
    return decodeHtmlEntities(fromJson).trim();
  }
  const pageTitle = /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
  if (!pageTitle) {
    return undefined;
  }
  return decodeHtmlEntities(pageTitle)
    .replace(/\s*Niconico Video$/i, "")
    .trim();
}

function sanitize(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, " ");
}

interface WatchPage {
  readonly offline: boolean;
  readonly accountRequired: boolean;
  readonly filename: string;
  readonly entries?: JsonObject;
  readonly html: string;
}

async function fetchWatch(ctx: HostContext, url: string, id: string): Promise<WatchPage> {
  const resp = await ctx.http.fetch(url);
  const base = {
    offline: true,
    accountRequired: false,
    filename: `${id}.mp4`,
    entries: undefined,
    html: resp.text,
  };
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
    return base;
  }
  if (resp.status === 403 || resp.finalUrl.includes("account.nicovideo")) {
    return { ...base, accountRequired: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`nicovideo returned HTTP ${resp.status}`);
  }

  // Keep the raw HTML: `data-api-data` is one `&quot;`-escaped attribute, so decoding it here
  // would split the attribute at the first real quote and hide the title.
  const html = resp.text;
  const errorCode = /"errorCode"\s*:\s*"([^"]*)"/.exec(html)?.[1];
  const reasonCode = /"reasonCode"\s*:\s*"([^"]*)"/.exec(html)?.[1];
  if (errorCode === "NOT_FOUND" || (errorCode === "FORBIDDEN" && reasonCode !== "DOMESTIC_VIDEO")) {
    return base;
  }
  if (errorCode === "FORBIDDEN") {
    throw new Error(`video is geo-blocked (${reasonCode ?? "FORBIDDEN"})`);
  }

  const entries = pageEntries(html);
  const video = asObject(entries?.video) ?? entries;
  if (video?.isDeleted === true) {
    return base;
  }
  const title = titleOf(entries, html);
  return {
    offline: false,
    accountRequired:
      video?.isAuthenticationRequired === true || video?.requiresSubscription === true,
    filename: `${sanitize(title ?? id)}.mp4`,
    entries,
    html,
  };
}

interface Media {
  readonly id: string;
  readonly level: number;
}

function bestMedia(list: readonly JsonObject[]): Media | undefined {
  let best: Media | undefined;
  for (const media of list) {
    if (media.isAvailable !== true) {
      continue;
    }
    const level = String(media.id).includes("low")
      ? -3
      : Number(asObject(media.metadata)?.levelIndex ?? 0);
    if (!best || level < best.level) {
      best = { id: String(media.id), level };
    }
  }
  return best;
}

export default defineHosterPlugin({
  manifest: {
    id: "nicovideo",
    name: "Niconico",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?nicovideo\\.jp/watch/(?:sm|so|nm)?\\d+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return WATCH_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const id = WATCH_URL_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("invalid niconico watch url");
    }
    const page = await fetchWatch(ctx, url, id);
    if (page.accountRequired) {
      throw new Error("this video needs a niconico account");
    }
    return page.offline ? { state: "offline" } : { state: "online", filename: page.filename };
  },

  async resolveDownload(ctx, url) {
    const id = WATCH_URL_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("invalid niconico watch url");
    }
    const page = await fetchWatch(ctx, url, id);
    if (page.offline) {
      throw new Error("video not found");
    }
    if (page.accountRequired) {
      throw new Error("this video needs a niconico account");
    }
    const movie = walk(page.entries, ["media", "delivery", "movie"]);
    const session = asObject(movie?.session);
    const apiInfo = Array.isArray(session?.urls) ? asObject(session.urls[0]) : undefined;
    const apiUrl = stringField(apiInfo, "url");
    if (!movie || !session || !apiUrl) {
      // Newer watch pages only expose split audio/video streams under `media.domand`.
      throw new Error("video stream needs DASH (audio and video are split)");
    }
    const audio = bestMedia(Array.isArray(movie.audios) ? movie.audios.filter(isObject) : []);
    const video = bestMedia(Array.isArray(movie.videos) ? movie.videos.filter(isObject) : []);
    if (!audio || !video) {
      throw new Error("no playable stream found");
    }

    const token = stringField(session, "token");
    const signature = stringField(session, "signature");
    const serviceUserId = stringField(session, "serviceUserId");
    if (!token || !signature || !serviceUserId) {
      throw new Error("niconico session is incomplete");
    }
    let tokenData: JsonObject | undefined;
    try {
      tokenData = asObject(JSON.parse(token));
    } catch {
      tokenData = undefined;
    }
    const recipeId = stringField(tokenData, "recipe_id");
    const playerId = stringField(tokenData, "player_id");
    if (!recipeId || !playerId) {
      throw new Error("niconico session token is invalid");
    }
    const yesNo = (value: unknown): string => (value === true ? "yes" : "no");
    const payload = {
      session: {
        recipe_id: recipeId,
        content_id: "out1",
        content_type: "movie",
        content_src_id_sets: [
          {
            content_src_ids: [
              {
                src_id_to_mux: {
                  video_src_ids: stringArray(session, "videos"),
                  audio_src_ids: stringArray(session, "audios"),
                },
              },
              {
                src_id_to_mux: { video_src_ids: [video.id], audio_src_ids: [audio.id] },
              },
            ],
          },
        ],
        timing_constraint: "unlimited",
        keep_method: { heartbeat: { lifetime: 120_000 } },
        protocol: {
          name: "http",
          parameters: {
            http_parameters: {
              parameters: {
                hls_parameters: {
                  use_well_known_port: yesNo(apiInfo?.isWellKnownPort),
                  use_ssl: yesNo(apiInfo?.isSsl),
                  transfer_preset: "",
                  segment_duration: 6000,
                },
              },
            },
          },
        },
        content_uri: "",
        session_operation_auth: {
          session_operation_auth_by_signature: { token, signature },
        },
        content_auth: {
          auth_type: "ht2",
          content_key_timeout: 600_000,
          service_id: "nicovideo",
          service_user_id: serviceUserId,
        },
        client_info: { player_id: playerId },
        priority: typeof session.priority === "number" ? session.priority : 0,
      },
    };

    const resp = await ctx.http.fetch(`${apiUrl}?_format=json`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: "https://www.nicovideo.jp",
      },
      body: JSON.stringify(payload),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`niconico stream request returned HTTP ${resp.status}`);
    }
    const contentUri = stringField(
      walk(parseJsonObject<JsonObject>(resp.text, "niconico stream"), ["data", "session"]),
      "content_uri",
    );
    if (!contentUri) {
      throw new Error("niconico did not return a stream url");
    }
    const path = splitOriginAndPath(contentUri)?.path ?? contentUri;
    return { url: contentUri, filename: page.filename, hls: !/\.m3u8$/i.test(path) || undefined };
  },
});
