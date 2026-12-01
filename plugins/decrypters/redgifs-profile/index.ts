import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const PROFILE_PATTERN = "^https?://(?:www\\.)?redgifs\\.com/users/([\\w.-]+)/?(?:[?#].*)?$";
const PROFILE_RE = new RegExp(PROFILE_PATTERN, "i");
const API = "https://api.redgifs.com/v2";
const PAGE_SIZE = 80;
// shortcut: stops after MAX_PAGES (4000 items), raise it if bigger profiles show up.
const MAX_PAGES = 50;

interface Gif {
  readonly id: string;
  readonly urls?: { readonly hd?: string; readonly sd?: string };
}

interface SearchPage {
  readonly gifs?: readonly Gif[];
  readonly pages?: number;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "redgifs-profile",
    name: "RedGIFs profile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [PROFILE_PATTERN],
  },

  canHandle(url: string): boolean {
    return PROFILE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const user = PROFILE_RE.exec(url)?.[1];
    if (!user) {
      throw new Error("invalid redgifs profile url");
    }
    const auth = await ctx.http.fetch(`${API}/auth/temporary`);
    const token = parseJsonObject<{ token?: string }>(auth.text, "redgifs auth").token;
    if (!token) {
      throw new Error("redgifs auth token missing");
    }
    const links: DecryptedLink[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const resp = await ctx.http.fetch(
        `${API}/users/${encodeURIComponent(user.toLowerCase())}/search?order=new&page=${page}&count=${PAGE_SIZE}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404) {
        throw new Error("redgifs user not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`redgifs returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<SearchPage>(resp.text, "redgifs search");
      for (const gif of data.gifs ?? []) {
        const media = gif.urls?.hd ?? gif.urls?.sd;
        if (media) {
          links.push({ url: media, filename: `${gif.id}.mp4` });
        }
      }
      if (page >= (data.pages ?? 1)) {
        break;
      }
    }
    if (links.length === 0) {
      throw new Error("no media found on redgifs profile");
    }
    return { packageName: user, links };
  },
});
