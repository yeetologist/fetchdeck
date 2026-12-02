import { headerValue } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const ITEM_FILE_URL_RE = /^https?:\/\/(?:[\w.]+\.)?archive\.org\/download\/([^/]+)\/(.+)$/i;

function filenameFromUrl(url: string): string | undefined {
  const path = ITEM_FILE_URL_RE.exec(url)?.[2];
  if (!path) {
    return undefined;
  }
  const segments = path.split("/");
  const last = segments[segments.length - 1].split(/[?#]/)[0];
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "archive-org",
    name: "Archive.org",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: ["^https?://(?:[\\w.]+\\.)?archive\\.org/download/[^/]+/.+$"],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return ITEM_FILE_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const filename = filenameFromUrl(url);
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    // 405 means the node refuses HEAD; the file is still there.
    if (resp.status === 404 || resp.status === 403) {
      return { state: "offline" };
    }
    if (resp.status !== 405 && (resp.status < 200 || resp.status >= 400)) {
      throw new Error(`archive.org returned HTTP ${resp.status}`);
    }
    const length = Number.parseInt(headerValue(resp.headers, "content-length") ?? "", 10);
    return {
      state: "online",
      filename,
      sizeBytes: Number.isFinite(length) && length > 0 ? length : undefined,
    };
  },

  async resolveDownload(_ctx, url) {
    if (!ITEM_FILE_URL_RE.test(url)) {
      throw new Error("invalid archive.org file url");
    }
    // The item file URL redirects to the storage node that currently holds the file.
    return { url, filename: filenameFromUrl(url) };
  },
});
