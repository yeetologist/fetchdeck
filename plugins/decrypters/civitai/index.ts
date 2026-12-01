import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?civitai\\.(?:com|red)/(models|posts)/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
// Cloudflare is less aggressive on the .com API, so every URL goes through it.
const API = "https://civitai.com/api/v1";

interface ModelFile {
  name: string;
  sizeKB?: number;
  downloadUrl: string;
}
interface ModelVersion {
  id: number;
  name: string;
  files?: ModelFile[];
}

async function getJson<T extends object>(ctx: HostContext, url: string): Promise<T> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("not found on civitai");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`civitai returned HTTP ${resp.status}`);
  }
  return parseJsonObject<T>(resp.text, "civitai");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "civitai",
    name: "Civitai",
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
      throw new Error("invalid civitai url");
    }
    const [, kind, id] = match;
    const links: DecryptedLink[] = [];
    if (kind.toLowerCase() === "posts") {
      // shortcut: first 200 images only, no paging; nsfw=X because the API hides items otherwise
      const data = await getJson<{ items?: { url?: string }[] }>(
        ctx,
        `${API}/images?postId=${id}&nsfw=X&limit=200`,
      );
      for (const item of data.items ?? []) {
        if (item.url) {
          links.push(item.url);
        }
      }
      if (links.length === 0) {
        throw new Error("post has no images");
      }
      return { packageName: id, links };
    }

    const model = await getJson<{ name: string; modelVersions?: ModelVersion[] }>(
      ctx,
      `${API}/models/${id}`,
    );
    const all = model.modelVersions ?? [];
    const wanted = /[?&]modelVersionId=(\d+)/.exec(url)?.[1];
    const picked = all.filter((v) => String(v.id) === wanted);
    const versions = picked.length > 0 ? picked : all;
    for (const version of versions) {
      for (const file of version.files ?? []) {
        links.push({
          url: file.downloadUrl,
          filename: file.name.replace(/\?token=.+$/, ""),
          sizeBytes: file.sizeKB === undefined ? undefined : Math.round(file.sizeKB * 1024),
        });
      }
    }
    if (links.length === 0) {
      throw new Error("model has no files");
    }
    const packageName = versions.length === 1 ? `${model.name} - ${versions[0].name}` : model.name;
    return { packageName, links };
  },
});
