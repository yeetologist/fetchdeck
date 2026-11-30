import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?yande\\.re/post/show/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface YanderePost {
  readonly file_url?: string;
  readonly file_size?: number;
  readonly jpeg_url?: string;
  readonly jpeg_file_size?: number;
}

interface YandereRegisterResp {
  readonly posts?: readonly YanderePost[];
}

function extensionFromUrl(url: string): string {
  const match = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url);
  return match ? `.${match[1].toLowerCase()}` : ".png";
}

async function fetchPost(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; downloadUrl: string; filename: string; sizeBytes?: number; finalUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const postId = match[1];
  const resp = await ctx.http.fetch(`https://yande.re/post/show/${postId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yande.re returned HTTP ${resp.status}`);
  }

  const jsonMatch = /Post\.register_resp\((\{[\s\S]*?\})\);/.exec(resp.text);
  if (!jsonMatch) {
    return { found: false };
  }
  const parsed = parseJsonObject<YandereRegisterResp>(jsonMatch[1], "yande.re post");
  const post = parsed.posts?.[0];
  if (!post) {
    return { found: false };
  }
  const downloadUrl = post.file_url?.trim() || post.jpeg_url?.trim();
  if (!downloadUrl) {
    return { found: false };
  }
  const rawSize = post.file_url ? post.file_size : post.jpeg_file_size;
  const sizeBytes = typeof rawSize === "number" && rawSize > 0 ? rawSize : undefined;

  const tags =
    /property=["']og:title["']\s+content=["']([^<>"]+)\s*\|\s*#\d+\s*\|\s*yande\.re["']/i.exec(
      resp.text,
    )?.[1];
  const ext = extensionFromUrl(downloadUrl);
  const base = tags ? `${postId}_${decodeHtmlEntities(tags).trim()}` : postId;
  const filename = base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;

  return {
    found: true,
    downloadUrl,
    filename,
    sizeBytes,
    finalUrl: resp.finalUrl || `https://yande.re/post/show/${postId}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "yandere",
    name: "yande.re",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const post = await fetchPost(ctx, url);
    if (!post.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: post.filename,
      sizeBytes: post.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const post = await fetchPost(ctx, url);
    if (!post.found) {
      throw new Error("post not found on yande.re");
    }
    return {
      url: post.downloadUrl,
      filename: post.filename,
      headers: { Referer: post.finalUrl },
    };
  },
});
