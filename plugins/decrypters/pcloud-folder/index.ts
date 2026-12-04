import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://((?:\\w+\\.)?(?:pcloud\\.com|pcloud\\.link|pc\\.cd))/(?:publink/show\\?code=|#page=publink&code=)([A-Za-z0-9]+)(?:[&#].*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PCloudNode {
  readonly isfolder?: boolean;
  readonly name?: string;
  readonly fileid?: number;
  readonly size?: number;
  readonly contents?: readonly PCloudNode[];
}

interface PCloudShowResponse {
  readonly result?: number;
  readonly error?: string;
  readonly metadata?: PCloudNode;
}

function apiDomainForHost(host: string): string {
  return /(?:^|\.)e\d*\.pcloud\.(?:com|link)$/i.test(host) ? "eapi.pcloud.com" : "api.pcloud.com";
}

function collectFiles(node: PCloudNode, host: string, code: string, out: DecryptedLink[]): void {
  if (node.isfolder) {
    const children = Array.isArray(node.contents) ? node.contents : [];
    for (const child of children) {
      collectFiles(child, host, code, out);
    }
    return;
  }
  if (typeof node.fileid !== "number") {
    return;
  }
  const filename = node.name ? decodeHtmlEntities(node.name).trim() : undefined;
  out.push({
    url: `https://${host}/publink/show?code=${code}&fileid=${node.fileid}`,
    filename: filename && filename.length > 0 ? filename : undefined,
    sizeBytes: typeof node.size === "number" && node.size >= 0 ? node.size : undefined,
  });
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pcloud-folder",
    name: "pCloud Public Link",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (/[?&]fileid=\d+/i.test(url)) {
      return false;
    }
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid pcloud url");
    }
    const host = match[1];
    const code = match[2];
    const apiHost = apiDomainForHost(host);

    const resp = await ctx.http.fetch(
      `https://${apiHost}/showpublink?code=${encodeURIComponent(code)}`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("pcloud link not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pcloud api returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<PCloudShowResponse>(resp.text, "pcloud showpublink");
    if (data.result === 2258 || data.result === 1125) {
      throw new Error("pcloud link is password protected");
    }
    if (!data.metadata) {
      throw new Error(data.error || "pcloud link not found");
    }

    const links: DecryptedLink[] = [];
    collectFiles(data.metadata, host, code, links);
    if (links.length === 0) {
      throw new Error("pcloud folder is empty");
    }

    const packageName = data.metadata.name ? decodeHtmlEntities(data.metadata.name).trim() : code;
    return { packageName, links };
  },
});
