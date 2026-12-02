import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?thumbzilla\.com\/video\/(ph[a-z0-9]+)\/[a-z0-9-]+/i;
const URL_PATTERN = URL_RE.source;

export default defineDecrypterPlugin({
  manifest: {
    id: "thumbzilla",
    name: "Thumbzilla",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  // Thumbzilla only mirrors pornhub videos; no request needed.
  decryptLinks(_ctx, url) {
    const id = URL_RE.exec(url)?.[1];
    if (!id) {
      return Promise.reject(new Error("unsupported thumbzilla URL"));
    }
    return Promise.resolve([`https://www.pornhub.com/view_video.php?viewkey=${id}`]);
  },
});
