import { createYetiShareHoster, YETISHARE_SITES } from "../../lib/yetishare.ts";

export default createYetiShareHoster({
  id: "yetishare",
  name: "YetiShare",
  version: "0.1.1",
  sites: YETISHARE_SITES,
});
