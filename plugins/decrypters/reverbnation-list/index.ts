import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?reverbnation\\.com/([^/?#]+)/songs(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const CONFIG_RE = /var config\s*=\s*(\{[\s\S]*?\});/;

interface Song {
  readonly name?: string;
  readonly homepage_url?: string;
  readonly artist?: { readonly name?: string };
}

interface Config {
  readonly SONGS_WITH_PAGINATION?: { readonly results?: readonly Song[] };
}

async function config(ctx: HostContext, url: string): Promise<Config> {
  const resp = await ctx.http.fetch(url);
  if (resp.status === 404) {
    throw new Error("reverbnation artist not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`reverbnation returned HTTP ${resp.status}`);
  }
  const json = CONFIG_RE.exec(resp.text)?.[1];
  if (!json) {
    throw new Error("reverbnation page has no config");
  }
  return parseJsonObject<Config>(json, "reverbnation");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "reverbnation-list",
    name: "ReverbNation Artist Songs",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const artist = URL_RE.exec(url)?.[1] ?? "reverbnation";
    const data = await config(ctx, url);
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const song of data.SONGS_WITH_PAGINATION?.results ?? []) {
      const target = song.homepage_url;
      if (!target || seen.has(target)) {
        continue;
      }
      seen.add(target);
      links.push({
        url: target,
        filename: safeName(
          `${song.artist?.name ?? artist} - ${song.name ?? "song"}`,
          "song",
          ".mp3",
        ),
      });
    }
    if (links.length === 0) {
      throw new Error("reverbnation artist has no songs");
    }
    return { packageName: artist, links };
  },
});
