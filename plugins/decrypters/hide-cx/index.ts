import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?hide\\.cx/(?:container|state)/([a-f0-9-]{32,36})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://api.hide.cx";
const HEX_RE = /^[a-f0-9]{32,36}$/i;

interface ContainerLink {
  readonly id?: string;
  readonly hoster_url?: string;
  readonly name?: string;
  readonly file?: string;
  readonly link_size?: number;
}

interface Container {
  readonly name?: string;
  readonly links?: readonly ContainerLink[];
}

const API_HEADERS = { Accept: "application/json, text/plain, */*" };

export default defineDecrypterPlugin({
  manifest: {
    id: "hide-cx",
    name: "hide.cx Container",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const contentId = URL_RE.exec(url)?.[1];
    if (!contentId || !HEX_RE.test(contentId)) {
      throw new Error("invalid hide.cx container id");
    }
    const resp = await ctx.http.fetch(`${API}/containers/${contentId}`, { headers: API_HEADERS });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("hide.cx container not found");
    }
    if (resp.status === 403) {
      throw new Error("hide.cx container is password protected");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hide.cx api returned HTTP ${resp.status}`);
    }
    const container = parseJsonObject<Container>(resp.text, "hide.cx container");
    const links: DecryptedLink[] = [];
    for (const item of container.links ?? []) {
      let target = item.hoster_url;
      if (!target && item.id) {
        const linkResp = await ctx.http.fetch(`${API}/containers/${contentId}/links/${item.id}`, {
          headers: API_HEADERS,
        });
        if (linkResp.status < 200 || linkResp.status >= 300) {
          continue;
        }
        target = parseJsonObject<{ readonly url?: string }>(linkResp.text, "hide.cx link").url;
      }
      if (!target) {
        continue;
      }
      links.push({
        url: target,
        filename: item.name ?? item.file,
        sizeBytes: typeof item.link_size === "number" ? item.link_size : undefined,
      });
    }
    if (links.length === 0) {
      throw new Error("hide.cx container has no links");
    }
    return { packageName: container.name?.trim() || contentId, links };
  },
});
