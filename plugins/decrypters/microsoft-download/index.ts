import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?microsoft\\.com/[a-z]{2}-[a-z]{2}/download/(?:details|confirmation)\\.aspx\\?id=\\d+";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "microsoft-download",
    name: "Microsoft Download Center",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url.replace("/confirmation.aspx", "/details.aspx"));
    if (isChallenge(resp)) {
      throw blockedError();
    }
    const files = /"downloadFile":(\[[^\]]*\])/.exec(resp.text);
    if (resp.status === 404 || /404Error\.aspx/i.test(resp.finalUrl) || !files) {
      throw new Error("microsoft download not found");
    }
    const list = JSON.parse(files[1]) as {
      url?: unknown;
      name?: unknown;
      size?: unknown;
    }[];
    const links: DecryptedLink[] = [];
    for (const f of list) {
      if (typeof f.url === "string" && /^https:\/\//.test(f.url)) {
        links.push({
          url: f.url,
          filename: typeof f.name === "string" ? f.name : undefined,
          sizeBytes: Number(f.size) || undefined,
        });
      }
    }
    if (links.length === 0) {
      throw new Error("no microsoft download files");
    }
    const title = /<title>Download (.+?) from Official Microsoft Download Center/i.exec(resp.text);
    return { packageName: title?.[1], links };
  },
});
