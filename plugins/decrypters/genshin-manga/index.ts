import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://genshin\\.hoyoverse\\.com/(?:[a-z]{2}/)?manga/detail/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API =
  "https://sg-public-api-static.hoyoverse.com/content_v2_user/app/a1b1f9d3315447cc/getContent";

interface PageEntry {
  readonly url?: string;
  readonly name?: string;
}

interface Chapter {
  readonly retcode?: number;
  readonly data?: {
    readonly sTitle?: string;
    readonly sChanId?: readonly string[];
    readonly sExt?: string;
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "genshin-manga",
    name: "Genshin Manga",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const contentId = URL_RE.exec(url)?.[1];
    if (!contentId) {
      throw new Error("invalid genshin manga url");
    }

    const resp = await ctx.http.fetch(
      `${API}?iAppId=32&iInfoId=${contentId}&sLangKey=en-us&iAround=0`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hoyoverse api returned HTTP ${resp.status}`);
    }
    const chapter = parseJsonObject<Chapter>(resp.text, "hoyoverse api");
    const data = chapter.data;
    if (chapter.retcode !== 0 || !data?.sExt) {
      throw new Error("genshin manga chapter not found");
    }
    const channel = data.sChanId?.[0];
    if (!channel) {
      throw new Error("genshin manga channel missing");
    }
    const images = parseJsonObject<Readonly<Record<string, readonly PageEntry[]>>>(
      data.sExt,
      "genshin manga pages",
    );
    const pages = images[`${channel}_0`] ?? [];
    const links: Array<{ url: string; filename?: string }> = [];
    for (const page of pages) {
      const pageUrl = page.url?.trim();
      if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) {
        continue;
      }
      const name = page.name?.trim();
      links.push({ url: pageUrl, filename: name && name.length > 0 ? name : undefined });
    }
    if (links.length === 0) {
      throw new Error("genshin manga chapter has no pages");
    }
    return { packageName: data.sTitle?.trim() || `genshin-manga-${contentId}`, links };
  },
});
