import { decodeHtmlEntities } from "../../lib/common.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const PAGE_RE = /^https?:\/\/(?:www\.)?bundestag\.de\/mediathek/;
const HLS_URL =
  "https://webtv.bundestag.de/player/macros/_v_q_0_de/_s_embed_fade_old/pl/data/playlist_html.json";

interface VideoInfo {
  readonly title: string;
  readonly url: string;
}

function mp4Link(html: string): string | null {
  const meta = /name="data-downloadUrl" value="(https?:\/\/[^"]*)"/i.exec(html)?.[1];
  if (meta) {
    return decodeHtmlEntities(meta);
  }
  return /"(https?:\/\/[^<>"]+\/ondemand\/[^<>"]+\.mp4[^<>"]*)"/i.exec(html)?.[1] ?? null;
}

function entryZero(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    return (value[0] as Record<string, unknown>) ?? null;
  }
  if (value !== null && typeof value === "object") {
    const map = value as Record<string, unknown>;
    return (map["0"] as Record<string, unknown>) ?? null;
  }
  return null;
}

async function readVideo(ctx: HostContext, url: string): Promise<VideoInfo | null> {
  const contentId = /[?&](?:videoid|ids|id)=(\d+)/i.exec(url)?.[1];
  if (!contentId) {
    return null;
  }
  const resp = await ctx.http.fetch(url);
  if (resp.status === 400 || resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bundestag page returned HTTP ${resp.status}`);
  }
  if (/class="error"/i.test(resp.text)) {
    return null;
  }
  const titleInfo = /<h2><span class="datum">([^<]*)<\/span><br\s*\/?>([^<]*)<\/h2>/.exec(
    resp.text,
  );
  const date = titleInfo?.[1]?.trim() ?? "";
  let title = date && titleInfo?.[2] ? `${date} - ${titleInfo[2].trim()}` : "";
  let videoUrl = mp4Link(resp.text);

  if (!videoUrl) {
    const overlay = await ctx.http.fetch(
      `https://www.bundestag.de/mediathekoverlay?view=main&videoid=${contentId}`,
    );
    if (overlay.status === 404 || overlay.text.length <= 50) {
      return null;
    }
    videoUrl = mp4Link(overlay.text);
  }

  if (!title || !videoUrl) {
    const playlistUrl = `${HLS_URL}?playout=hls&noflash=true&theov=2.83.1&singleton=${contentId}`;
    const playlist = await ctx.http.fetch(playlistUrl);
    if (playlist.status === 404 || playlist.status === 410) {
      return null;
    }
    if (playlist.status < 200 || playlist.status >= 300) {
      throw new Error(`bundestag playlist returned HTTP ${playlist.status}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(playlist.text);
    } catch {
      return null;
    }
    const data = parsed as { pl?: { entries?: unknown } };
    const entry = entryZero(data.pl?.entries);
    const video = entry?.video as Record<string, unknown> | undefined;
    const jsonTitle = typeof entry?.title === "string" ? entry.title.trim() : "";
    const src = typeof video?.src === "string" ? video.src : "";
    if (jsonTitle) {
      title = jsonTitle;
    }
    if (videoUrl) {
      // Keep the progressive URL when the page had one.
    } else if (src) {
      videoUrl = src;
    }
  }

  if (!videoUrl) {
    return null;
  }
  return {
    title: decodeHtmlEntities(title || contentId).trim(),
    url: videoUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "bundestag",
    name: "Bundestag Mediathek",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?bundestag\\.de/mediathek"],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await readVideo(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: `${info.title}.mp4` };
  },

  async resolveDownload(ctx, url) {
    const info = await readVideo(ctx, url);
    if (!info) {
      throw new Error("bundestag video not found");
    }
    // A `.m3u8` path is downloaded as HLS by the host; progressive MP4 is preferred.
    return { url: info.url, filename: `${info.title}.mp4` };
  },
});
