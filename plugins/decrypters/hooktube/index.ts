import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:hooktube\\.com|cinemaphile\\.com)/watch\\?v=([A-Za-z0-9_-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "hooktube",
    name: "HookTube",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(_ctx, url) {
    const id = URL_RE.exec(url)?.[1];
    if (id?.length !== 11) {
      throw new Error("invalid youtube video id");
    }
    return [`https://www.youtube.com/watch?v=${id}`];
  },
});
