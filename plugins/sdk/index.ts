export type PluginKind = "hoster" | "decrypter";

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly urlPatterns: readonly string[];
}

export interface HttpRequestOptions {
  readonly method?: "GET" | "POST" | "HEAD";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly finalUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

export interface HostContext {
  readonly http: {
    fetch(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
  };
  readonly log: {
    debug(message: string): void;
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
  };
}

export type OnlineState = "online" | "offline" | "unknown";

export interface OnlineCheckResult {
  readonly state: OnlineState;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

export interface ResolvedDownload {
  readonly url: string;
  readonly filename?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface HosterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "hoster" };
  canHandle(url: string): boolean;
  checkOnline(ctx: HostContext, url: string): Promise<OnlineCheckResult>;
  resolveDownload(ctx: HostContext, url: string): Promise<ResolvedDownload>;
}

export interface DecrypterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "decrypter" };
  canHandle(url: string): boolean;
  decryptLinks(ctx: HostContext, url: string): Promise<readonly string[]>;
}

export function defineHosterPlugin(plugin: HosterPlugin): HosterPlugin {
  return plugin;
}

export function defineDecrypterPlugin(plugin: DecrypterPlugin): DecrypterPlugin {
  return plugin;
}
