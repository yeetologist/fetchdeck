import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?(?:koofr\\.net|k00\\.fr|koofr\\.eu)/(?:links/[a-f0-9\\-]+(?:[/?#].*)?|[A-Za-z0-9]+(?:[?#].*)?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const MAX_FOLDERS = 50;

interface KoofrLinkInfo {
  readonly isOnline?: boolean;
  readonly name?: string;
}

interface KoofrResource {
  readonly name?: string;
  readonly type?: string;
  readonly size?: number;
}

interface KoofrBundleResponse {
  readonly files?: readonly KoofrResource[];
}

function extractQueryPath(url: string): string {
  const match = /[?&]path=([^&#]+)/i.exec(url);
  if (!match) {
    return "/";
  }
  try {
    return decodeURIComponent(match[1]) || "/";
  } catch {
    return "/";
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "koofr-folder",
    name: "Koofr Public Share",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid koofr url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    const finalUrl = resp.finalUrl || url;
    if (resp.status === 404 || resp.status === 410 || /\/notfound(?:$|[?#])/i.test(finalUrl)) {
      throw new Error("koofr share not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`koofr returned HTTP ${resp.status}`);
    }

    const contentId = /\/links\/([a-f0-9-]+)/i.exec(finalUrl)?.[1];
    if (!contentId) {
      throw new Error("koofr share id not found");
    }
    const hostMatch = /^https?:\/\/(?:app\.)?([^/?#]+)/i.exec(finalUrl);
    const baseHost = hostMatch ? hostMatch[1].toLowerCase() : "koofr.net";
    const apiBase = `https://app.${baseHost}/api/v2/public/links/${encodeURIComponent(contentId)}`;

    const infoResp = await ctx.http.fetch(`${apiBase}?password=`, {
      headers: { Accept: "application/json" },
    });
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    if (infoResp.status === 401) {
      throw new Error("koofr share is password protected");
    }
    if (infoResp.status === 404 || infoResp.status === 410) {
      throw new Error("koofr share not found");
    }
    if (infoResp.status < 200 || infoResp.status >= 300) {
      throw new Error(`koofr info API returned HTTP ${infoResp.status}`);
    }

    const info = parseJsonObject<KoofrLinkInfo>(infoResp.text, "koofr info API");
    if (info.isOnline !== true) {
      throw new Error("koofr share is offline");
    }

    const startPath = extractQueryPath(finalUrl);
    const queue = [startPath];
    const visited = new Set<string>();
    const links: DecryptedLink[] = [];

    while (queue.length > 0 && visited.size < MAX_FOLDERS) {
      const currentPath = queue.shift();
      if (!currentPath || visited.has(currentPath)) {
        continue;
      }
      visited.add(currentPath);

      const bundleUrl = `${apiBase}/bundle?password=&path=${encodeURIComponent(currentPath)}`;
      const bundleResp = await ctx.http.fetch(bundleUrl, {
        headers: { Accept: "application/json" },
      });
      if (isChallenge(bundleResp)) {
        throw blockedError();
      }
      if (bundleResp.status < 200 || bundleResp.status >= 300) {
        throw new Error(`koofr bundle API returned HTTP ${bundleResp.status}`);
      }
      const bundle = parseJsonObject<KoofrBundleResponse>(bundleResp.text, "koofr bundle API");
      for (const item of bundle.files ?? []) {
        const name = item.name?.trim();
        if (!name) {
          continue;
        }
        const itemPath = currentPath === "/" ? `/${name}` : `${currentPath}/${name}`;
        if ((item.type ?? "").toLowerCase() === "dir") {
          queue.push(itemPath);
        } else {
          links.push({
            url: `https://app.${baseHost}/content/links/${encodeURIComponent(contentId)}/files/get/${encodeURIComponent(name)}?path=${encodeURIComponent(itemPath)}`,
            filename: name,
            sizeBytes: typeof item.size === "number" && item.size >= 0 ? item.size : undefined,
          });
        }
      }
    }

    if (links.length === 0) {
      throw new Error("koofr share has no downloadable files");
    }
    return {
      packageName: info.name?.trim() || contentId,
      links,
    };
  },
});
