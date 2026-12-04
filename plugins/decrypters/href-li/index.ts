import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_PATTERN = "^(https?|ftp)://(?:www\\.)?href\\.li/\\?(.+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "href-li",
    name: "href.li",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(_ctx, url) {
    const m = URL_RE.exec(url);
    if (!m) {
      throw new Error("invalid href.li url");
    }
    const target = /^(?:https?|ftp):\/\//i.test(m[2]) ? m[2] : `${m[1]}://${m[2]}`;
    return [target];
  },
});
