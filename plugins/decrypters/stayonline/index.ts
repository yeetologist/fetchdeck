import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?stayonline\\.pro/l/([a-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface LinkViewResponse {
  readonly status?: string;
  readonly value?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "stayonline",
    name: "StayOnline.pro",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid stayonline.pro url");
    }

    const resp = await ctx.http.fetch("https://stayonline.pro/ajax/linkView.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: url,
      },
      body: `id=${encodeURIComponent(fid)}&ref=`,
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`stayonline.pro returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<LinkViewResponse>(resp.text, "stayonline.pro linkView");
    if (data.status?.toLowerCase() === "error") {
      throw new Error("file not found on stayonline.pro");
    }
    const link = data.value?.trim();
    if (!link) {
      throw new Error("stayonline.pro download link not found");
    }
    return [link];
  },
});
