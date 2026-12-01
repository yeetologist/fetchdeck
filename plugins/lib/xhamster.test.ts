import { expect, test } from "bun:test";
import { decodeHexUrl, decryptStreamUrl } from "./xhamster.ts";

// Prefixes of real player blobs (algorithms 5, 4, 1, 3) from an xhamster.com video page.
const REAL = [
  "0589b0cfeff0f877678f9479a4d9c0b861da69507200b40074c59e14a843cb8ad8150d102d37d1",
  "04197a99b69ac26a909b318968073a056a49e6a5b69ef2f4b753d8cabe02a286ae9d4c2a7d52c8",
  "015d4ba84870e37e91bf81f18ab67696cc9bee2ec30bc3b40273a7db417940ac4a6abe7319d1d6",
  "03c00c65b3d64138491ec07c2153a3e569255e8ed9e6e4c86899caec03c1683a07c833298fca00",
];

test("decodes real hex blobs", () => {
  for (const hex of REAL) {
    expect(decodeHexUrl(hex)).toBe("https://video-h.cdnsolutions.media");
  }
});

test("base64 xor_ and rot13_ forms", () => {
  const xor = [..."https://a.b/c.mp4"]
    .map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ "xh7999".charCodeAt(i % 6)))
    .join("");
  expect(decryptStreamUrl(btoa(`xor_${xor}`), "https://xhamster.com/v")).toBe("https://a.b/c.mp4");
  expect(decryptStreamUrl(btoa("rot13_uggcf://n.o/p.zc4"), "https://xhamster.com/v")).toBe(
    "https://a.b/c.mp4",
  );
});
