import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?tm-exchange\\.com/(?:get\\.aspx\\?action=trackgbx|\\?action=trackshow)&id=\\d+(?:[/?#&].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "tm-exchange",
    name: "TM-Exchange Track",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(_ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid tm-exchange url");
    }
    if (/\?action=trackshow/i.test(url)) {
      return [url.replace(/\?action=trackshow/i, "get.aspx?action=trackgbx")];
    }
    return [url];
  },
});
