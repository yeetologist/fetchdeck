import { parseHumanSize } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hearthis\\.at/([^/]+)/([A-Za-z0-9\\-.]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TITLE_RE = /<title>\s*([^<>]*?)\s*\|[^<>]+<\/title>/i;
const OG_AUDIO_RE = /<meta[^>]+(?:property|name)=["']og:audio["'][^>]*content=["']([^"']+)["']/i;
const OG_AUDIO_REV_RE =
  /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:audio["']/i;
const STREAM_LINK_RE = /data-(?:mp3|src)\s*=\s*"([^"]+)"/g;
const DOWNLOAD_BUTTON_RE = /<(?:a|button)\b[^>]*data-player-action="download"[^>]*>/i;
const BUTTON_HREF_RE = /\shref="(https?:\/\/[^"]+)"/i;
const BUTTON_SIZE_RE = /aria-label="[^"]*\(\s*([^)"]+?)\s*\)"/i;

interface PageInfo {
  readonly found: boolean;
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly downloadUrl?: string;
}

async function inspect(ctx: HostContext, url: string): Promise<PageInfo> {
  const nameMatch = URL_RE.exec(url);
  const fallbackTitle = safeName(
    nameMatch ? `${nameMatch[1]} - ${nameMatch[2]}` : undefined,
    "audio",
    ".mp3",
  );
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /\/search\//i.test(resp.finalUrl)) {
    return { found: false, filename: fallbackTitle };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hearthis returned HTTP ${resp.status}`);
  }

  const title = TITLE_RE.exec(resp.text)?.[1];
  const filename = title ? safeName(title, "audio", ".mp3") : fallbackTitle;

  const button = DOWNLOAD_BUTTON_RE.exec(resp.text)?.[0];
  const locked = button?.includes("data-lock=") === true;
  const sizeBytes = parseHumanSize(button ? BUTTON_SIZE_RE.exec(button)?.[1] : undefined);

  let downloadUrl: string | undefined;
  const official = !locked ? BUTTON_HREF_RE.exec(button ?? "")?.[1] : undefined;
  if (official) {
    downloadUrl = official;
  } else {
    const ogAudio = OG_AUDIO_RE.exec(resp.text)?.[1] ?? OG_AUDIO_REV_RE.exec(resp.text)?.[1];
    if (ogAudio) {
      downloadUrl = ogAudio;
    } else {
      for (const match of resp.text.matchAll(STREAM_LINK_RE)) {
        if (!match[1].includes("/untitled/")) {
          downloadUrl = match[1];
          break;
        }
      }
    }
  }
  return { found: true, filename, sizeBytes, downloadUrl };
}

export default defineHosterPlugin({
  manifest: {
    id: "hearthis",
    name: "hearthis.at",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await inspect(ctx, url);
    return info.found
      ? { state: "online", filename: info.filename, sizeBytes: info.sizeBytes }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await inspect(ctx, url);
    if (!info.found || !info.downloadUrl) {
      throw new Error("hearthis track not found");
    }
    return { url: info.downloadUrl, filename: info.filename };
  },
});
