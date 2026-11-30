import { decodeHtmlEntities, parseHumanSize, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:grosfichiers\\.com|grosfi\\.ch)/([A-Za-z0-9]+)(?:_([A-Za-z0-9]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PATH_RE = /(\/[A-Za-z0-9]+_[A-Za-z0-9]+)"/g;
const OFFLINE_RE = />\s*Sorry, the files are no longer available/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "grosfichiers",
    name: "GrosFichiers",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid grosfichiers url");
    }
    const folderId = match[1];

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("folder not found on grosfichiers");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`grosfichiers returned HTTP ${resp.status}`);
    }

    const isOffline = OFFLINE_RE.test(resp.text);
    const paths: string[] = [];
    for (const pathMatch of resp.text.matchAll(PATH_RE)) {
      const path = pathMatch[1];
      if (!paths.includes(path)) {
        paths.push(path);
      }
    }

    if (paths.length === 0) {
      if (isOffline) {
        throw new Error("folder not found on grosfichiers");
      }
      if (match[2]) {
        return [url];
      }
      throw new Error("grosfichiers folder listing not found");
    }

    const currentPath = splitOriginAndPath(url)?.path ?? "";
    const files = paths.filter((path) => path !== currentPath);
    const names = [...resp.text.matchAll(/class="file_name">\s*<a [^>]*>([^<]+)<\/a>/g)].map((m) =>
      decodeHtmlEntities(m[1]).trim(),
    );
    const sizes = [...resp.text.matchAll(/class="file_size">([^<]+)</g)].map((m) => m[1]);
    if (files.length === sizes.length + 1) {
      files.shift();
    }

    const links = files.map((path, index) => ({
      url: `https://www.grosfichiers.com${path}`,
      filename: names.length === files.length ? names[index] : undefined,
      sizeBytes: sizes.length === files.length ? parseHumanSize(sizes[index]) : undefined,
    }));
    if (links.length === 0) {
      throw new Error("grosfichiers folder has no files");
    }

    return { packageName: folderId, links };
  },
});
