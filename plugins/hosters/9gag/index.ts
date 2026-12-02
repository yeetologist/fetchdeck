import { decodeHtmlEntities } from "../../lib/common.ts";
import { urlExt } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const POST_RE = /^https?:\/\/(?:www\.)?9gag\.com\/[^/?#]+\/([a-zA-Z0-9]+)/i;

interface PostImage {
  readonly url?: string;
}

interface Post {
  readonly id?: string;
  readonly title?: string;
  readonly description?: string;
  readonly images?: {
    readonly image460sv?: PostImage;
    readonly image700?: PostImage;
    readonly image460?: PostImage;
  };
}

interface PostInfo {
  readonly title: string;
  readonly url: string;
  readonly video: boolean;
}

function readConfig(html: string): Record<string, unknown> | null {
  const raw = /window\._config\s*=\s*JSON\.parse\(([\s\S]*?)\)\s*;\s*<\/script/i.exec(html)?.[1];
  if (!raw) {
    return null;
  }
  try {
    const inner = JSON.parse(raw) as unknown;
    if (typeof inner === "string") {
      return JSON.parse(inner) as Record<string, unknown>;
    }
    return typeof inner === "object" && inner !== null ? (inner as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function findPost(config: Record<string, unknown>, id: string): Post | null {
  const data = config.data as Record<string, unknown> | undefined;
  const posts = data?.posts;
  if (Array.isArray(posts)) {
    for (const post of posts as Post[]) {
      if (post?.id !== undefined && String(post.id) === id) {
        return post;
      }
    }
  }
  return (data?.post as Post | undefined) ?? null;
}

async function readPost(ctx: HostContext, url: string): Promise<PostInfo | null> {
  const id = POST_RE.exec(url)?.[1];
  if (!id) {
    return null;
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /[?&]post_removed=1/i.test(resp.finalUrl)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`9gag page returned HTTP ${resp.status}`);
  }
  const config = readConfig(resp.text);
  const post = config ? findPost(config, id) : null;
  const videoUrl = post?.images?.image460sv?.url;
  const imageUrl =
    post?.images?.image700?.url ??
    post?.images?.image460?.url ??
    /rel="image_src" href="(https?[^"]*)"/i.exec(resp.text)?.[1];
  const title = decodeHtmlEntities(post?.title?.trim() || id).trim();
  if (videoUrl) {
    return { title, url: videoUrl, video: true };
  }
  if (imageUrl) {
    return { title, url: imageUrl, video: false };
  }
  return null;
}

export default defineHosterPlugin({
  manifest: {
    id: "9gag",
    name: "9GAG",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?9gag\\.com/[^/]+/[a-zA-Z0-9]+"],
  },

  canHandle(url: string): boolean {
    return POST_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await readPost(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    const ext = urlExt(info.url, info.video ? ".mp4" : ".jpg");
    return { state: "online", filename: `${info.title}${ext}` };
  },

  async resolveDownload(ctx, url) {
    const info = await readPost(ctx, url);
    if (!info) {
      throw new Error("9gag post not found");
    }
    const ext = urlExt(info.url, info.video ? ".mp4" : ".jpg");
    return { url: info.url, filename: `${info.title}${ext}` };
  },
});
