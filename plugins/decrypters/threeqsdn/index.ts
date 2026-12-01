import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_RE =
  /^https?:\/\/playout\.3qsdn\.com\/(?:(?:config|embed)\/)?([a-f0-9-]+(?:\?[^/]+)?)$/i;
const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/mp3": "mp3",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/aac": "aac",
};

interface Source {
  readonly src?: string;
  readonly type?: string;
  readonly height?: number;
}

interface Config {
  readonly streamContent?: string;
  readonly title?: string;
  readonly upload_date?: string;
  readonly sources?: { readonly progressive?: readonly Source[] };
}

function extensionOf(source: Source): string {
  const byMime =
    typeof source.type === "string" ? MIME_EXTENSIONS[source.type.toLowerCase()] : undefined;
  if (byMime) {
    return byMime;
  }
  const match = /\.([A-Za-z0-9]{2,4})$/.exec((source.src ?? "").split(/[?#]/)[0]);
  return match?.[1]?.toLowerCase() ?? "mp4";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "threeqsdn",
    name: "3Q SDN",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://playout\\.3qsdn\\.com/(?:(?:config|embed)/)?[a-f0-9-]+(?:\\?[^/]+)?$"],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const contentId = PAGE_RE.exec(url)?.[1];
    if (!contentId) {
      throw new Error("invalid 3q sdn url");
    }
    const resp = await ctx.http.fetch(`https://playout.3qsdn.com/config/${contentId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`3q sdn returned HTTP ${resp.status}`);
    }
    const config = parseJsonObject<Config>(resp.text, "3q sdn");
    if ((config.streamContent ?? "").toLowerCase() === "live") {
      throw new Error("livestreams are not supported");
    }
    const date = /^(\d{4}-\d{2}-\d{2})/.exec(config.upload_date ?? "")?.[1];
    const title = (config.title ?? contentId).trim();
    const prefix = date ? `${date}_${title}` : title;

    // shortcut: no "best quality only" setting; every progressive source is returned.
    const links: { url: string; filename: string }[] = [];
    for (const source of config.sources?.progressive ?? []) {
      const src = source.src;
      if (typeof src !== "string" || src.length === 0) {
        continue;
      }
      const height = typeof source.height === "number" ? source.height : 0;
      links.push({
        url: src,
        filename: `${prefix}_${height > 0 ? `${height}p` : "audio"}.${extensionOf(source)}`,
      });
    }
    if (links.length === 0) {
      throw new Error("3q sdn returned no progressive sources");
    }
    return { packageName: prefix, links };
  },
});
