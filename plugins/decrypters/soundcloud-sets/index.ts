import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const SET_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([A-Za-z0-9_-]+)\/(?:sets|albums)\/([A-Za-z0-9_-]+)/i;
const HYDRATION_RE = /window\.__sc_hydration\s*=\s*(\[.*?\]);/;
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]+/g;

interface PlaylistTrack {
  readonly title?: string;
  readonly permalink_url?: string;
}

interface Playlist {
  readonly kind?: string;
  readonly title?: string;
  readonly secret_token?: string;
  readonly user?: { readonly username?: string };
  readonly tracks?: readonly PlaylistTrack[];
}

interface Hydratable {
  readonly hydratable?: string;
  readonly data?: unknown;
}

function cleanFilename(value: string): string {
  return value.replace(ILLEGAL_FILENAME_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
}

export default defineDecrypterPlugin({
  manifest: {
    id: "soundcloud-sets",
    name: "SoundCloud Sets",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.|m\\.)?soundcloud\\.com/[A-Za-z0-9_-]+/(?:sets|albums)/[A-Za-z0-9_-]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return SET_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!SET_URL_RE.test(url)) {
      throw new Error("invalid soundcloud set url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("soundcloud set not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`soundcloud returned HTTP ${resp.status}`);
    }
    const hydration = HYDRATION_RE.exec(resp.text);
    if (!hydration) {
      throw new Error("soundcloud set page had no playlist data");
    }
    const entries = JSON.parse(hydration[1]) as readonly Hydratable[];
    const playlist = entries.find((entry) => entry.hydratable === "playlist")?.data as
      | Playlist
      | undefined;
    if (!playlist) {
      throw new Error("soundcloud set not found");
    }
    const artist = playlist.user?.username ?? "";
    // shortcut: only the tracks this page already lists; sets with more than one API page are cut
    // short (the page shows the first page of a very long set).
    const links = (playlist.tracks ?? [])
      .filter((track) => typeof track.permalink_url === "string")
      .map((track) => {
        const title = cleanFilename(track.title ?? "");
        const prefix = artist.length > 0 ? `${cleanFilename(artist)} - ` : "";
        return {
          url: track.permalink_url as string,
          filename: `${prefix}${title.length > 0 ? title : "track"}.mp3`,
        };
      });
    return {
      packageName: cleanFilename(playlist.title ?? "") || undefined,
      links,
    };
  },
});
