import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CLIP_URL_RE = /^https?:\/\/(?:www\.)?clyp\.it\/([A-Za-z0-9]+)(?:[/?#].*)?$/i;

interface PlaylistAudioFile {
  readonly Title?: string;
  readonly SecureMp3Url?: string;
  readonly Mp3Url?: string;
}

interface PlaylistResponse {
  readonly AudioFiles?: readonly PlaylistAudioFile[];
}

type ClipInfo =
  | { readonly found: false }
  | { readonly found: true; readonly url: string; readonly title?: string };

async function readClip(ctx: HostContext, clipId: string): Promise<ClipInfo> {
  const resp = await ctx.http.fetch(`https://api.clyp.it/${clipId}/playlist`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`clyp.it returned HTTP ${resp.status}`);
  }
  const audio = parseJsonObject<PlaylistResponse>(resp.text, "clyp.it").AudioFiles?.[0];
  const url = audio?.SecureMp3Url || audio?.Mp3Url || `https://a.clyp.it/${clipId}.mp3`;
  return { found: true, url: decodeHtmlEntities(url), title: audio?.Title };
}

function extractClipId(url: string): string | null {
  return CLIP_URL_RE.exec(url)?.[1] ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "clypit",
    name: "Clyp.it",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?clyp\\.it/[A-Za-z0-9]+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return extractClipId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const clipId = extractClipId(url);
    if (!clipId) {
      throw new Error("invalid clyp.it url");
    }
    const clip = await readClip(ctx, clipId);
    if (!clip.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: safeName(clip.title, clipId, ".mp3") };
  },

  async resolveDownload(ctx, url) {
    const clipId = extractClipId(url);
    if (!clipId) {
      throw new Error("invalid clyp.it url");
    }
    const clip = await readClip(ctx, clipId);
    if (!clip.found) {
      throw new Error("clip not found");
    }
    return { url: clip.url, filename: safeName(clip.title, clipId, ".mp3") };
  },
});
