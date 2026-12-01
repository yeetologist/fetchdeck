import { createKvsHoster, KVS_SITES } from "../../lib/kvs.ts";

export default createKvsHoster({
  id: "kvs",
  name: "KernelVideoSharing",
  version: "0.1.0",
  sites: KVS_SITES,
});
