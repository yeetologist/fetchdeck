import { defineDecrypterPlugin } from "../../sdk/index.ts";

// Test-only decrypter: returns every absolute href on the fetched page.
export default defineDecrypterPlugin({
  manifest: {
    id: "test.decrypter",
    name: "Test Decrypter",
    version: "0.0.1",
    kind: "decrypter",
    urlPatterns: ["^http://127\\.0\\.0\\.1:\\d+/folder"],
  },

  canHandle(): boolean {
    return true;
  },

  async decryptLinks(ctx, url) {
    const response = await ctx.http.fetch(url);
    return [...response.text.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  },
});
