import { escapeRegexHost } from "../../lib/common.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

/** Public Invidious front ends that rewrite a watch link to the video's original id. */
const HOSTS = [
  "invidious.snopyta.org",
  "invidious.kavin.rocks",
  "invidious.zapashcanon.fr",
  "invidious.fdn.fr",
  "yewtu.be",
  "invidious.tube",
  "invidious.xyz",
  "invidiou.site",
  "invidious.site",
  "invidious.mservice.ru.com",
  "tube.connect.cafe",
  "vid.mint.lgbt",
];

const WATCH_RE = new RegExp(
  `^https?://(?:[a-z0-9.-]+\\.)?(?:${HOSTS.map(escapeRegexHost).join("|")})/watch\\?`,
  "i",
);

function videoId(url: string): string | null {
  return /[?&]v=([A-Za-z0-9_-]+)/.exec(url)?.[1] ?? null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "invidious",
    name: "Invidious",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      `^https?://(?:[a-z0-9.-]+\\.)?(?:${HOSTS.map(escapeRegexHost).join("|")})/watch\\?v=[A-Za-z0-9_-]+`,
    ],
  },

  canHandle(url: string): boolean {
    return WATCH_RE.test(url) && videoId(url) !== null;
  },

  decryptLinks(_ctx, url) {
    const id = videoId(url);
    if (!id) {
      throw new Error("invidious url without video id");
    }
    return { links: [{ url: `https://www.youtube.com/watch?v=${id}` }] };
  },
});
