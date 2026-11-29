import { defineDecrypterPlugin } from "../../sdk/index.ts";

// Test-only decrypter returning the rich object form with packageName and mixed link entries.
export default defineDecrypterPlugin({
  manifest: {
    id: "test.rich-decrypter",
    name: "Test Rich Decrypter",
    version: "0.0.1",
    kind: "decrypter",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/album/"],
  },

  canHandle(): boolean {
    return true;
  },

  async decryptLinks(_ctx, url) {
    const match = url.match(/^(https?:\/\/[^/]+)/);
    const origin = match ? match[1] : "";
    return {
      packageName: "Sample Album",
      links: [
        { url: `${origin}/files/a.bin`, filename: "a.bin", sizeBytes: 3 },
        `${origin}/files/b.bin`,
      ],
    };
  },
});
