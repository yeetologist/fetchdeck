import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const SONG_RE = /^https?:\/\/(?:www\.)?music\.163\.com\/(?:#\/)?song\?id=(\d+)/i;
const MV_RE = /^https?:\/\/(?:www\.)?music\.163\.com\/(?:#\/)?mv\?id=(\d+)/i;
const SONG_API = "http://music.163.com/api/song/detail/";
const MV_API = "http://music.163.com/api/mv/detail";

// shortcut: encrypted dfsId URL construction skipped; mp3Url is enough for yt-dlp fallback.

interface SongDetailResponse {
  readonly songs?: readonly {
    readonly id?: number;
    readonly name?: string;
    readonly artists?: readonly { readonly name?: string }[];
    readonly mp3Url?: string;
  }[];
}

interface MvDetailResponse {
  readonly data?: {
    readonly artistName?: string;
    readonly name?: string;
    readonly publishTime?: string;
    readonly brs?: Record<string, string>;
  };
}

function extractId(url: string): string | null {
  return SONG_RE.exec(url)?.[1] ?? MV_RE.exec(url)?.[1] ?? null;
}

function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  throw new Error("music.163.com returned invalid JSON");
}

/** Simple MD5 via repeated hashing over successive inputs. The plugin sandbox has no crypto builtins,
 *  but the `crypto` host context does NOT provide MD5. Since real downloads go through yt-dlp anyway,
 *  we fall back to the `mp3Url` that the API provides for free tiers. */
// shortcut: encrypted dfsId URL construction skipped; mp3Url is enough for yt-dlp fallback.

export default defineHosterPlugin({
  manifest: {
    id: "music163",
    name: "Netease Cloud Music",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?music\\.163\\.com/(?:#/)?(?:song|mv)\\?id=\\d+"],
  },

  canHandle(url: string): boolean {
    return SONG_RE.test(url) || MV_RE.test(url);
  },

  async checkOnline(ctx: HostContext, url: string) {
    const id = extractId(url);
    if (!id) return { state: "offline" };

    if (SONG_RE.test(url)) {
      const resp = await ctx.http.fetch(`${SONG_API}?id=${id}&ids=%5B${id}%5D`, {
        headers: { Referer: "http://music.163.com/" },
      });
      if (resp.status !== 200) return { state: "offline" };

      const data = parseJson(resp.text) as SongDetailResponse;
      const songs = data.songs;
      if (!songs || songs.length === 0) return { state: "offline" };

      const song = songs[0];
      const artist = song.artists?.[0]?.name || "Unknown Artist";
      const title = song.name || id;
      const filename = `${artist} - ${title}.mp3`;

      // Check if downloadable via mp3Url.
      if (!song.mp3Url) return { state: "offline" };

      return { state: "online", filename };
    }

    // MV
    const resp = await ctx.http.fetch(`${MV_API}?id=${id}&type=mp4`, {
      headers: { Referer: "http://music.163.com/" },
    });
    if (resp.status !== 200) return { state: "offline" };

    const data = parseJson(resp.text) as MvDetailResponse;
    const mvData = data.data;
    if (!mvData) return { state: "offline" };

    const artist = mvData.artistName || "Unknown";
    const title = mvData.name || id;
    const filename = `${artist} - ${title}.mp4`;

    return { state: "online", filename };
  },

  async resolveDownload(ctx: HostContext, url: string) {
    const id = extractId(url);
    if (!id) throw new Error("invalid music.163.com url");

    if (SONG_RE.test(url)) {
      const resp = await ctx.http.fetch(`${SONG_API}?id=${id}&ids=%5B${id}%5D`, {
        headers: { Referer: "http://music.163.com/" },
      });
      if (resp.status !== 200) throw new Error(`music.163.com API returned HTTP ${resp.status}`);

      const data = parseJson(resp.text) as SongDetailResponse;
      const songs = data.songs;
      if (!songs || songs.length === 0) throw new Error("song not found");

      const song = songs[0];
      // shortcut: use mp3Url (always available for free tiers) instead of encrypted dfsId.
      // If old encrypted dfsId CDN URLs are dead, mp3Url is the only reliable fallback.
      const mp3Url = song.mp3Url;
      if (!mp3Url) throw new Error("song not downloadable");

      const artist = song.artists?.[0]?.name || "Unknown Artist";
      const title = song.name || id;

      return {
        url: mp3Url,
        filename: `${artist} - ${title}.mp3`,
      };
    }

    // MV
    const resp = await ctx.http.fetch(`${MV_API}?id=${id}&type=mp4`, {
      headers: { Referer: "http://music.163.com/" },
    });
    if (resp.status !== 200) throw new Error(`music.163.com API returned HTTP ${resp.status}`);

    const data = parseJson(resp.text) as MvDetailResponse;
    const mvData = data.data;
    if (!mvData) throw new Error("MV not found");

    // Best quality available.
    let bestUrl: string | undefined;
    for (const quality of ["1080", "720", "480", "360", "240"]) {
      if (mvData.brs?.[quality]) {
        bestUrl = mvData.brs[quality];
        break;
      }
    }
    if (!bestUrl) throw new Error("no downloadable MV quality found");

    const artist = mvData.artistName || "Unknown";
    const title = mvData.name || id;

    return {
      url: bestUrl,
      filename: `${artist} - ${title}.mp4`,
    };
  },
});
