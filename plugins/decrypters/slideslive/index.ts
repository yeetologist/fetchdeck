import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?slideslive\\.com/(\\d+)/([\\w-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

function tag(m3u8: string, name: string): string | undefined {
  return new RegExp(`#EXT-SL-VOD-${name}:(\\S+)`).exec(m3u8)?.[1];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "slideslive",
    name: "SlidesLive",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const m = URL_RE.exec(url);
    if (!m) {
      throw new Error("invalid slideslive url");
    }
    const [, id, slug] = m;
    const page = await ctx.http.fetch(url);
    if (isChallenge(page)) {
      throw blockedError();
    }
    if (page.status === 404) {
      throw new Error("slideslive presentation not found");
    }
    const token = /data-player-token="([^"]+)/.exec(page.text)?.[1];
    const slidesHost = /slideslive_on_the_fly_resized_slides_host":"([^"]+)/.exec(page.text)?.[1];
    if (!token || !slidesHost) {
      throw new Error("slideslive player data missing");
    }
    const rawTitle = /<meta[^>]+name="twitter:title"[^>]+content="([^"]*)"/.exec(page.text)?.[1];
    const title = decodeHtmlEntities(rawTitle ?? slug.replace(/-/g, " ")).trim();
    const player = await ctx.http.fetch(
      `https://slideslive.com/player/${id}?player_token=${encodeURIComponent(token)}`,
    );
    const service = tag(player.text, "VIDEO-SERVICE-NAME")?.toLowerCase();
    const videoId = tag(player.text, "VIDEO-ID");
    if (!videoId) {
      throw new Error("slideslive player has no video id");
    }
    const links: DecryptedLink[] = [];
    if (service === "youtube") {
      links.push(`https://www.youtube.com/watch?v=${videoId}`);
    } else if (service === "yoda") {
      const servers = JSON.parse(tag(player.text, "VIDEO-SERVERS") ?? "[]") as string[];
      if (servers[0]) {
        links.push({
          url: `https://${servers[0]}/${videoId}/master.m3u8`,
          filename: `${title}.mp4`,
        });
      }
    }
    const slide = (name: string) =>
      `https://${slidesHost}/${id}/slides/original/${name}.png?class=432`;
    const xmlUrl = tag(player.text, "SLIDES-XML-URL");
    const jsonUrl = tag(player.text, "SLIDES-JSON-URL");
    const headers = { Origin: "https://slideslive.com", Accept: "application/json" };
    let names: string[] = [];
    if (xmlUrl) {
      const xml = await ctx.http.fetch(xmlUrl, { headers });
      names = [...xml.text.matchAll(/<slideName>([^<]+)<\/slideName>/g)].map((x) => x[1]);
    }
    if (names.length === 0 && jsonUrl) {
      const json = await ctx.http.fetch(jsonUrl, { headers });
      const slides =
        parseJsonObject<{ slides?: { image?: { name?: string } }[] }>(json.text, "slides").slides ??
        [];
      names = slides.flatMap((s) => (s.image?.name ? [s.image.name] : []));
    }
    if (!xmlUrl && !jsonUrl) {
      throw new Error("slideslive player has no slides");
    }
    links.push(...names.map(slide));
    return { packageName: title, links };
  },
});
