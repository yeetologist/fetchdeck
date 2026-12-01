import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SONG_URL_RE =
  /^https?:\/\/(?:www\.)?(?:suno\.com|suno\.ai)\/song\/([a-f0-9-]{32,36})(?:[/?#].*)?$/i;
const CDN_BASE = "https://cdn1.suno.ai";

/** Page id as a bare 32-character hex hash, or null when the id is malformed. */
function songHash(url: string): string | null {
  const raw = SONG_URL_RE.exec(url)?.[1];
  if (!raw) {
    return null;
  }
  const hash = raw.replace(/-/g, "").toLowerCase();
  return /^[a-f0-9]{32}$/.test(hash) ? hash : null;
}

function metaContent(html: string, property: string): string | undefined {
  for (const tag of html.match(/<meta[^>]*>/gi) ?? []) {
    if (!new RegExp(`property="${property}"`, "i").test(tag)) {
      continue;
    }
    const content = /content="([^"]*)"/i.exec(tag)?.[1];
    if (content) {
      return decodeHtmlEntities(content);
    }
  }
  return undefined;
}

function pageTitle(html: string): string | undefined {
  const raw = /<title>([^<]+)<\/title>/i.exec(html)?.[1];
  if (!raw) {
    return undefined;
  }
  const title = decodeHtmlEntities(raw)
    .trim()
    .replace(/ \| Suno\s*$/i, "")
    .replace(/[\\/:*?"<>|]+/g, " ");
  return title.length > 0 ? title : undefined;
}

interface SongPage {
  readonly found: boolean;
  readonly filename: string;
  readonly audioUrl: string;
}

async function fetchSong(ctx: HostContext, url: string, hash: string): Promise<SongPage> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false, filename: "", audioUrl: "" };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`suno returned HTTP ${resp.status}`);
  }
  return {
    found: true,
    filename: `${pageTitle(resp.text) ?? hash}.mp3`,
    audioUrl: metaContent(resp.text, "og:audio") ?? `${CDN_BASE}/${hash}.mp3`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "suno",
    name: "Suno",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?(?:suno\\.com|suno\\.ai)/song/[a-f0-9-]{32,36}(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return songHash(url) !== null;
  },

  async checkOnline(ctx, url) {
    const hash = songHash(url);
    if (!hash) {
      throw new Error("invalid suno song id");
    }
    const page = await fetchSong(ctx, url, hash);
    return page.found ? { state: "online", filename: page.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const hash = songHash(url);
    if (!hash) {
      throw new Error("invalid suno song id");
    }
    const page = await fetchSong(ctx, url, hash);
    if (!page.found) {
      throw new Error("song not found");
    }
    return { url: page.audioUrl, filename: page.filename };
  },
});
