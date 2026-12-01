import { decodeHtmlEntities } from "../../lib/common.ts";
import { parseJson } from "../../lib/multihost.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?girlsreleased\\.com/(?:#)?set/(\\d+)(?:[/?#].*)?$",
  "^https?://(?:www\\.)?girlsreleased\\.com/(?:#)?(?:sites?/([\\w.-]+)(?:/model/(\\d+)(?:/[^/?#]+)?)?|model/(\\d+)(?:/[^/?#]+)?/site/([\\w.-]+))(?:[/?#].*)?$",
];
const SET_RE = /^https?:\/\/(?:www\.)?girlsreleased\.com\/(?:#)?set\/(\d+)(?:[/?#].*)?$/i;
const MODEL_RE =
  /^https?:\/\/(?:www\.)?girlsreleased\.com\/(?:#)?(?:site\/([\w.-]+)\/model\/(\d+)|model\/(\d+)(?:\/[^/?#]+)?\/site\/([\w.-]+))(?:[/?#].*)?$/i;
const SITE_RE = /^https?:\/\/(?:www\.)?girlsreleased\.com\/(?:#)?sites?\/([\w.-]+)(?:[/?#].*)?$/i;
const API_BASE = "https://www.girlsreleased.com/api/0.3";

interface SetApiResponse {
  readonly set?: readonly unknown[];
}

interface SetsApiResponse {
  readonly sets?: readonly (readonly unknown[])[];
}

function matchesUrl(url: string): boolean {
  return SET_RE.test(url) || MODEL_RE.test(url) || SITE_RE.test(url);
}

async function fetchApiJson<T>(ctx: HostContext, path: string): Promise<T | null> {
  const resp = await ctx.http.fetch(`${API_BASE}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`girlsreleased API returned HTTP ${resp.status}`);
  }
  const parsed = parseJson<T>(resp.text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("girlsreleased API returned invalid JSON");
  }
  return parsed;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "girlsreleased",
    name: "GirlsReleased",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return matchesUrl(url);
  },

  async decryptLinks(ctx, url) {
    const setMatch = SET_RE.exec(url);
    if (setMatch) {
      const setId = setMatch[1];
      const data = await fetchApiJson<SetApiResponse>(ctx, `/set/${setId}`);
      const set = data?.set;
      if (!Array.isArray(set) || set.length < 5) {
        throw new Error("girlsreleased set not found");
      }

      const setTitle = typeof set[1] === "string" ? set[1].trim() : "";
      const website = typeof set[3] === "string" ? set[3].trim() : "";
      const imgs = Array.isArray(set[4]) ? set[4] : [];
      const links: DecryptedLink[] = [];
      for (const rawImg of imgs) {
        if (!Array.isArray(rawImg) || rawImg.length < 6) {
          continue;
        }
        const rawUrl = typeof rawImg[3] === "string" ? rawImg[3].trim() : "";
        const filename = typeof rawImg[5] === "string" ? rawImg[5].trim() : "";
        const itemUrl = rawUrl.startsWith("/") ? `https://www.girlsreleased.com${rawUrl}` : rawUrl;
        if (!/^https?:\/\//i.test(itemUrl) || matchesUrl(itemUrl)) {
          continue;
        }
        links.push(filename ? { url: itemUrl, filename } : itemUrl);
      }
      if (links.length === 0) {
        throw new Error("girlsreleased set has no images");
      }

      const modelGroup = Array.isArray(set[5]) && Array.isArray(set[5][0]) ? set[5][0] : null;
      const modelName = modelGroup && typeof modelGroup[1] === "string" ? modelGroup[1].trim() : "";
      const parts = [website, modelName, `Set ${setId}`, setTitle].filter((p) => p.length > 0);
      return {
        packageName: decodeHtmlEntities(parts.join(" - ")),
        links,
      };
    }

    const modelMatch = MODEL_RE.exec(url);
    if (modelMatch) {
      const site = modelMatch[1] ?? modelMatch[4];
      const modelId = modelMatch[2] ?? modelMatch[3];
      const data = await fetchApiJson<SetsApiResponse>(
        ctx,
        `/sets/site/${encodeURIComponent(site)}/model/${encodeURIComponent(modelId)}/sort/date`,
      );
      const sets = data?.sets;
      if (!Array.isArray(sets) || sets.length === 0) {
        throw new Error("girlsreleased model sets not found");
      }
      const links = sets
        .map((entry) => entry[0])
        .filter((id): id is string | number => typeof id === "string" || typeof id === "number")
        .map((id) => `https://girlsreleased.com/set/${id}`);
      return { links };
    }

    const siteMatch = SITE_RE.exec(url);
    if (siteMatch) {
      const site = siteMatch[1];
      const data = await fetchApiJson<SetsApiResponse>(
        ctx,
        `/sets/site/${encodeURIComponent(site)}/sort/date`,
      );
      const sets = data?.sets;
      if (!Array.isArray(sets) || sets.length === 0) {
        throw new Error("girlsreleased site not found");
      }
      const links: string[] = [];
      for (const entry of sets) {
        const setId = entry[0];
        if (typeof setId === "string" || typeof setId === "number") {
          links.push(`https://girlsreleased.com/set/${setId}`);
        }
        const hosterLink = typeof entry[2] === "string" ? entry[2].trim() : "";
        if (/^https?:\/\//i.test(hosterLink)) {
          links.push(hosterLink);
        }
      }
      return { links };
    }

    throw new Error("invalid girlsreleased url");
  },
});
