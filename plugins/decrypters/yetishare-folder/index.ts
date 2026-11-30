import { createYetiShareDecrypter, YETISHARE_SITES } from "../../lib/yetishare.ts";

export default createYetiShareDecrypter({
  id: "yetishare-folder",
  name: "YetiShare Folder",
  version: "0.1.0",
  sites: YETISHARE_SITES,
});
