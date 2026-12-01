import { hlsVariants } from "../../lib/hls.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PAGE_URL_RE =
  /^https?:\/\/(?:www\.)?redbull\.com\/[a-z]{2}-[a-z]{2}\/(episodes|films)\/([\w-]+)(?:[/?#].*)?$/i;
const LOOKUP_URL = "https://www.redbull.com/v3/api/graphql/v1/v3/feed/de-DE%3Ede-INT";
const LOCALE_MIXING = "de-DE%3Ede-INT";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function numberField(source: JsonObject | undefined, key: string): number | undefined {
  const value = source?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

async function getJson(
  ctx: HostContext,
  url: string,
): Promise<{ status: number; data?: JsonObject }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { status: resp.status };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`redbull api returned HTTP ${resp.status}`);
  }
  try {
    const parsed: unknown = JSON.parse(resp.text);
    return { status: resp.status, data: isObject(parsed) ? parsed : undefined };
  } catch {
    return { status: resp.status };
  }
}

function mainTitle(entries: JsonObject): string {
  const parts: string[] = [stringField(entries, "title") ?? "Red Bull video"];
  const season = numberField(entries, "seasonNumber");
  const episode = numberField(entries, "episodeNumber");
  if (season !== undefined && episode !== undefined) {
    const pad = (value: number) => value.toString().padStart(2, "0");
    parts.push(`S${pad(season)}E${pad(episode)}`);
  }
  const subtitle = stringField(entries, "subHeading");
  if (subtitle) {
    parts.push(subtitle);
  }
  return parts.join(" - ");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "redbull",
    name: "Red Bull TV",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?redbull\\.com/[a-z]{2}-[a-z]{2}/(?:episodes|films)/[\\w-]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return PAGE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = PAGE_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid redbull url");
    }
    const mediaType = match[1].toLowerCase();
    const internalType = mediaType === "episodes" ? "episode-videos" : "films";
    const lookup = await getJson(
      ctx,
      `${LOOKUP_URL}?filter[type]=${internalType}&filter[uriSlug]=${encodeURIComponent(match[2])}&disableUsageRestrictions=true&rb3Schema=v1:urlLookup&rb3CountryCode=de`,
    );
    const translations = isObject(lookup.data?.data) ? lookup.data.data.translations : undefined;
    const videoId = Array.isArray(translations)
      ? stringField(isObject(translations[0]) ? translations[0] : undefined, "id")
      : undefined;
    if (!videoId) {
      throw new Error("video not found");
    }

    const playerUrl =
      mediaType === "episodes"
        ? `https://api-player.redbull.com/rbcom/episodewithplaylist?videoId=${encodeURIComponent(videoId)}`
        : `https://api-player.redbull.com/rbcom/vodwithplaylist?videoId=${encodeURIComponent(videoId)}&scoring=featuredFresh&disableUsageRestrictions=false&playlistItems=20&localeMixing=${LOCALE_MIXING}&relatedTo=${encodeURIComponent(videoId)}&spaces=redbull_com%2Crbtv%2Credbullmusic`;
    const player = await getJson(ctx, playerUrl);
    if (!player.data) {
      throw new Error("video not found");
    }
    const title = mainTitle(player.data);
    const masterUrl = stringField(player.data, "videoUrl");
    if (!masterUrl) {
      throw new Error("no video stream available");
    }

    const master = await ctx.http.fetch(masterUrl);
    if (isChallenge(master)) {
      throw blockedError();
    }
    if (master.status < 200 || master.status >= 300) {
      throw new Error(`redbull stream returned HTTP ${master.status}`);
    }
    const variants = hlsVariants(masterUrl, master.text);
    if (variants.length === 0) {
      // A media playlist is already a single quality.
      return { packageName: title, links: [{ url: masterUrl, filename: `${title}.mp4` }] };
    }
    return {
      packageName: title,
      links: variants.map((variant) => ({
        url: variant.url,
        filename: `${title}_${variant.height}p.mp4`,
      })),
    };
  },
});
