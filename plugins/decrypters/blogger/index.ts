import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?blogger\.com\/video\.g\?token=[a-zA-Z0-9\-_]+/i;
const VIDEO_CONFIG_RE = /var VIDEO_CONFIG = (\{[\s\S]*?\});/;

interface VideoStream {
  readonly play_url?: string;
  readonly format_id?: string;
  readonly format_name?: string;
}

interface VideoConfig {
  readonly iframe_id?: string;
  readonly streams?: readonly VideoStream[];
}

async function fetchConfig(ctx: HostContext, url: string): Promise<VideoConfig | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status !== 200) {
    // Blogger answers 400 or 404 for expired tokens.
    return null;
  }
  const json = VIDEO_CONFIG_RE.exec(resp.text)?.[1];
  if (!json) {
    return null;
  }
  try {
    return JSON.parse(json) as VideoConfig;
  } catch {
    throw new Error("blogger returned invalid video config");
  }
}

/** `blogger.com/video.g?token=…` player pages: every stream in `VIDEO_CONFIG` is a progressive MP4. */
export default defineDecrypterPlugin({
  manifest: {
    id: "blogger",
    name: "Blogger Video",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:[a-z0-9-]+\\.)?blogger\\.com/video\\.g\\?token=[a-zA-Z0-9\\-_]+.*$",
    ],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const config = await fetchConfig(ctx, url);
    if (!config) {
      throw new Error("blogger video not found");
    }
    const title = (config.iframe_id ?? "").trim();
    const streams = (config.streams ?? []).filter(
      (stream): stream is VideoStream & { readonly play_url: string } =>
        typeof stream.play_url === "string" && stream.play_url.length > 0,
    );
    if (streams.length === 0) {
      throw new Error("blogger video has no streams");
    }
    const links: DecryptedLink[] = streams.map((stream) => {
      const suffix = streams.length === 1 ? "" : `_${stream.format_id ?? "stream"}`;
      return {
        url: stream.play_url,
        filename: title.length > 0 ? `${title}${suffix}.mp4` : undefined,
      };
    });
    return { packageName: title.length > 0 ? title : undefined, links };
  },
});
