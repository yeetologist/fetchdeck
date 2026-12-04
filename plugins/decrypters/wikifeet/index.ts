import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:\\w+\\.)?wikifeetx?\\.com/([\\w-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const EXCLUDED_HOST_RE = /^https?:\/\/(?:pics|thumbs)\./i;
const EXCLUDED_PATH_RE = /^https?:\/\/[^/]+\/(?:photos|videos|privacy|upload|rules)(?:$|[/?#])/i;

function isSupportedUrl(url: string): boolean {
  if (EXCLUDED_HOST_RE.test(url) || EXCLUDED_PATH_RE.test(url)) {
    return false;
  }
  return URL_RE.test(url);
}

interface WikifeetImage {
  readonly pid?: number | string;
  readonly removed?: number | string;
}

interface WikifeetData {
  readonly cname?: string;
  readonly gallery?: readonly WikifeetImage[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "wikifeet",
    name: "wikiFeet",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return isSupportedUrl(url);
  },

  async decryptLinks(ctx, url) {
    if (!isSupportedUrl(url)) {
      throw new Error("invalid wikifeet url");
    }
    const targetPid = /pid=(\d+)/i.exec(url)?.[1];
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.text.trim().length <= 100) {
      throw new Error("wikifeet gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`wikifeet returned HTTP ${resp.status}`);
    }

    const jsonMatch = /tdata\s*=\s*(\{[\s\S]+?\});\s*(?:<\/script|tbody)/.exec(resp.text);
    if (!jsonMatch) {
      throw new Error("wikifeet gallery data not found");
    }
    const data = parseJsonObject<WikifeetData>(jsonMatch[1], "wikifeet gallery");
    const rawModel = data.cname ?? /messanger\.cfname\s*=\s*'([^']+)'/i.exec(resp.text)?.[1];
    if (!rawModel) {
      throw new Error("wikifeet gallery not found");
    }
    const modelName = decodeHtmlEntities(rawModel).trim();
    const gallery = data.gallery ?? [];
    if (gallery.length === 0) {
      throw new Error("wikifeet gallery is empty");
    }

    const links: DecryptedLink[] = [];
    for (const item of gallery) {
      if (item.pid === undefined || item.pid === null) {
        continue;
      }
      if (String(item.removed ?? "") === "1") {
        continue;
      }
      const pid = String(item.pid);
      const entry: DecryptedLink = {
        url: `https://pics.wikifeet.com/${pid}.jpg`,
        filename: `${modelName}_${pid}.jpg`,
      };
      if (targetPid && pid === targetPid) {
        return { packageName: modelName, links: [entry] };
      }
      links.push(entry);
    }

    if (links.length === 0) {
      throw new Error("wikifeet gallery has no available images");
    }
    return {
      packageName: modelName,
      links,
    };
  },
});
