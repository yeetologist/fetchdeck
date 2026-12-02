import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PLAYLIST_URL_RE = /^https?:\/\/(?:www\.)?ted\.com\/playlists\/\d+\/[^/]+/i;
const TALK_URL_RE =
  /^https?:\/\/(?:www\.)?ted\.com\/talks\/(?:(?:lang\/[a-z-]+\/)?[\w_]+|[\w_]+\?language=\w+)/i;
const NEXT_DATA_RE = /id="__NEXT_DATA__" type="application\/json">(\{[\s\S]*?\})<\/script>/;

interface NextPageProps {
  readonly videoData?: VideoData;
  readonly playlist?: {
    readonly title?: string;
    readonly videos?: { readonly nodes?: readonly { readonly canonicalUrl?: string }[] };
  };
}

interface VideoData {
  readonly title?: string;
  readonly id?: number;
  readonly videoPlayerData?: PlayerData;
  readonly playerData?: string;
}

interface PlayerData {
  readonly external?: {
    readonly service?: string;
    readonly code?: string;
    readonly uri?: string;
  };
  readonly resources?: { readonly h264?: readonly StreamResource[] };
}

interface StreamResource {
  readonly bitrate?: string | number;
  readonly file?: string;
}

async function fetchPageProps(ctx: HostContext, url: string): Promise<NextPageProps | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ted.com returned HTTP ${resp.status}`);
  }
  const json = NEXT_DATA_RE.exec(resp.text)?.[1];
  if (!json) {
    return null;
  }
  const root = parseJsonObject<{
    readonly props?: { readonly pageProps?: NextPageProps };
  }>(json, "ted.com");
  return root.props?.pageProps ?? null;
}

function playerData(video: VideoData): PlayerData | null {
  if (video.videoPlayerData) {
    return video.videoPlayerData;
  }
  if (typeof video.playerData === "string") {
    try {
      const parsed: unknown = JSON.parse(video.playerData);
      return parsed !== null && typeof parsed === "object" ? (parsed as PlayerData) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function talkLinks(video: VideoData): DecryptedLink[] {
  const player = playerData(video);
  if (!player) {
    throw new Error("ted.com did not expose the video player data");
  }
  const title = decodeHtmlEntities((video.title ?? "").trim());
  const links: DecryptedLink[] = [];
  const external = player.external;
  if (external?.service?.toLowerCase() === "youtube" && external.code) {
    links.push({ url: `https://www.youtube.com/watch?v=${external.code}` });
  }
  if (external?.uri) {
    links.push({ url: external.uri });
  }
  for (const stream of player.resources?.h264 ?? []) {
    if (!stream.file) {
      continue;
    }
    const bitrate = String(stream.bitrate ?? "").trim();
    links.push({
      url: stream.file,
      filename:
        title.length > 0 ? `${title}${bitrate.length > 0 ? `_${bitrate}` : ""}.mp4` : undefined,
    });
  }
  if (links.length === 0) {
    throw new Error("ted.com has no downloadable stream for this talk");
  }
  return links;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ted",
    name: "TED",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?ted\\.com/talks/(?:(?:lang/[a-zA-Z\\-]+/)?[\\w_]+|[\\w_]+\\?language=\\w+).*$",
      "^https?://(?:www\\.)?ted\\.com/playlists/\\d+/[^/]+.*$",
    ],
  },

  canHandle(url: string): boolean {
    return TALK_URL_RE.test(url) || PLAYLIST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const props = await fetchPageProps(ctx, url);
    if (!props) {
      throw new Error("ted video not found");
    }
    if (PLAYLIST_URL_RE.test(url)) {
      const nodes = props.playlist?.videos?.nodes ?? [];
      const links: DecryptedLink[] = nodes
        .filter((node) => typeof node.canonicalUrl === "string" && node.canonicalUrl.length > 0)
        .map((node) => ({ url: node.canonicalUrl ?? "" }));
      if (links.length === 0) {
        throw new Error("ted playlist has no talks");
      }
      return { packageName: props.playlist?.title?.trim(), links };
    }
    if (!props.videoData) {
      throw new Error("ted video not found");
    }
    // shortcut: progressive h264 resources only; the HLS ladder and subtitles are skipped.
    return { packageName: props.videoData.title?.trim(), links: talkLinks(props.videoData) };
  },
});
