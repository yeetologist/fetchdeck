import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const CLIP_RE = /^https?:\/\/app\.pluralsight\.com\/course-player\?clipId=([a-f0-9-]+)/i;

function extractClipId(url: string): string | null {
  return CLIP_RE.exec(url)?.[1] ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "pluralsight",
    name: "Pluralsight",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://app\\.pluralsight\\.com/course-player\\?clipId=[a-f0-9-]+"],
  },

  canHandle(url: string): boolean {
    return CLIP_RE.test(url);
  },

  async checkOnline(_ctx: HostContext, url: string) {
    // shortcut: Pluralsight requires account cookies; delegate check to yt-dlp.
    // Return unknown for non-replay scenarios.
    const clipId = extractClipId(url);
    if (!clipId) return { state: "offline" };
    return { state: "unknown" };
  },

  async resolveDownload(_ctx: HostContext, url: string) {
    // shortcut: content download requires Pluralsight account + API calls.
    // Return a best-effort URL for yt-dlp to handle.
    const clipId = extractClipId(url);
    if (!clipId) throw new Error("invalid pluralsight clip url");
    throw new Error(`pluralsight clip ${clipId} requires an account — yt-dlp may handle it`);
  },
});
