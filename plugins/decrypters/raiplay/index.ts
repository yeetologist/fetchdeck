import {
  decodeHtmlEntities,
  parseJsonObject,
  resolveRelativeUrl,
  splitOriginAndPath,
} from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?(?:raiplay\\.it|raiplay\\.tv|rai\\.it|rai\\.tv|rainews\\.it|raiplaysound\\.it)/.+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PROGRAMMI_RE = /\/programmi\/([^/?#]+)\/?(?:[?#].*)?$/i;

interface Card {
  readonly type?: string;
  readonly is_live?: boolean;
  readonly weblink?: string;
}

interface Episodes {
  readonly seasons?: readonly {
    readonly episodes?: readonly { readonly cards?: readonly Card[] }[];
  }[];
}

interface Video {
  readonly name?: string;
  readonly episode_title?: string;
  readonly season?: string;
  readonly episode?: string;
  readonly track_info?: { readonly date?: string };
  readonly program_info?: { readonly name?: string };
  readonly video?: { readonly content_url?: string };
  readonly audio?: { readonly url?: string };
}

function mediaUrl(rawUrl: string): string {
  const content = rawUrl.replace(/^mms:\/\//i, "http://");
  // HDS manifests carry the same content under the HLS path.
  const hds = /^(https?:\/\/[^/]+\/z\/.+)\.csmil\/manifest\.f4m$/i.exec(content);
  if (hds) {
    return `${hds[1].replace("/z/", "/i/")}/index_1_av.m3u8`;
  }
  return content;
}

function relinkerUrl(relinker: string): string | null {
  const cont = /[?&]cont=([^&#]+)/i.exec(relinker)?.[1];
  const parts = splitOriginAndPath(relinker);
  if (!cont || !parts) {
    return null;
  }
  return `${parts.origin}/relinker/relinkerServlet.htm?cont=${cont}&output=56`;
}

async function followRelinker(ctx: HostContext, relinker: string): Promise<string> {
  const target = relinkerUrl(relinker);
  if (!target) {
    throw new Error("raiplay media url has no cont parameter");
  }
  const resp = await ctx.http.fetch(target);
  if (resp.text.includes("video_no_available.mp4")) {
    throw new Error("raiplay content is geo-blocked or offline");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`raiplay relinker returned HTTP ${resp.status}`);
  }
  const content = /<url type="content"><!\[CDATA\[(https?:\/\/[^\]]+)\]\]>/.exec(resp.text)?.[1];
  if (!content) {
    throw new Error("raiplay relinker returned no media url");
  }
  return mediaUrl(content);
}

function seriesSuffix(season: string | undefined, episode: string | undefined): string {
  const s = /^\d+$/.test(season ?? "") ? `S${(season ?? "").padStart(2, "0")}` : "";
  const e = /^\d+$/.test(episode ?? "") ? `E${(episode ?? "").padStart(2, "0")}` : "";
  return s + e;
}

async function videoLinks(ctx: HostContext, url: string) {
  const jsonUrl = url.replace(/\.html(?:[?#].*)?$/i, ".json");
  const resp = await ctx.http.fetch(jsonUrl);
  if (resp.status === 404) {
    throw new Error("video not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`raiplay video returned HTTP ${resp.status}`);
  }
  const video = parseJsonObject<Video>(resp.text, "raiplay video");
  const relinker = video.video?.content_url ?? video.audio?.url;
  if (!relinker) {
    throw new Error("raiplay video has no media url");
  }
  const target = await followRelinker(ctx, relinker);
  const date = /^\d{4}-\d{2}-\d{2}/.exec(video.track_info?.date ?? "")?.[0];
  let name = date ? `${date}_raitv` : "raitv";
  if (video.program_info?.name) {
    name += `_${video.program_info.name}`;
  }
  if (video.episode_title) {
    name += ` - ${video.episode_title}`;
  }
  const series = seriesSuffix(video.season, video.episode);
  if (series) {
    name += `_${series}`;
  }
  const extension = video.audio?.url && !video.video?.content_url ? ".mp3" : ".mp4";
  return {
    packageName: video.name,
    links: [{ url: target, filename: safeName(name, "raiplay", extension) }],
  };
}

async function episodeLinks(ctx: HostContext, url: string, show: string) {
  const parts = splitOriginAndPath(url);
  if (!parts) {
    throw new Error("invalid raiplay url");
  }
  const page = await ctx.http.fetch(url);
  if (page.status === 404) {
    throw new Error("raiplay show not found");
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`raiplay show returned HTTP ${page.status}`);
  }
  const block = /block="(PublishingBlock-[a-f0-9-]+)"/.exec(page.text)?.[1];
  const set =
    /"id"\s*:\s*"(ContentSet-[a-f0-9-]+)"/.exec(page.text)?.[1] ??
    /set="(ContentSet-[a-f0-9-]+)"/.exec(page.text)?.[1];
  if (!block || !set) {
    throw new Error("raiplay show has no episode list");
  }
  const resp = await ctx.http.fetch(
    `${parts.origin}/programmi/${show}/${block}/${set}/episodes.json`,
  );
  if (resp.status === 404) {
    throw new Error("raiplay show has no episode list");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`raiplay episodes returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<Episodes>(resp.text, "raiplay episodes");
  const urls: string[] = [];
  for (const season of data.seasons ?? []) {
    for (const episode of season.episodes ?? []) {
      for (const card of episode.cards ?? []) {
        const href = card.weblink;
        if (card.type !== "RaiPlay Video Item" || card.is_live === true || !href) {
          continue;
        }
        const absolute = resolveRelativeUrl(url, href);
        if (absolute && !urls.includes(absolute)) {
          urls.push(absolute);
        }
      }
    }
  }
  if (urls.length === 0) {
    throw new Error("raiplay show has no downloadable videos");
  }
  return { packageName: decodeHtmlEntities(show), links: urls };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "raiplay",
    name: "RaiPlay",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (/\/relinker\/relinkerServlet\.htm\?/i.test(url)) {
      const target = await followRelinker(ctx, url);
      return {
        links: [{ url: target, filename: safeName("raiplay", "raiplay", ".mp4") }],
      };
    }
    const show = PROGRAMMI_RE.exec(url)?.[1];
    if (show) {
      return episodeLinks(ctx, url, show);
    }
    return videoLinks(ctx, url);
  },
});
