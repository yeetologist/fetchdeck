import { resolveRelativeUrl } from "./common.ts";

export interface HlsVariant {
  readonly url: string;
  readonly bandwidth: number;
  readonly height: number;
}

export function hlsVariants(masterUrl: string, playlist: string): HlsVariant[] {
  const lines = playlist.split(/\r?\n/);
  const out: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith("#EXT-X-STREAM-INF:")) {
      continue;
    }
    const uri = lines.slice(i + 1).find((l) => l.trim() !== "" && !l.startsWith("#"));
    const url = uri ? resolveRelativeUrl(masterUrl, uri.trim()) : null;
    if (!url) {
      continue;
    }
    out.push({
      url,
      bandwidth: Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0),
      height: Number(/RESOLUTION=\d+x(\d+)/.exec(line)?.[1] ?? 0),
    });
  }
  return out.sort((a, b) => b.bandwidth - a.bandwidth);
}

export function bestHlsUrl(masterUrl: string, playlist: string): string {
  return hlsVariants(masterUrl, playlist)[0]?.url ?? masterUrl;
}
