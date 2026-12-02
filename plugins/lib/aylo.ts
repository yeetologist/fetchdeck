import type { HostContext } from "../sdk/index.ts";

export interface Media {
  readonly videoUrl?: string;
  readonly format?: string;
  readonly quality?: unknown;
  readonly height?: number;
  readonly videoSize?: number;
}

function height(m: Media): number {
  if (typeof m.height === "number") return m.height;
  return typeof m.quality === "string" && /^\d+$/.test(m.quality) ? Number(m.quality) : 0;
}

export function bestMedia(list: readonly Media[], skipFormat?: string): Media | undefined {
  let pick: Media | undefined;
  for (const m of list) {
    if (!m.videoUrl || m.format === skipFormat) continue;
    if (!pick || height(m) > height(pick)) pick = m;
  }
  return pick;
}

export function mediaDefinition(text: string): Media[] {
  const raw = /"?mediaDefinition"?\s*[=:]\s*(\[[^\]]+\])/.exec(text)?.[1];
  return raw ? (JSON.parse(raw) as Media[]) : [];
}

export async function fetchMediaList(ctx: HostContext, url: string): Promise<Media[]> {
  const resp = await ctx.http.fetch(url);
  if (resp.status !== 200) throw new Error(`media API returned HTTP ${resp.status}`);
  return JSON.parse(resp.text) as Media[];
}
