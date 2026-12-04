import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?pony\\.fm/(albums|tracks|playlist)/(\\d+)(?:-[a-z0-9-]+)?/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PonyTrack {
  readonly id?: number;
  readonly title?: string;
  readonly streams?: {
    readonly mp3?: string;
  };
  readonly covers?: {
    readonly original?: string;
  };
}

interface PonyCollection {
  readonly id?: number;
  readonly title?: string;
  readonly track_count?: number;
  readonly tracks?: readonly PonyTrack[];
  readonly covers?: {
    readonly original?: string;
  };
}

interface PonyTrackEnvelope {
  readonly track?: PonyTrack;
  readonly message?: string;
}

interface PonyAlbumEnvelope {
  readonly album?: PonyCollection;
  readonly message?: string;
}

function extensionFromUrl(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot > clean.lastIndexOf("/")) {
    return clean.slice(dot + 1);
  }
  return "png";
}

function pushTrackLinks(out: DecryptedLink[], track: PonyTrack): void {
  const title = track.title?.trim() || String(track.id ?? "track");
  const mp3 = track.streams?.mp3?.trim();
  if (mp3 && /^https?:\/\//i.test(mp3)) {
    out.push({
      url: mp3,
      filename: `${title}.mp3`,
    });
  }
  const cover = track.covers?.original?.trim();
  if (cover && /^https?:\/\//i.test(cover)) {
    out.push({
      url: cover,
      filename: `${title}_cover.${extensionFromUrl(cover)}`,
    });
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ponyfm",
    name: "Pony.fm",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid ponyfm url");
    }
    const kind = match[1].toLowerCase();
    const id = match[2];
    const headers = { Accept: "application/json, text/plain, */*" };

    if (kind === "tracks") {
      const resp = await ctx.http.fetch(`https://pony.fm/api/web/tracks/${id}?log=true`, {
        headers,
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 403 || /Track not found/i.test(resp.text)) {
        throw new Error("ponyfm track not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`ponyfm returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<PonyTrackEnvelope>(resp.text, "ponyfm track");
      if (!data.track) {
        throw new Error("ponyfm track not found");
      }
      const links: DecryptedLink[] = [];
      pushTrackLinks(links, data.track);
      if (links.length === 0) {
        throw new Error("ponyfm track streams missing");
      }
      return {
        packageName: data.track.title?.trim() || undefined,
        links,
      };
    }

    if (kind === "playlist") {
      const resp = await ctx.http.fetch(`https://pony.fm/api/web/playlists/${id}`, { headers });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || /Playlist not found/i.test(resp.text)) {
        throw new Error("ponyfm playlist not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`ponyfm returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<PonyCollection>(resp.text, "ponyfm playlist");
      if (!data.track_count) {
        throw new Error("ponyfm playlist empty or not found");
      }
      const links: DecryptedLink[] = [];
      for (const track of data.tracks ?? []) {
        pushTrackLinks(links, track);
      }
      const title = data.title?.trim() || `playlist-${id}`;
      const cover = data.covers?.original?.trim();
      if (cover && /^https?:\/\//i.test(cover)) {
        links.push({
          url: cover,
          filename: `${title}_cover.${extensionFromUrl(cover)}`,
        });
      }
      return { packageName: title, links };
    }

    const resp = await ctx.http.fetch(`https://pony.fm/api/web/albums/${id}`, { headers });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("ponyfm album not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`ponyfm returned HTTP ${resp.status}`);
    }
    const env = parseJsonObject<PonyAlbumEnvelope>(resp.text, "ponyfm album");
    const album = env.album;
    if (!album?.track_count) {
      throw new Error("ponyfm album empty or not found");
    }
    const links: DecryptedLink[] = [];
    for (const track of album.tracks ?? []) {
      pushTrackLinks(links, track);
    }
    const title = album.title?.trim() || `album-${id}`;
    const cover = album.covers?.original?.trim();
    if (cover && /^https?:\/\//i.test(cover)) {
      links.push({
        url: cover,
        filename: `${title}_cover.${extensionFromUrl(cover)}`,
      });
    }
    return { packageName: title, links };
  },
});
