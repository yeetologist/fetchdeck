import { parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const RECORDING_URL_RE =
  /^https?:\/\/([a-z0-9-]+\.)?(?:zoom\.us|zoom\.com)\/rec\/(?:play|share)\/([A-Za-z0-9\-_.]+)(?:[/?#].*)?$/i;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseObject(text: string): JsonObject | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function textField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

interface RecordingInfo {
  readonly directUrl: string;
  readonly topic?: string;
  readonly displayFileName?: string;
  readonly sizeBytes?: number;
}

type RecordingOutcome =
  | { readonly found: false }
  | { readonly found: true; readonly info: RecordingInfo };

/** `{"status":false,"errorCode":3301}` means the recording is gone and is handled by the caller. */
function checkApiErrors(entries: JsonObject): void {
  if (entries.status === false) {
    const code = typeof entries.errorCode === "number" ? entries.errorCode : undefined;
    const message = textField(entries, "errorMessage") ?? "zoom recording error";
    throw new Error(`zoom API error ${code ?? "unknown"}: ${message}`);
  }
}

async function fetchRecordingInfo(
  ctx: HostContext,
  origin: string,
  fileId: string,
  pageUrl: string,
): Promise<RecordingOutcome> {
  const query = [
    "canPlayFromShare=true",
    "from=share_recording_detail",
    "continueMode=true",
    "componentName=rec-play",
    `originRequestUrl=${encodeURIComponent(pageUrl)}`,
  ].join("&");
  const resp = await ctx.http.fetch(
    `${origin}/nws/recording/1.0/play/info/${encodeURIComponent(fileId)}?${query}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const entries = parseObject(resp.text);
  if (!entries) {
    throw new Error(`zoom recording info returned HTTP ${resp.status} without JSON`);
  }
  if (entries.status === false && entries.errorCode === 3301) {
    return { found: false };
  }
  checkApiErrors(entries);
  const result = isObject(entries.result) ? entries.result : undefined;
  const componentName = textField(result, "componentName");
  if (componentName === "play-forbidden" || componentName === "vanity-url-check") {
    return { found: false };
  }
  if (result?.hasValidToken === false) {
    throw new Error("recording requires registration or a zoom account");
  }
  if (componentName === "need-password") {
    // shortcut: recordings with a passcode need a password prompt; upgrade when the host API can ask for one.
    throw new Error("recording is password protected");
  }
  const directUrl = textField(result, "viewMp4Url");
  if (!directUrl) {
    throw new Error("zoom recording info has no download url");
  }
  const meet = isObject(result?.meet) ? result.meet : undefined;
  const recording = isObject(result?.recording) ? result.recording : undefined;
  return {
    found: true,
    info: {
      directUrl,
      topic: textField(meet, "topic"),
      displayFileName: textField(recording, "displayFileName"),
      sizeBytes: parseHumanSize(textField(recording, "fileSizeInMB")),
    },
  };
}

function recordingFilename(base: string, info: RecordingInfo): string {
  const parts = [info.topic, info.displayFileName].filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  if (parts.length === 0) {
    return `${base}.mp4`;
  }
  return `${parts
    .join(" - ")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .trim()}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "zoom",
    name: "Zoom",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:[A-Za-z0-9-]+\\.)?(?:zoom\\.us|zoom\\.com)/rec/(?:play|share)/[A-Za-z0-9\\-_.]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return RECORDING_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = RECORDING_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid zoom recording url");
    }
    const origin = `${new URL(url).protocol}//${new URL(url).host}`;
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zoom returned HTTP ${resp.status}`);
    }
    if (/class="error-message"/i.test(resp.text)) {
      return { state: "offline" };
    }
    const fileId = /fileId\s*:\s*["']([^"']+)["']/.exec(resp.text)?.[1];
    if (!fileId) {
      // shortcut: only the file-id flow is ported; page-only and passcode recordings stay unsupported.
      throw new Error("zoom page carries no recording file id");
    }
    const outcome = await fetchRecordingInfo(ctx, origin, fileId, url);
    if (!outcome.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: recordingFilename(match[2], outcome.info),
      sizeBytes: outcome.info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = RECORDING_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid zoom recording url");
    }
    const origin = `${new URL(url).protocol}//${new URL(url).host}`;
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || /class="error-message"/i.test(resp.text)) {
      throw new Error("recording not found");
    }
    const fileId = /fileId\s*:\s*["']([^"']+)["']/.exec(resp.text)?.[1];
    if (!fileId) {
      throw new Error("zoom page carries no recording file id");
    }
    const outcome = await fetchRecordingInfo(ctx, origin, fileId, url);
    if (!outcome.found) {
      throw new Error("recording not found");
    }
    return {
      url: outcome.info.directUrl,
      filename: recordingFilename(match[2], outcome.info),
    };
  },
});
