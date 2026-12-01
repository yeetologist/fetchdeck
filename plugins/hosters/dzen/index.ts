import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.)?(?:dzen\.ru|zen\.yandex\.ru)\/video\/watch\/([a-f0-9]{24})(?:[/?#].*)?$/i;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Every `_params=({...});` blob on the watch page; each holds one part of the page state. */
function pageStates(page: string): JsonObject[] {
  const states: JsonObject[] = [];
  const pattern = /_params=\((\{[\s\S]*?\})\);/g;
  for (const match of page.matchAll(pattern)) {
    try {
      const parsed: unknown = JSON.parse(match[1]);
      if (isObject(parsed)) {
        states.push(parsed);
      }
    } catch {
      // Not page state; ignore.
    }
  }
  return states;
}

/** Depth-first search for the first object where `predicate` holds. */
function findObject(
  value: unknown,
  predicate: (candidate: JsonObject) => boolean,
): JsonObject | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findObject(entry, predicate);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (!isObject(value)) {
    return null;
  }
  if (predicate(value)) {
    return value;
  }
  for (const entry of Object.values(value)) {
    const found = findObject(entry, predicate);
    if (found) {
      return found;
    }
  }
  return null;
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function numericField(source: JsonObject | undefined, key: string): number | undefined {
  const value = source?.[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

interface VideoState {
  readonly hlsMaster: string;
  readonly title?: string;
  readonly sizeBytes?: number;
}

/** The stream object carries the playlists; its siblings carry the title and an exact size. */
function readVideoState(states: readonly JsonObject[]): VideoState | null {
  const video = findObject(
    states,
    (candidate) =>
      Array.isArray(candidate.streams) &&
      candidate.streams.some((stream) => typeof stream === "string" && stream.includes(".m3u8")),
  );
  if (!video) {
    return null;
  }
  const streams = (video.streams as readonly unknown[]).filter(
    (stream): stream is string => typeof stream === "string",
  );
  const hlsMaster = streams.find((stream) => stream.includes(".m3u8"));
  if (!hlsMaster) {
    return null;
  }
  const singleStream = findObject(
    video.rawStreams,
    (candidate) => typeof candidate.Title === "string",
  );
  const info = findObject(
    states,
    (candidate) => typeof candidate.channelOwnerUid === "string" && isObject(candidate.video),
  );
  const quality = isObject(video.bestQualityInfo) ? video.bestQualityInfo : undefined;
  const sizeBytes =
    numericField(quality, "sizeInBytes") ??
    (numericField(video, "duration") !== undefined
      ? // Fallback estimate at 1080p bitrate, as the site does not always publish a size.
        Math.round((numericField(video, "duration") ?? 0) * 1405854) / 8
      : undefined);
  return {
    hlsMaster,
    title:
      stringField(singleStream, "Title") ??
      stringField(info, "title") ??
      stringField(video, "title"),
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "dzen",
    name: "Dzen",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?(?:dzen\\.ru|zen\\.yandex\\.ru)/video/watch/[a-f0-9]{24}(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const videoId = VIDEO_URL_RE.exec(url)?.[1];
    if (!videoId) {
      throw new Error("invalid dzen video url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dzen returned HTTP ${resp.status}`);
    }
    const state = readVideoState(pageStates(resp.text));
    if (!state) {
      return { state: "offline" };
    }
    const title = state.title ? decodeHtmlEntities(state.title) : videoId;
    return { state: "online", filename: `${title}.mp4`, sizeBytes: state.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const videoId = VIDEO_URL_RE.exec(url)?.[1];
    if (!videoId) {
      throw new Error("invalid dzen video url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dzen returned HTTP ${resp.status}`);
    }
    const state = readVideoState(pageStates(resp.text));
    if (!state) {
      throw new Error("video not found");
    }
    const title = state.title ? decodeHtmlEntities(state.title) : videoId;
    // The core downloads HLS playlists itself; the master playlist lists every quality.
    return { url: state.hlsMaster, filename: `${title}.mp4` };
  },
});
