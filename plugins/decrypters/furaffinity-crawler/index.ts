import { decodeHtmlEntities, parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?furaffinity\\.net/(gallery|scraps|user)/([^/?#]+)(?:/folder/(\\d+)(?:/([^/?#]+))?)?(?:/\\d*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 50;

interface SubmissionEntry {
  readonly title?: string;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "furaffinity-crawler",
    name: "FurAffinity Gallery",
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
      throw new Error("invalid furaffinity gallery url");
    }
    const type = match[1].toLowerCase();
    const username = match[2];
    const folderId = match[3];
    const folderTitle = match[4];

    if (type === "user") {
      return {
        links: [
          `https://www.furaffinity.net/gallery/${username}`,
          `https://www.furaffinity.net/scraps/${username}`,
        ],
      };
    }

    const baseUrl = folderId
      ? `https://www.furaffinity.net/${type}/${username}/folder/${folderId}${folderTitle ? `/${folderTitle}` : ""}`
      : `https://www.furaffinity.net/${type}/${username}`;

    const packageName = folderTitle
      ? `${username} - ${type} - ${folderTitle}`
      : folderId
        ? `${username} - ${type} - ${folderId}`
        : `${username} - ${type}`;

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let basePath: string | undefined;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(`${baseUrl}/${page}`);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || />\s*System Message/i.test(resp.text)) {
        if (page === 1) {
          throw new Error("furaffinity gallery not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`furaffinity returned HTTP ${resp.status}`);
      }

      if (!basePath) {
        const parsedPath = splitOriginAndPath(resp.finalUrl)?.path ?? `/${type}/${username}/1`;
        const idx = parsedPath.lastIndexOf("/");
        basePath = idx > 0 ? parsedPath.slice(0, idx) : parsedPath;
      }

      const jsonMatch =
        /id=["']js-submissionData["'][^>]*type=["']application\/json["'][^>]*>(\{[\s\S]*?\})<\/script>/i.exec(
          resp.text,
        ) ??
        /<script[^>]*id=["']js-submissionData["'][^>]*>(\{[\s\S]*?\})<\/script>/i.exec(resp.text);
      if (!jsonMatch) {
        if (page === 1) {
          throw new Error("furaffinity submission data missing");
        }
        break;
      }

      const entries = parseJsonObject<Record<string, SubmissionEntry>>(
        jsonMatch[1],
        "furaffinity submissionData",
      );
      let added = 0;
      for (const [itemId, props] of Object.entries(entries)) {
        if (seen.has(itemId)) {
          continue;
        }
        seen.add(itemId);
        const rawTitle = props?.title ? decodeHtmlEntities(props.title).trim() : "";
        const title = rawTitle.length > 0 ? rawTitle : itemId;
        links.push({
          url: `https://www.furaffinity.net/view/${itemId}`,
          filename: `${title}.jpg`,
        });
        added += 1;
      }

      if (added === 0) {
        break;
      }
      const nextPage = page + 1;
      const nextRe = new RegExp(`${escapeRegExp(basePath)}/${nextPage}(?:["'?/]|$)`, "i");
      if (!nextRe.test(resp.text)) {
        break;
      }
    }

    return {
      packageName,
      links,
    };
  },
});
