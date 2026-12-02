import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ALBUM_RE = /^https?:\/\/(?:www\.)?music\.163\.com\/(?:#\/)?album\?id=(\d+)/i;
const ARTIST_RE = /^https?:\/\/(?:www\.)?music\.163\.com\/(?:#\/)?artist\/album\?id=(\d+)/i;
const PLAYLIST_RE = /^https?:\/\/(?:www\.)?music\.163\.com\/(?:#\/)?playlist\?id=(\d+)/i;

function extractId(url: string): string | null {
  return ALBUM_RE.exec(url)?.[1] ?? ARTIST_RE.exec(url)?.[1] ?? PLAYLIST_RE.exec(url)?.[1] ?? null;
}

function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  throw new Error("music.163.com returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "music163-list",
    name: "Netease Cloud Music Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?music\\.163\\.com/(?:#/)?(?:album\\?id=|artist/album\\?id=|playlist\\?id=)\\d+",
    ],
  },

  canHandle(url: string): boolean {
    return ALBUM_RE.test(url) || ARTIST_RE.test(url) || PLAYLIST_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const id = extractId(url);
    if (!id) throw new Error("invalid music.163.com url");

    const headers = { Referer: "http://music.163.com/" };

    // Artist → list of albums.
    if (ARTIST_RE.test(url)) {
      const resp = await ctx.http.fetch(
        `http://music.163.com/api/artist/albums/${id}?id=${id}&offset=0&total=true&limit=1000`,
        { headers },
      );
      if (isChallenge(resp)) throw blockedError();
      if (resp.status !== 200) throw new Error(`music.163.com API returned HTTP ${resp.status}`);

      const data = parseJson(resp.text);
      const hotAlbums = data.hotAlbums as Array<{ id?: number }> | undefined;
      if (!hotAlbums || hotAlbums.length === 0) throw new Error("no albums found");

      const links = hotAlbums
        .filter((a) => typeof a.id === "number")
        .map((a) => ({ url: `http://music.163.com/album?id=${a.id}` }));

      return { packageName: `Artist ${id}`, links };
    }

    // Playlist.
    if (PLAYLIST_RE.test(url)) {
      const resp = await ctx.http.fetch(`http://music.163.com/api/playlist/detail?id=${id}`, {
        headers,
      });
      if (isChallenge(resp)) throw blockedError();
      if (resp.status !== 200) throw new Error(`music.163.com API returned HTTP ${resp.status}`);

      const data = parseJson(resp.text);
      const result = data.result as Record<string, unknown> | undefined;
      if (!result) throw new Error("playlist not found");

      const tracks = result.tracks as Array<{ id?: number; name?: string }> | undefined;
      const playlistName = String(result.name || id);
      const creator = (result.creator as { nickname?: string } | undefined)?.nickname || "";
      const pkgName = creator ? `${creator} - ${playlistName}` : playlistName;

      if (!tracks || tracks.length === 0) throw new Error("playlist is empty");

      const links = tracks
        .filter((t) => typeof t.id === "number")
        .map((t) => ({
          url: `http://music.163.com/song?id=${t.id}`,
          filename: t.name ? `${t.name}.mp3` : undefined,
        }));

      return { packageName: pkgName, links };
    }

    // Album (default).
    const resp = await ctx.http.fetch(`http://music.163.com/api/album/${id}/`, { headers });
    if (isChallenge(resp)) throw blockedError();
    if (resp.status !== 200) throw new Error(`music.163.com API returned HTTP ${resp.status}`);

    const data = parseJson(resp.text);
    const album = data.album as Record<string, unknown> | undefined;
    if (!album) throw new Error("album not found");

    const songs = album.songs as Array<{ id?: number; name?: string }> | undefined;
    const albumName = String(album.name || id);
    const artist = (album.artist as { name?: string } | undefined)?.name || "Unknown Artist";
    const pkgName = `${artist} - ${albumName}`;

    if (!songs || songs.length === 0) throw new Error("album is empty");

    let counter = 0;
    const pad = songs.length >= 100 ? 3 : 2;
    const links = songs
      .filter((s) => typeof s.id === "number")
      .map((s) => {
        counter++;
        const trackNum = String(counter).padStart(pad, "0");
        return {
          url: `http://music.163.com/song?id=${s.id}`,
          filename: s.name ? `${trackNum}_${s.name}.mp3` : undefined,
        };
      });

    return { packageName: pkgName, links };
  },
});
