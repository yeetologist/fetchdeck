import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const COURSE_RE = /^https?:\/\/(?:app\.|www\.)?pluralsight\.com\/(?:.+)$/i;

function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  throw new Error("pluralsight returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pluralsight-list",
    name: "Pluralsight Course Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:app\\.|www\\.)?pluralsight\\.com/.+"],
  },

  canHandle(url: string): boolean {
    return COURSE_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    // Extract courseId from various URL patterns.
    const courseIdFromQuery = url.match(/[?&]courseId=([a-f0-9-]+)/i)?.[1];
    const courseIdFromPath = url.match(/\/([a-f0-9]{24,})\b/i)?.[1];

    // Direct clipId URL.
    const clipId = url.match(/[?&]clipId=([a-f0-9-]+)/i)?.[1];
    if (clipId) {
      return {
        packageName: clipId,
        links: [{ url: `https://app.pluralsight.com/course-player?clipId=${clipId}` }],
      };
    }

    const courseId = courseIdFromQuery || courseIdFromPath;
    if (!courseId) throw new Error("could not extract course id from url");

    // Try the course TOC API.
    const tocUrl = `https://app.pluralsight.com/course-player/api/v1/table-of-contents/course/${courseId}`;
    const resp = await ctx.http.fetch(tocUrl);
    if (isChallenge(resp)) throw blockedError();
    if (resp.status === 404 || resp.status === 403) {
      throw new Error("course not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pluralsight API returned HTTP ${resp.status}`);
    }

    const data = parseJson(resp.text);
    const title = String(data.title || courseId);
    const modules = data.modules as
      | Array<{
          title?: string;
          contentItems?: Array<{
            type?: string;
            id?: string;
            title?: string;
            url?: string;
          }>;
        }>
      | undefined;

    if (!modules || modules.length === 0) {
      return { packageName: title, links: [] };
    }

    let moduleIdx = 0;
    const links: Array<{ url: string; filename?: string }> = [];
    for (const mod of modules) {
      moduleIdx++;
      let clipIdx = 0;
      for (const item of mod.contentItems ?? []) {
        clipIdx++;
        if (item.type === "link" && item.url) {
          links.push({ url: item.url, filename: item.title });
        } else if (item.type === "clip" && item.id) {
          const padMod = String(moduleIdx).padStart(2, "0");
          const padClip = String(clipIdx).padStart(2, "0");
          const label = `${padMod}-${padClip} - ${mod.title || ""} -- ${item.title || ""}`;
          links.push({
            url: `https://app.pluralsight.com/course-player?clipId=${item.id}`,
            filename: label ? `${label}.mp4` : undefined,
          });
        }
      }
    }

    return { packageName: title, links };
  },
});
