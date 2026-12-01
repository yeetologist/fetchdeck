// KernelVideoSharing helpers shared by the KVS tube plugins.

// Turns a "function/0/" KVS url into the real one: the license code shuffles the 32-char hash.
export function kvsRealUrl(raw: string, license: string): string {
  if (!raw.startsWith("function/0/")) {
    return raw;
  }
  const lic = license.replace("$", "");
  const digits = [...lic].map(Number);
  const mod = lic.replace(/0/g, "1");
  const center = Math.floor(mod.length / 2);
  const diff = 4 * Math.abs(Number(mod.slice(0, center + 1)) - Number(mod.slice(center)));
  const token: number[] = [];
  [...String(diff).slice(0, center + 1)].forEach((c, i) => {
    for (let o = 0; o < 4; o++) {
      token.push((digits[i + o] + Number(c)) % 10);
    }
  });
  const url = raw.slice("function/0/".length);
  const q = url.indexOf("?");
  const parts = (q < 0 ? url : url.slice(0, q)).split("/");
  const hash = parts[5].slice(0, 32);
  const order = [...Array(32).keys()];
  let acc = 0;
  for (let src = 31; src >= 0; src--) {
    acc += token[src];
    const dest = (src + acc) % 32;
    [order[src], order[dest]] = [order[dest], order[src]];
  }
  parts[5] = order.map((i) => hash[i]).join("") + parts[5].slice(32);
  return parts.join("/") + (q < 0 ? "" : url.slice(q));
}
