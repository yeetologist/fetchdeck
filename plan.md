# Rust migration plan: svn_trunk (Java)

1 package, 5181 source files (838925 lines), 48 test files, 0 UI files, grouped into 388 units.

| Ready | Caution | Blocked | Keep in source language |
| ---: | ---: | ---: | ---: |
| 129 | 259 | 0 | 0 |

> 1 file had parse errors; their units are marked caution.

## Start here

Best first ports: safe to port (readiness) and worth porting (loops and string work, tests, size).

| # | Unit | Lines | Priority | Readiness | Tests | Bridge | Main risks |
| ---: | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | `src/org/jdownloader/captcha/utils/` | 114 | 79 | 72 | 0 | JNI | String offsets and slicing (3); Integer width and overflow (12); Division and modulo (5) |
| 2 | `src/org/jdownloader/encoding/` | 234 | 74 | 62 | 0 | JNI | String offsets and slicing (21); Dynamic typing (6); Null references (5) |
| 3 | `tools/` | 131 | 73 | 89 | 0 | JNI | Null references (8); Exceptions (2) |
| 4 | `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/` | 53 | 64 | 93 | 0 | JNI | Null references (3) |
| 5 | `src/org/jdownloader/captcha/v2/challenge/geetest/` | 83 | 62 | 89 | 0 | JNI | Null references (4); Class inheritance (1); Exceptions (4) |
| 6 | `src/org/jdownloader/launcher/` | 131 | 60 | 86 | 0 | JNI | Null references (8); Class inheritance (1); Exceptions (10) |
| 7 | `src/org/jdownloader/captcha/v2/challenge/xsolver/` | 475 | 59 | 60 | 0 | JNI | Hash iteration order (1); Division and modulo (14); Null references (10) |
| 8 | `src/org/jdownloader/extensions/extraction/actions/` | 260 | 57 | 72 | 0 | JNI | Null references (18); Class inheritance (3); Dynamic typing (1) |
| 9 | `src/jd/utils/locale/` | 39 | 55 | 86 | 0 | JNI | Null references (2); Exceptions (4) |
| 10 | `src/jd/gui/swing/jdgui/menu/actions/` | 227 | 54 | 74 | 0 | JNI | Class inheritance (9); Reflection and prototypes (1) |

### `src/org/jdownloader/captcha/utils/`

114 lines in 1 file, wave 0, priority 79, readiness 72, bridge **JNI**.

- 1 Maven dependencies not in the crate table: check them by hand.
- Leaf: imports no other unit.
- String offsets and slicing x3: `src/org/jdownloader/captcha/utils/ImagePHash.java:52`, `src/org/jdownloader/captcha/utils/ImagePHash.java:53`
- Integer width and overflow x12: `src/org/jdownloader/captcha/utils/ImagePHash.java:109`, `src/org/jdownloader/captcha/utils/ImagePHash.java:171`, `src/org/jdownloader/captcha/utils/ImagePHash.java:174`
- Division and modulo x5: `src/org/jdownloader/captcha/utils/ImagePHash.java:109`, `src/org/jdownloader/captcha/utils/ImagePHash.java:159`, `src/org/jdownloader/captcha/utils/ImagePHash.java:171`
- Null references x2: `src/org/jdownloader/captcha/utils/ImagePHash.java:133`, `src/org/jdownloader/captcha/utils/ImagePHash.java:138`

### `src/org/jdownloader/encoding/`

234 lines in 1 file, wave 0, priority 74, readiness 62, bridge **JNI**.

- 1 Maven dependencies not in the crate table: check them by hand.
- Leaf: imports no other unit.
- String offsets and slicing x21: `src/org/jdownloader/encoding/AADecoder.java:80`, `src/org/jdownloader/encoding/AADecoder.java:84`, `src/org/jdownloader/encoding/AADecoder.java:86`
- Dynamic typing x6: `src/org/jdownloader/encoding/AADecoder.java:107`, `src/org/jdownloader/encoding/AADecoder.java:141`, `src/org/jdownloader/encoding/AADecoder.java:177`
- Null references x5: `src/org/jdownloader/encoding/AADecoder.java:32`, `src/org/jdownloader/encoding/AADecoder.java:53`, `src/org/jdownloader/encoding/AADecoder.java:61`
- Exceptions x6: `src/org/jdownloader/encoding/AADecoder.java:54`, `src/org/jdownloader/encoding/AADecoder.java:82`, `src/org/jdownloader/encoding/AADecoder.java:105`

### `tools/`

131 lines in 1 file, wave 3, priority 73, readiness 89, bridge **JNI**.

- 1 Maven dependencies not in the crate table: check them by hand.
- Imports `src/jd/captcha/`, `src/jd/utils/`: port them first, or port them together.
- Null references x8: `tools/captchaMethodChecker.java:25`, `tools/captchaMethodChecker.java:46`, `tools/captchaMethodChecker.java:57`
- Exceptions x2: `tools/captchaMethodChecker.java:19`, `tools/captchaMethodChecker.java:30`

### `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/`

53 lines in 1 file, wave 2, priority 64, readiness 93, bridge **JNI**.

- 1 Maven dependencies not in the crate table: check them by hand.
- Import cycle with src/org/jdownloader/osevents/multios/, src/org/jdownloader/osevents/, src/org/jdownloader/jna/windows/, src/org/jdownloader/crosssystem/macos/, src/jd/nutils/zip/, src/jd/gui/userio/, src/jd/captcha/pixelobject/, src/org/jdownloader/controlling/lists/, src/jd/gui/swing/jdgui/maintab/, src/jd/gui/swing/jdgui/views/settings/panels/packagizer/test/, src/org/jdownloader/extensions/extraction/gui/config/, src/org/jdownloader/extensions/extraction/gui/bubble/, src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/action/, src/org/jdownloader/extensions/extraction/contextmenu/, src/org/jdownloader/extensions/extraction/actions/, src/org/jdownloader/plugins/tasks/, src/org/jdownloader/api/ui/, src/org/jdownloader/api/system/, src/org/jdownloader/api/reconnect/, src/org/jdownloader/api/plugins/, src/org/jdownloader/api/logs/, src/org/jdownloader/api/linkcrawler/, src/org/jdownloader/api/toolbar/, src/org/jdownloader/api/polling/, src/org/jdownloader/api/linkcollector/v2/, src/org/jdownloader/api/linkcollector/, src/org/jdownloader/api/jdanywhere/api/storable/, src/org/jdownloader/api/jdanywhere/api/interfaces/, src/org/jdownloader/api/jdanywhere/api/, src/org/jdownloader/api/jdanywhere/, src/org/jdownloader/api/jd/, src/org/jdownloader/api/extraction/, src/org/jdownloader/api/extensions/, src/org/jdownloader/api/utils/, src/org/jdownloader/api/downloads/v2/, src/org/jdownloader/api/dialog/, src/org/jdownloader/api/device/, src/org/jdownloader/api/content/, src/org/jdownloader/api/cnl2/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/, src/org/jdownloader/updatev2/restart/, src/org/jdownloader/captcha/v2/tester/, src/jd/gui/swing/jdgui/views/settings/panels/extensionmanager/, src/jd/gui/swing/jdgui/views/settings/panels/urlordertable/, src/jd/gui/swing/jdgui/views/settings/panels/basicauthentication/, src/org/jdownloader/api/useragent/, src/org/jdownloader/api/content/v2/, src/org/jdownloader/api/myjdownloader/remotemenu/, src/org/jdownloader/api/myjdownloader/api/, src/jd/controlling/reconnect/pluginsinc/extern/, src/jd/controlling/reconnect/pluginsinc/batch/, src/org/jdownloader/captcha/v2/solver/captchasolutions/, src/org/jdownloader/gui/views/linkgrabber/overview/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/, src/org/jdownloader/gui/views/linkgrabber/quickfilter/, src/org/jdownloader/gui/views/downloads/columns/candidatetooltip/, src/org/jdownloader/captcha/v2/solver/endcaptcha/, src/org/jdownloader/captcha/v2/solver/imagetyperz/, src/org/jdownloader/captcha/v2/solver/dbc/, src/org/jdownloader/captcha/v2/solver/cheapcaptcha/, src/org/jdownloader/gui/jdtrayicon/actions/, src/org/jdownloader/extensions/extraction/gui/, src/org/jdownloader/plugins/components/youtube/keepForCompatibility/, src/org/jdownloader/plugins/components/realDebridCom/, src/org/jdownloader/plugins/components/firefile/, src/org/jdownloader/net/, src/org/jdownloader/downloader/text/, src/org/jdownloader/downloader/segment/, src/org/jdownloader/downloader/hds/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/dialog/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/, src/org/jdownloader/captcha/v2/solver/solver9kw/, src/org/jdownloader/captcha/v2/solver/twocaptcha/, src/org/jdownloader/plugins/components/captchasolver/, src/org/jdownloader/gui/notify/reconnect/, src/jd/controlling/linkcollector/event/, src/org/jdownloader/gui/notify/linkcrawler/, src/org/jdownloader/gui/notify/downloads/, src/org/jdownloader/gui/notify/, src/org/jdownloader/gui/notify/captcha/, src/org/jdownloader/captcha/v2/solver/, src/org/jdownloader/captcha/v2/challenge/recaptcha/v1/, src/org/jdownloader/captcha/v2/challenge/oauth/, src/org/jdownloader/plugins/components/youtube/variants/generics/, src/org/jdownloader/plugins/components/youtube/converter/, src/org/jdownloader/plugins/components/youtube/variants/, src/org/jdownloader/plugins/components/youtube/itag/, src/org/jdownloader/plugins/components/youtube/choosevariantdialog/, src/org/jdownloader/plugins/components/youtube/configpanel/, src/org/jdownloader/plugins/components/hds/, src/org/jdownloader/plugins/components/google/, src/org/jdownloader/plugins/components/archiveorg/, src/org/jdownloader/scripting/, src/org/jdownloader/plugins/components/, src/org/jdownloader/captcha/v2/challenge/powcaptcha/, src/org/jdownloader/captcha/v2/challenge/cutcaptcha/, src/org/jdownloader/captcha/v2/challenge/cloudflareturnstile/, src/org/jdownloader/captcha/v2/challenge/altcha/, src/jd/plugins/decrypter/, src/jd/plugins/components/gopro/, src/jd/plugins/hoster/, src/org/jdownloader/plugins/components/hls/, src/org/jdownloader/plugins/components/containers/, src/org/jdownloader/plugins/accounts/, src/org/jdownloader/premium/, src/org/jdownloader/gui/sponsor/, src/org/jdownloader/gui/dialog/, src/jd/utils/locale/, src/org/jdownloader/plugins/components/usenet/, src/org/jdownloader/plugins/components/config/, src/org/jdownloader/donate/, src/org/jdownloader/gui/views/downloads/properties/, src/org/jdownloader/gui/views/linkgrabber/properties/, src/org/jdownloader/gui/views/downloads/overviewpanel/, src/org/jdownloader/gui/views/linkgrabber/bottombar/, src/org/jdownloader/gui/views/downloads/context/submenu/, src/org/jdownloader/gui/views/downloads/contextmenumanager/, src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/, src/org/jdownloader/gui/views/downloads/action/replacer/, src/org/jdownloader/gui/views/components/packagetable/dragdrop/, src/jd/gui/swing/jdgui/views/settings/panels/pluginsettings/, src/org/jdownloader/gui/views/linkgrabber/columns/, src/org/jdownloader/gui/views/downloads/table/linkproperties/, src/org/jdownloader/extensions/extraction/split/, src/org/jdownloader/gui/views/components/packagetable/context/rename/, src/org/jdownloader/gui/views/components/packagetable/context/, src/org/jdownloader/gui/views/downloads/action/, src/org/jdownloader/plugins/controller/container/, src/jd/controlling/linkcrawler/modifier/, src/org/jdownloader/gui/views/linkgrabber/addlinksdialog/, src/org/jdownloader/gui/views/linkgrabber/actions/, src/org/jdownloader/startup/, src/org/jdownloader/api/config/, src/org/jdownloader/startup/commands/, src/org/jdownloader/jdserv/, src/jd/gui/swing/jdgui/menu/actions/sendlogs/, src/jd/gui/swing/components/linkbutton/, src/org/jdownloader/gui/mainmenu/action/, src/org/jdownloader/captcha/blacklist/, src/jd/gui/swing/jdgui/views/settings/panels/proxy/, src/jd/gui/swing/jdgui/components/speedmeter/, src/jd/gui/swing/jdgui/components/toolbar/, src/org/jdownloader/gui/toolbar/, src/org/jdownloader/gui/mainmenu/container/, src/org/jdownloader/gui/views/downloads/, src/org/jdownloader/gui/views/downloads/bottombar/, src/jd/gui/swing/jdgui/menu/, src/org/jdownloader/gui/mainmenu/, src/org/jdownloader/controlling/linkcrawler/, src/jd/plugins/components/, src/jd/nutils/io/, src/jd/crypt/, src/org/jdownloader/container/, src/org/jdownloader/dlc/, src/jd/gui/swing/jdgui/menu/actions/, src/org/jdownloader/gui/views/linkgrabber/contextmenu/, src/org/jdownloader/controlling/download/, src/org/jdownloader/api/myjdownloader/event/, src/jd/gui/swing/jdgui/views/settings/panels/reconnect/, src/jd/gui/swing/jdgui/components/toolbar/actions/, src/org/jdownloader/gui/jdtrayicon/, src/org/jdownloader/gui/notify/gui/, src/org/jdownloader/downloader/hls/, src/org/jdownloader/controlling/ffmpeg/json/, src/org/jdownloader/controlling/ffmpeg/, src/jd/controlling/reconnect/pluginsinc/speedporthybrid/, src/jd/controlling/reconnect/pluginsinc/easybox804/, src/org/jdownloader/settings/advanced/, src/org/jdownloader/gui/settings/, src/jd/gui/swing/jdgui/views/settings/panels/advanced/, src/org/jdownloader/plugins/config/, src/org/jdownloader/captcha/v2/solver/service/, src/org/jdownloader/captcha/v2/solver/jac/, src/org/jdownloader/captcha/v2/solver/gui/, src/org/jdownloader/captcha/v2/challenge/recaptcha/v2/, src/org/jdownloader/captcha/v2/solver/browser/, src/org/jdownloader/captcha/v2/challenge/multiclickcaptcha/, src/org/jdownloader/captcha/v2/challenge/clickcaptcha/, src/org/jdownloader/captcha/v2/challenge/stringcaptcha/, src/org/jdownloader/captcha/v2/challenge/hcaptcha/, src/org/jdownloader/captcha/v2/solverjob/, src/org/jdownloader/captcha/event/, src/org/jdownloader/api/captcha/, src/org/jdownloader/gui/toolbar/action/, src/org/jdownloader/gui/views/components/packagetable/actions/, src/org/jdownloader/gui/views/downloads/columns/, src/org/jdownloader/gui/views/components/packagetable/columns/, src/org/jdownloader/gui/views/downloads/table/, src/org/jdownloader/extensions/extraction/gui/iffileexistsdialog/, src/org/jdownloader/extensions/extraction/multi/, src/org/jdownloader/extensions/extraction/bindings/downloadlink/, src/org/jdownloader/extensions/extraction/bindings/file/, src/org/jdownloader/extensions/extraction/bindings/crawledlink/, src/org/jdownloader/gui/views/components/packagetable/, src/org/jdownloader/gui/helpdialogs/, src/org/jdownloader/gui/views/linkgrabber/, src/org/jdownloader/updatev2/gui/, src/org/jdownloader/gui/packagehistorycontroller/, src/org/jdownloader/crosssystem/idlegetter/, src/org/jdownloader/controlling/domainrules/, src/org/jdownloader/settings/, src/jd/gui/swing/laf/, src/org/jdownloader/gui/views/components/, src/org/jdownloader/gui/components/, src/jd/gui/swing/jdgui/components/premiumbar/, src/org/jdownloader/captcha/v2/solver/antiCaptchaCom/, src/org/jdownloader/settings/staticreferences/, src/jd/controlling/reconnect/pluginsinc/upnp/cling/, src/jd/controlling/reconnect/pluginsinc/upnp/, src/jd/controlling/reconnect/pluginsinc/liveheader/validate/, src/jd/controlling/reconnect/pluginsinc/liveheader/recorder/, src/jd/controlling/reconnect/pluginsinc/liveheader/recoll/, src/jd/controlling/reconnect/pluginsinc/liveheader/, src/jd/controlling/reconnect/ipcheck/event/, src/jd/controlling/reconnect/ipcheck/, src/jd/controlling/reconnect/, src/org/jdownloader/api/myjdownloader/, src/jd/gui/swing/jdgui/views/myjd/panels/, src/jd/gui/swing/jdgui/views/myjd/, src/jd/gui/swing/jdgui/views/settings/panels/, src/jd/gui/swing/jdgui/views/settings/sidebar/, src/org/jdownloader/extensions/, src/org/jdownloader/controlling/contextmenu/gui/, src/org/jdownloader/controlling/contextmenu/, src/org/jdownloader/actions/, src/jd/gui/swing/jdgui/views/, src/jd/gui/swing/components/, src/jd/gui/swing/, src/jd/gui/swing/jdgui/views/settings/, src/jd/gui/swing/jdgui/views/settings/panels/anticaptcha/, src/org/jdownloader/captcha/v2/, src/jd/controlling/captcha/, src/jd/gui/swing/jdgui/components/, src/org/jdownloader/updatev2/, src/org/jdownloader/plugins/controller/, src/org/jdownloader/plugins/controller/crawler/, src/jd/controlling/proxy/, src/jd/gui/swing/dialog/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/dialog/, src/org/jdownloader/controlling/hosterrule/, src/org/jdownloader/plugins/controller/host/, src/org/jdownloader/auth/, src/org/jdownloader/api/accounts/v2/, src/org/jdownloader/api/accounts/, src/org/jdownloader/api/, src/jd/controlling/downloadcontroller/event/, src/org/jdownloader/api/downloads/, src/org/jdownloader/plugins/, src/org/jdownloader/logging/, src/jd/plugins/download/raf/, src/org/jdownloader/extensions/extraction/, src/org/jdownloader/controlling/packagizer/, src/org/jdownloader/controlling/filter/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/test/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/, src/jd/gui/swing/jdgui/views/settings/panels/packagizer/, src/jd/gui/swing/jdgui/views/settings/components/, src/org/jdownloader/gui/views/, src/org/jdownloader/controlling/, src/jd/controlling/faviconcontroller/, src/org/jdownloader/, src/jd/controlling/packagecontroller/, src/jd/controlling/linkcollector/autostart/, src/jd/controlling/linkcollector/, src/jd/controlling/linkcrawler/, src/jd/controlling/linkchecker/, src/org/jdownloader/plugins/components/youtube/, src/org/jdownloader/gui/translate/, src/jd/gui/, src/jd/gui/swing/jdgui/, src/jd/gui/swing/jdgui/interfaces/, src/org/jdownloader/gui/event/, src/org/jdownloader/gui/, src/org/jdownloader/images/, src/jd/config/, src/jd/controlling/downloadcontroller/, src/jd/plugins/download/, src/jd/nutils/, src/jd/utils/, src/jd/captcha/utils/, src/jd/captcha/gui/, src/jd/captcha/pixelgrid/, src/jd/captcha/configuration/, src/jd/captcha/, src/jd/plugins/, src/jd/controlling/accountchecker/, src/jd/controlling/, src/jd/: port them together.
- Imports `src/org/jdownloader/plugins/components/youtube/keepForCompatibility/`, `src/org/jdownloader/plugins/components/youtube/variants/`: port them first, or port them together.
- Null references x3: `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/YoutubeCompatibility.java:44`, `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/YoutubeCompatibility.java:51`, `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/YoutubeCompatibility.java:57`

### `src/org/jdownloader/captcha/v2/challenge/geetest/`

83 lines in 1 file, wave 3, priority 62, readiness 89, bridge **JNI**.

- 1 Maven dependencies not in the crate table: check them by hand.
- Imports `src/jd/plugins/`, `src/org/jdownloader/captcha/v2/`, `src/org/jdownloader/captcha/v2/solver/browser/`: port them first, or port them together.
- Null references x4: `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:36`, `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:78`, `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:92`
- Class inheritance x1: `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:26`
- Exceptions x4: `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:37`, `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:62`, `src/org/jdownloader/captcha/v2/challenge/geetest/GeeTestChallenge.java:67`

## Order by package

Packages come after the workspace packages they use. Inside a package, port by wave: a unit's imports are in earlier waves.

### 1. svn_trunk (`.`, portable, 48 test files)

| Wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `src/javax/enterprise/inject/` | ready | 13 | 100 | JNI | - |
| 0 | `src/jd/plugins/infogenerator/` | ready | 4 | 100 | JNI | - |
| 0 | `src/org/jdownloader/api/toolbar/specialurls/` | ready | 7 | 100 | JNI | - |
| 0 | `src/org/jdownloader/plugins/components/cryptojs/` | ready | 3 | 100 | JNI | - |
| 0 | `src/org/jdownloader/plugins/components/dcm/` | ready | 3 | 100 | JNI | - |
| 0 | `src/org/jdownloader/plugins/components/instagram/` | ready | 24 | 100 | JNI | - |
| 0 | `src/org/jdownloader/plugins/components/kvs/` | ready | 3 | 100 | JNI | - |
| 0 | `src/org/jdownloader/plugins/components/realDebridCom/api/` | ready | 57 | 100 | JNI | - |
| 0 | `src/org/jdownloader/captcha/v2/solver/experimental/` | ready | 97 | 99 | JNI | Concurrency (1) |
| 0 | `src/org/jdownloader/jdserv/stats/` | ready | 21 | 99 | JNI | - |
| 0 | `src/jd/nutils/nativeintegration/` | caution | 8 | 98 | JNI | - |
| 0 | `src/org/jdownloader/api/update/` | ready | 9 | 98 | JNI | - |
| 0 | `src/org/jdownloader/extensions/antistandby/translate/` | ready | 30 | 98 | JNI | - |
| 0 | `src/org/jdownloader/extensions/folderwatchV2/translate/` | ready | 27 | 98 | JNI | - |
| 0 | `src/org/jdownloader/extensions/growl/translate/` | ready | 20 | 98 | JNI | - |
| 0 | `src/org/jdownloader/extensions/infobar/translate/` | ready | 38 | 98 | JNI | - |
| 0 | `src/org/jdownloader/gui/statusbar/` | ready | 7 | 98 | JNI | Class inheritance (1) |
| 0 | `src/org/jdownloader/tests/` | ready | 15 | 98 | JNI | Class inheritance (1) |
| 0 | `src/jd/controlling/reconnect/pluginsinc/batch/translate/` | ready | 20 | 97 | JNI | - |
| 0 | `src/jd/controlling/reconnect/pluginsinc/extern/translate/` | ready | 20 | 97 | JNI | - |
| 0 | `src/org/jdownloader/api/cnl2/translate/` | ready | 17 | 97 | JNI | - |
| 0 | `src/org/jdownloader/extensions/chat/translate/` | ready | 45 | 97 | JNI | - |
| 0 | `src/org/jdownloader/credits/` | caution | 105 | 96 | JNI | Concurrency (1); Null references (1) |
| 0 | `src/org/jdownloader/extensions/shutdown/translate/` | ready | 74 | 95 | JNI | - |
| 0 | `src/jd/controlling/reconnect/pluginsinc/upnp/translate/` | ready | 50 | 94 | JNI | - |
| 0 | `src/org/jdownloader/actions/event/` | ready | 31 | 94 | JNI | Class inheritance (2); Dynamic typing (1) |
| 0 | `src/org/jdownloader/gui/jdtrayicon/translate/` | ready | 92 | 93 | JNI | - |
| 0 | `src/jd/gui/swing/jdgui/borders/` | caution | 69 | 92 | JNI | Division and modulo (4); Dynamic typing (1) |
| 0 | `src/jd/captcha/translate/` | ready | 126 | 91 | JNI | - |
| 0 | `src/org/jdownloader/swf/` | ready | 73 | 91 | JNI | Null references (4); Exceptions (9) |
| 0 | `src/org/jdownloader/controlling/domainrules/event/` | ready | 26 | 90 | JNI | Class inheritance (2); Null references (2) |
| 0 | `src/org/jdownloader/extensions/schedulerV2/translate/` | ready | 144 | 89 | JNI | - |
| 0 | `src/org/jdownloader/nativ/` | caution | 152 | 88 | JNI | Null references (6); Exceptions (15) |
| 0 | `src/jd/controlling/reconnect/pluginsinc/liveheader/translate/` | ready | 274 | 86 | JNI | - |
| 0 | `src/org/jdownloader/extensions/extraction/translate/` | ready | 272 | 83 | JNI | - |
| 0 | `src/org/jdownloader/icon/` | ready | 95 | 83 | JNI | Division and modulo (8); Null references (4) |
| 0 | `src/org/jdownloader/crosssystem/windows/apache/sanselan/` | ready | 135 | 82 | JNI | Integer width and overflow (12); Class inheritance (4) |
| 0 | `ressourcen/code-ressourcen/image4j/` | caution | 183 | 81 | JNI | Integer width and overflow (4); Null references (2) |
| 0 | `src/org/jdownloader/plugins/components/realDebridCom/api/json/` | ready | 414 | 81 | JNI | Class inheritance (9) |
| 0 | `src/org/jdownloader/gui/shortcuts/` | ready | 90 | 80 | JNI | Class inheritance (6); Null references (6) |
| 0 | `src/jd/controlling/reconnect/pluginsinc/liveheader/remotecall/` | ready | 272 | 78 | JNI | Hash iteration order (1); Null references (2) |
| 0 | `src/jd/gui/swing/components/multiprogress/` | ready | 147 | 76 | JNI | Dynamic typing (9); Division and modulo (7) |
| 0 | `src/org/jdownloader/extensions/extraction/content/` | ready | 130 | 75 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 0 | `src/org/jdownloader/captcha/utils/` | ready | 114 | 72 | JNI | String offsets and slicing (3); Integer width and overflow (12) |
| 0 | `src/org/jdownloader/par2/` | caution | 311 | 72 | JNI | Class inheritance (6); Reflection and prototypes (5) |
| 0 | `src/org/jdownloader/webcache/` | ready | 264 | 68 | JNI | Hash iteration order (1); Null references (15) |
| 0 | `src/org/jdownloader/encoding/` | ready | 234 | 62 | JNI | String offsets and slicing (21); Dynamic typing (6) |
| 0 | `src/org/jdownloader/controlling/browser/` | caution | 185 | 55 | JNI | String offsets and slicing (19); Hash iteration order (2) |
| 0 | `src/org/jdownloader/api/test/` | caution | 427 | 42 | JNI | String offsets and slicing (3); Hash iteration order (1) |
| 0 | `src/org/jdownloader/utils/` | caution | 227 | 40 | JNI | String offsets and slicing (1); Regexes built at runtime (1) |
| 0 | `src/org/jdownloader/container/sft/` | caution | 1524 | 0 | JNI | String offsets and slicing (5); Regex features the `regex` crate lacks (2) |
| 1 | `src/org/jdownloader/translate/` | ready | 978 | 61 | JNI | - |
| 2 | `src/org/jdownloader/plugins/components/realDebridCom/` | ready | 26 | 98 | JNI | - |
| 2 | `src/jd/gui/userio/` | caution | 34 | 97 | JNI | Null references (2); Class inheritance (1) |
| 2 | `src/jd/controlling/container/` | ready | 59 | 96 | JNI | Class inheritance (1) |
| 2 | `src/org/jdownloader/plugins/accounts/` | ready | 11 | 96 | JNI | - |
| 2 | `src/org/jdownloader/api/jdanywhere/api/interfaces/` | ready | 159 | 95 | JNI | - |
| 2 | `src/org/jdownloader/api/reconnect/` | ready | 18 | 95 | JNI | Class inheritance (1); Exceptions (2) |
| 2 | `src/org/jdownloader/plugins/tasks/` | ready | 73 | 94 | JNI | Class inheritance (2); Null references (1) |
| 2 | `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/` | ready | 53 | 93 | JNI | Null references (3) |
| 2 | `src/jd/controlling/reconnect/ipcheck/event/` | ready | 61 | 91 | JNI | Class inheritance (2) |
| 2 | `src/org/jdownloader/gui/mainmenu/action/` | ready | 64 | 91 | JNI | Class inheritance (2); Exceptions (2) |
| 2 | `src/org/jdownloader/api/jdanywhere/` | caution | 86 | 89 | JNI | Class inheritance (1); Null references (1) |
| 2 | `src/org/jdownloader/gui/views/downloads/context/submenu/` | ready | 62 | 89 | JNI | Class inheritance (6) |
| 2 | `src/jd/controlling/linkcollector/event/` | ready | 43 | 87 | JNI | Dynamic typing (6); Class inheritance (2) |
| 2 | `src/jd/gui/swing/jdgui/menu/actions/sendlogs/` | ready | 79 | 87 | JNI | Null references (6); Class inheritance (1) |
| 2 | `src/org/jdownloader/dialogs/` | ready | 188 | 87 | JNI | Null references (5); Class inheritance (2) |
| 2 | `src/jd/utils/locale/` | ready | 39 | 86 | JNI | Null references (2); Exceptions (4) |
| 2 | `src/org/jdownloader/api/content/` | ready | 78 | 86 | JNI | Null references (3); Class inheritance (1) |
| 2 | `src/org/jdownloader/api/jd/` | ready | 116 | 86 | JNI | Class inheritance (2); Dynamic typing (1) |
| 2 | `src/org/jdownloader/api/ui/` | ready | 60 | 86 | JNI | Class inheritance (1); Reflection and prototypes (1) |
| 2 | `src/jd/gui/swing/` | caution | 100 | 85 | JNI | Null references (4); Exceptions (4) |
| 2 | `src/jd/gui/swing/jdgui/maintab/` | ready | 189 | 85 | JNI | Class inheritance (4) |
| 2 | `src/org/jdownloader/api/myjdownloader/event/` | ready | 31 | 84 | JNI | Dynamic typing (2); Class inheritance (2) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/clickcaptcha/` | ready | 44 | 84 | JNI | Class inheritance (2) |
| 2 | `src/org/jdownloader/osevents/` | caution | 83 | 84 | JNI | Null references (4); Class inheritance (3) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/batch/` | ready | 171 | 83 | JNI | Class inheritance (2); Null references (1) |
| 2 | `src/org/jdownloader/crosssystem/idlegetter/` | caution | 80 | 83 | JNI | Class inheritance (3); Concurrency (3) |
| 2 | `src/org/jdownloader/plugins/components/youtube/variants/generics/` | ready | 96 | 82 | JNI | Class inheritance (8); Null references (6) |
| 2 | `src/org/jdownloader/gui/views/downloads/table/linkproperties/` | ready | 229 | 81 | JNI | String offsets and slicing (1); Null references (6) |
| 2 | `src/jd/controlling/linkcrawler/modifier/` | ready | 116 | 80 | JNI | Null references (8); Class inheritance (4) |
| 2 | `src/org/jdownloader/gui/mainmenu/container/` | ready | 88 | 80 | JNI | Class inheritance (8) |
| 2 | `src/org/jdownloader/extensions/extraction/contextmenu/` | ready | 90 | 79 | JNI | Dynamic typing (2); Null references (2) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/easybox804/` | ready | 153 | 78 | JNI | Class inheritance (2); Null references (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/urlordertable/` | ready | 204 | 78 | JNI | Hash iteration order (1); Class inheritance (3) |
| 2 | `src/org/jdownloader/captcha/event/` | ready | 64 | 78 | JNI | Dynamic typing (8); Class inheritance (2) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/actions/` | ready | 118 | 78 | JNI | Null references (6); Dynamic typing (5) |
| 2 | `src/org/jdownloader/controlling/lists/` | ready | 119 | 77 | JNI | Hash iteration order (1); Null references (11) |
| 2 | `src/jd/gui/swing/jdgui/components/speedmeter/` | ready | 77 | 76 | JNI | Division and modulo (3); Null references (2) |
| 2 | `src/org/jdownloader/gui/event/` | caution | 42 | 76 | JNI | Dynamic typing (3); Class inheritance (2) |
| 2 | `src/org/jdownloader/donate/` | caution | 362 | 75 | JNI | Integer width and overflow (10); Null references (1) |
| 2 | `src/jd/controlling/downloadcontroller/event/` | ready | 77 | 74 | JNI | Dynamic typing (6); Class inheritance (2) |
| 2 | `src/jd/gui/swing/jdgui/menu/actions/` | ready | 227 | 74 | JNI | Class inheritance (9); Reflection and prototypes (1) |
| 2 | `src/org/jdownloader/jna/windows/` | caution | 191 | 74 | JNI | Null references (13); Dynamic typing (2) |
| 2 | `src/org/jdownloader/plugins/components/containers/` | caution | 277 | 73 | JNI | Null references (12); Class inheritance (3) |
| 2 | `src/org/jdownloader/api/logs/` | ready | 184 | 72 | JNI | String offsets and slicing (1); Null references (11) |
| 2 | `src/org/jdownloader/extensions/extraction/actions/` | ready | 260 | 72 | JNI | Null references (18); Class inheritance (3) |
| 2 | `src/org/jdownloader/actions/` | ready | 117 | 71 | JNI | Null references (8); Dynamic typing (1) |
| 2 | `src/org/jdownloader/api/polling/` | ready | 240 | 71 | JNI | Hash iteration order (1); Null references (6) |
| 2 | `src/org/jdownloader/api/system/` | caution | 328 | 71 | JNI | Null references (14); Class inheritance (1) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/multiclickcaptcha/` | ready | 98 | 71 | JNI | Null references (8); Class inheritance (2) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/extern/` | ready | 224 | 70 | JNI | String offsets and slicing (3); Null references (4) |
| 2 | `src/jd/gui/swing/components/linkbutton/` | caution | 178 | 70 | JNI | Null references (23); Class inheritance (3) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/extensionmanager/` | ready | 384 | 70 | JNI | Null references (5); Class inheritance (4) |
| 2 | `src/jd/plugins/components/gopro/` | ready | 342 | 70 | JNI | Null references (7); Dynamic typing (2) |
| 2 | `src/org/jdownloader/api/accounts/` | ready | 297 | 70 | JNI | Hash iteration order (1); Null references (15) |
| 2 | `src/org/jdownloader/api/linkcrawler/` | ready | 129 | 70 | JNI | Hash iteration order (2); Dynamic typing (3) |
| 2 | `src/org/jdownloader/plugins/components/firefile/` | caution | 165 | 70 | JNI | Null references (20); Dynamic typing (2) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/liveheader/recoll/` | caution | 176 | 69 | JNI | Null references (13); Class inheritance (3) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/packagizer/test/` | ready | 243 | 69 | JNI | Regexes built at runtime (1); Null references (20) |
| 2 | `src/org/jdownloader/extensions/extraction/gui/config/` | ready | 383 | 68 | JNI | Null references (28); Dynamic typing (6) |
| 2 | `src/org/jdownloader/gui/notify/reconnect/` | caution | 222 | 68 | JNI | Class inheritance (5); Null references (4) |
| 2 | `src/org/jdownloader/osevents/multios/` | ready | 111 | 68 | JNI | Hash iteration order (2); Reflection and prototypes (19) |
| 2 | `src/org/jdownloader/updatev2/restart/` | caution | 252 | 68 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/jd/controlling/linkcollector/autostart/` | ready | 205 | 67 | JNI | Concurrency (4); Null references (4) |
| 2 | `src/jd/gui/swing/jdgui/views/myjd/panels/` | ready | 511 | 67 | JNI | Class inheritance (8); Null references (6) |
| 2 | `src/org/jdownloader/dlc/` | ready | 186 | 67 | JNI | String offsets and slicing (1); Null references (22) |
| 2 | `src/org/jdownloader/gui/helpdialogs/` | ready | 221 | 67 | JNI | Null references (20); Dynamic typing (2) |
| 2 | `src/jd/captcha/gui/` | caution | 160 | 66 | JNI | Null references (7); Integer width and overflow (4) |
| 2 | `src/org/jdownloader/api/device/` | ready | 203 | 66 | JNI | Null references (16); Dynamic typing (6) |
| 2 | `src/org/jdownloader/gui/views/downloads/contextmenumanager/` | caution | 271 | 66 | JNI | Null references (4); Class inheritance (3) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/overview/` | ready | 360 | 66 | JNI | Null references (25); Class inheritance (10) |
| 2 | `src/org/jdownloader/downloader/text/` | ready | 191 | 65 | JNI | String offsets and slicing (1); Null references (12) |
| 2 | `src/jd/gui/swing/jdgui/views/` | ready | 156 | 64 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/basicauthentication/` | caution | 411 | 64 | JNI | Null references (11); Class inheritance (7) |
| 2 | `src/org/jdownloader/api/extensions/` | ready | 253 | 62 | JNI | Regexes built at runtime (3); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/gui/jdtrayicon/actions/` | ready | 389 | 61 | JNI | Class inheritance (18); Dynamic typing (8) |
| 2 | `src/org/jdownloader/gui/notify/downloads/` | ready | 395 | 61 | JNI | Null references (11); Class inheritance (8) |
| 2 | `src/org/jdownloader/controlling/download/` | ready | 183 | 60 | JNI | Dynamic typing (18); Class inheritance (8) |
| 2 | `src/org/jdownloader/controlling/ffmpeg/json/` | ready | 424 | 60 | JNI | Null references (10); Class inheritance (5) |
| 2 | `src/org/jdownloader/extensions/extraction/gui/bubble/` | caution | 302 | 60 | JNI | Null references (26); Class inheritance (5) |
| 2 | `src/org/jdownloader/extensions/extraction/gui/iffileexistsdialog/` | ready | 378 | 60 | JNI | String offsets and slicing (5); Null references (31) |
| 2 | `src/org/jdownloader/gui/views/downloads/columns/candidatetooltip/` | caution | 461 | 60 | JNI | Null references (18); Class inheritance (11) |
| 2 | `src/org/jdownloader/jdserv/` | caution | 207 | 60 | JNI | Hash iteration order (2); Dynamic typing (2) |
| 2 | `src/org/jdownloader/startup/` | ready | 366 | 60 | JNI | Hash iteration order (1); Null references (17) |
| 2 | `src/org/jdownloader/api/extraction/` | ready | 337 | 59 | JNI | Hash iteration order (3); Null references (31) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/powcaptcha/` | ready | 221 | 59 | JNI | Null references (19); Class inheritance (5) |
| 2 | `src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/action/` | ready | 479 | 59 | JNI | String offsets and slicing (1); Null references (33) |
| 2 | `src/org/jdownloader/controlling/linkcrawler/` | ready | 190 | 58 | JNI | String offsets and slicing (6); Null references (8) |
| 2 | `src/org/jdownloader/plugins/controller/container/` | caution | 156 | 58 | JNI | Regex features the `regex` crate lacks (2); Regexes built at runtime (2) |
| 2 | `src/jd/nutils/io/` | caution | 210 | 56 | JNI | Regex features the `regex` crate lacks (1); Regexes built at runtime (1) |
| 2 | `src/org/jdownloader/api/myjdownloader/api/` | ready | 247 | 55 | JNI | Null references (19); Class inheritance (2) |
| 2 | `src/org/jdownloader/api/accounts/v2/` | ready | 371 | 54 | JNI | Hash iteration order (3); Null references (24) |
| 2 | `src/org/jdownloader/startup/commands/` | caution | 522 | 54 | JNI | String offsets and slicing (1); Class inheritance (18) |
| 2 | `src/org/jdownloader/plugins/components/youtube/converter/` | caution | 312 | 52 | JNI | String offsets and slicing (10); Null references (20) |
| 2 | `src/jd/gui/swing/jdgui/interfaces/` | caution | 212 | 51 | JNI | Dynamic typing (14); Null references (8) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/oauth/` | caution | 360 | 51 | JNI | Null references (10); Dynamic typing (9) |
| 2 | `src/org/jdownloader/controlling/domainrules/` | caution | 227 | 51 | JNI | Regexes built at runtime (9); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/logging/` | caution | 185 | 51 | JNI | Dynamic typing (21); Null references (17) |
| 2 | `src/jd/gui/swing/laf/` | caution | 533 | 50 | JNI | Null references (26); Dynamic typing (12) |
| 2 | `src/org/jdownloader/gui/dialog/` | caution | 576 | 50 | JNI | Null references (19); Class inheritance (10) |
| 2 | `src/jd/gui/` | caution | 334 | 49 | JNI | Regexes built at runtime (1); Null references (25) |
| 2 | `src/org/jdownloader/plugins/components/archiveorg/` | caution | 448 | 49 | JNI | Hash iteration order (1); Null references (14) |
| 2 | `src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/` | caution | 329 | 48 | JNI | Null references (11); Concurrency (5) |
| 2 | `src/org/jdownloader/gui/notify/captcha/` | caution | 551 | 48 | JNI | Null references (17); Class inheritance (10) |
| 2 | `src/org/jdownloader/plugins/components/hds/` | caution | 252 | 47 | JNI | String offsets and slicing (4); Null references (38) |
| 2 | `src/org/jdownloader/captcha/v2/solver/gui/` | caution | 415 | 46 | JNI | Null references (18); Dynamic typing (9) |
| 2 | `src/org/jdownloader/` | caution | 215 | 45 | JNI | String offsets and slicing (4); Hash iteration order (1) |
| 2 | `src/org/jdownloader/premium/` | caution | 302 | 45 | JNI | Null references (38); Dynamic typing (10) |
| 2 | `src/org/jdownloader/settings/staticreferences/` | caution | 923 | 45 | JNI | Dynamic typing (23); Null references (1) |
| 2 | `src/org/jdownloader/net/` | caution | 798 | 44 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/content/v2/` | caution | 304 | 43 | JNI | Hash iteration order (1); Null references (15) |
| 2 | `src/org/jdownloader/gui/` | caution | 501 | 43 | JNI | String offsets and slicing (2); Reflection and prototypes (12) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/columns/` | caution | 615 | 43 | JNI | Dynamic typing (84); Null references (47) |
| 2 | `src/jd/controlling/accountchecker/` | caution | 225 | 42 | JNI | Hash iteration order (1); Concurrency (12) |
| 2 | `src/org/jdownloader/api/jdanywhere/api/storable/` | caution | 694 | 42 | JNI | String offsets and slicing (6); Null references (66) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/stringcaptcha/` | caution | 209 | 42 | JNI | String offsets and slicing (2); Null references (11) |
| 2 | `src/jd/captcha/pixelobject/` | caution | 498 | 40 | JNI | String offsets and slicing (1); Regexes built at runtime (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/` | caution | 1030 | 40 | JNI | Null references (34); Class inheritance (20) |
| 2 | `src/org/jdownloader/captcha/v2/solver/service/` | caution | 398 | 40 | JNI | String offsets and slicing (3); Null references (42) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/` | caution | 769 | 39 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/myjdownloader/remotemenu/` | caution | 350 | 39 | JNI | Hash iteration order (3); String offsets and slicing (2) |
| 2 | `src/org/jdownloader/plugins/components/youtube/choosevariantdialog/` | caution | 780 | 39 | JNI | Hash iteration order (1); Null references (46) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/upnp/cling/` | caution | 381 | 37 | JNI | Hash iteration order (1); Null references (24) |
| 2 | `src/jd/gui/swing/jdgui/menu/` | caution | 639 | 37 | JNI | Dynamic typing (23); Class inheritance (12) |
| 2 | `src/jd/nutils/zip/` | caution | 424 | 37 | JNI | String offsets and slicing (7); Regexes built at runtime (2) |
| 2 | `src/org/jdownloader/api/linkcollector/` | caution | 754 | 37 | JNI | Hash iteration order (2); Null references (37) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/` | caution | 667 | 37 | JNI | Hash iteration order (2); Null references (17) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/recaptcha/v1/` | caution | 505 | 37 | JNI | String offsets and slicing (2); Null references (44) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/speedporthybrid/` | caution | 421 | 36 | JNI | String offsets and slicing (5); Null references (13) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/test/` | caution | 908 | 36 | JNI | Null references (34); Dynamic typing (14) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/reconnect/` | caution | 750 | 36 | JNI | Dynamic typing (14); Null references (11) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/cutcaptcha/` | caution | 342 | 36 | JNI | Regex features the `regex` crate lacks (2); Regexes built at runtime (1) |
| 2 | `src/org/jdownloader/captcha/v2/solver/` | caution | 386 | 36 | JNI | String offsets and slicing (3); Null references (19) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/properties/` | caution | 869 | 36 | JNI | Null references (44); Dynamic typing (30) |
| 2 | `src/org/jdownloader/api/toolbar/` | caution | 500 | 35 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/utils/` | caution | 574 | 35 | JNI | Hash iteration order (3); Dynamic typing (62) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/altcha/` | caution | 315 | 35 | JNI | Regex features the `regex` crate lacks (1); Regexes built at runtime (1) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/dragdrop/` | caution | 462 | 35 | JNI | Hash iteration order (1); Null references (54) |
| 2 | `src/jd/captcha/configuration/` | caution | 686 | 33 | JNI | String offsets and slicing (29); Null references (24) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/dialog/` | caution | 814 | 32 | JNI | Hash iteration order (1); Dynamic typing (67) |
| 2 | `src/org/jdownloader/captcha/v2/solver/captchasolutions/` | caution | 561 | 32 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/notify/` | caution | 587 | 32 | JNI | String offsets and slicing (2); Null references (32) |
| 2 | `src/jd/crypt/` | caution | 768 | 31 | JNI | Dynamic typing (55); Integer width and overflow (37) |
| 2 | `src/org/jdownloader/api/useragent/` | caution | 439 | 31 | JNI | Regexes built at runtime (3); Regex features the `regex` crate lacks (2) |
| 2 | `src/org/jdownloader/captcha/blacklist/` | caution | 615 | 31 | JNI | Regexes built at runtime (4); Null references (38) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/columns/` | caution | 688 | 31 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/images/` | caution | 363 | 31 | JNI | Hash iteration order (2); Null references (16) |
| 2 | `src/jd/gui/swing/jdgui/views/myjd/` | caution | 623 | 30 | JNI | Null references (31); Dynamic typing (15) |
| 2 | `src/org/jdownloader/api/captcha/` | caution | 631 | 30 | JNI | Hash iteration order (1); Null references (22) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/keycaptcha/dialog/` | caution | 717 | 30 | JNI | String offsets and slicing (1); Null references (15) |
| 2 | `src/org/jdownloader/captcha/v2/solver/endcaptcha/` | caution | 531 | 30 | JNI | Hash iteration order (1); Null references (17) |
| 2 | `src/jd/gui/swing/jdgui/components/toolbar/` | caution | 750 | 29 | JNI | Hash iteration order (1); Null references (49) |
| 2 | `src/org/jdownloader/captcha/v2/solver/jac/` | caution | 330 | 29 | JNI | Hash iteration order (3); Dynamic typing (12) |
| 2 | `src/org/jdownloader/gui/components/` | caution | 426 | 29 | JNI | Regex features the `regex` crate lacks (3); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/captcha/v2/solver/cheapcaptcha/` | caution | 516 | 28 | JNI | Hash iteration order (1); Null references (9) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/context/` | caution | 907 | 28 | JNI | Dynamic typing (49); Null references (39) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/actions/` | caution | 717 | 27 | JNI | String offsets and slicing (3); Null references (22) |
| 2 | `src/org/jdownloader/captcha/v2/tester/` | caution | 580 | 26 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/downloads/v2/` | caution | 866 | 25 | JNI | Hash iteration order (2); Null references (32) |
| 2 | `src/org/jdownloader/gui/notify/linkcrawler/` | caution | 610 | 25 | JNI | String offsets and slicing (9); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/settings/` | caution | 381 | 25 | JNI | String offsets and slicing (2); Regex features the `regex` crate lacks (2) |
| 2 | `src/org/jdownloader/gui/views/downloads/` | caution | 795 | 25 | JNI | Null references (28); Class inheritance (13) |
| 2 | `src/org/jdownloader/downloader/segment/` | caution | 865 | 24 | JNI | String offsets and slicing (4); Null references (53) |
| 2 | `src/org/jdownloader/plugins/components/hls/` | caution | 1045 | 24 | JNI | Regexes built at runtime (2); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/api/config/` | caution | 538 | 23 | JNI | String offsets and slicing (4); Regexes built at runtime (3) |
| 2 | `src/org/jdownloader/gui/views/downloads/action/replacer/` | caution | 719 | 23 | JNI | String offsets and slicing (19); Hash iteration order (1) |
| 2 | `src/jd/gui/swing/components/` | caution | 744 | 22 | JNI | String offsets and slicing (2); Null references (60) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/pluginsettings/` | caution | 572 | 22 | JNI | Regexes built at runtime (3); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/crosssystem/macos/` | caution | 667 | 22 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/org/jdownloader/plugins/components/youtube/itag/` | caution | 984 | 22 | JNI | Regexes built at runtime (1); Hash iteration order (1) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/upnp/` | caution | 728 | 21 | JNI | Regex features the `regex` crate lacks (2); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/extensions/extraction/gui/` | caution | 933 | 21 | JNI | String offsets and slicing (3); Null references (24) |
| 2 | `src/jd/controlling/captcha/` | caution | 672 | 20 | JNI | Null references (37); Concurrency (10) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/cloudflareturnstile/` | caution | 339 | 20 | JNI | Regexes built at runtime (2); Hash iteration order (2) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/liveheader/validate/` | caution | 698 | 19 | JNI | String offsets and slicing (20); Hash iteration order (2) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/` | caution | 1081 | 19 | JNI | String offsets and slicing (5); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/auth/` | caution | 454 | 18 | JNI | String offsets and slicing (6); Regexes built at runtime (4) |
| 2 | `src/org/jdownloader/captcha/v2/solver/antiCaptchaCom/` | caution | 753 | 18 | JNI | Hash iteration order (3); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/downloader/hds/` | caution | 653 | 18 | JNI | String offsets and slicing (5); Integer width and overflow (27) |
| 2 | `src/org/jdownloader/gui/packagehistorycontroller/` | caution | 614 | 18 | JNI | String offsets and slicing (5); Null references (29) |
| 2 | `src/org/jdownloader/gui/views/downloads/overviewpanel/` | caution | 1067 | 18 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/org/jdownloader/extensions/extraction/bindings/file/` | caution | 348 | 17 | JNI | String offsets and slicing (9); Regexes built at runtime (3) |
| 2 | `src/org/jdownloader/controlling/hosterrule/` | caution | 1101 | 16 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/linkcollector/v2/` | caution | 1110 | 15 | JNI | String offsets and slicing (2); Hash iteration order (2) |
| 2 | `src/org/jdownloader/gui/toolbar/` | caution | 924 | 15 | JNI | Hash iteration order (1); Dynamic typing (25) |
| 2 | `src/org/jdownloader/api/cnl2/` | caution | 883 | 14 | JNI | String offsets and slicing (2); Hash iteration order (2) |
| 2 | `src/org/jdownloader/settings/advanced/` | caution | 710 | 14 | JNI | String offsets and slicing (2); Hash iteration order (2) |
| 2 | `src/org/jdownloader/gui/mainmenu/` | caution | 1032 | 13 | JNI | String offsets and slicing (3); Null references (32) |
| 2 | `src/org/jdownloader/gui/sponsor/` | caution | 1015 | 13 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/views/` | caution | 808 | 13 | JNI | Hash iteration order (3); Null references (51) |
| 2 | `src/org/jdownloader/gui/views/downloads/table/` | caution | 743 | 12 | JNI | Hash iteration order (2); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/api/dialog/` | caution | 698 | 11 | JNI | String offsets and slicing (8); Hash iteration order (2) |
| 2 | `src/org/jdownloader/plugins/components/youtube/keepForCompatibility/` | caution | 1777 | 11 | JNI | String offsets and slicing (2); Null references (609) |
| 2 | `src/jd/controlling/reconnect/ipcheck/` | caution | 606 | 10 | JNI | Regex features the `regex` crate lacks (5); Regexes built at runtime (3) |
| 2 | `src/org/jdownloader/captcha/v2/solver/dbc/` | caution | 813 | 9 | JNI | Hash iteration order (3); Dynamic typing (29) |
| 2 | `src/org/jdownloader/plugins/components/google/` | caution | 713 | 9 | JNI | String offsets and slicing (16); Hash iteration order (1) |
| 2 | `src/org/jdownloader/plugins/controller/crawler/` | caution | 662 | 9 | JNI | Hash iteration order (2); Null references (75) |
| 2 | `src/org/jdownloader/gui/views/downloads/properties/` | caution | 1588 | 8 | JNI | Null references (113); Dynamic typing (27) |
| 2 | `src/org/jdownloader/captcha/v2/solver/twocaptcha/` | caution | 840 | 7 | JNI | Hash iteration order (2); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/captcha/v2/solverjob/` | caution | 825 | 7 | JNI | String offsets and slicing (2); Hash iteration order (2) |
| 2 | `src/jd/controlling/linkchecker/` | caution | 677 | 6 | JNI | Hash iteration order (3); Null references (43) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/` | caution | 805 | 6 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/components/` | caution | 914 | 6 | JNI | String offsets and slicing (6); Hash iteration order (1) |
| 2 | `src/org/jdownloader/api/plugins/` | caution | 772 | 6 | JNI | Regexes built at runtime (3); Regex features the `regex` crate lacks (2) |
| 2 | `src/org/jdownloader/gui/views/downloads/bottombar/` | caution | 1292 | 6 | JNI | Regex features the `regex` crate lacks (1); Null references (62) |
| 2 | `src/org/jdownloader/plugins/components/usenet/` | caution | 998 | 6 | JNI | String offsets and slicing (5); Hash iteration order (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/sidebar/` | caution | 1041 | 4 | JNI | Hash iteration order (1); Null references (70) |
| 2 | `src/org/jdownloader/captcha/v2/solver/imagetyperz/` | caution | 658 | 4 | JNI | String offsets and slicing (12); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/context/rename/` | caution | 886 | 3 | JNI | String offsets and slicing (9); Regexes built at runtime (8) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/hcaptcha/` | caution | 636 | 2 | JNI | Regexes built at runtime (6); Regex features the `regex` crate lacks (2) |
| 2 | `src/jd/` | caution | 1137 | 0 | JNI | Null references (44); Dynamic typing (14) |
| 2 | `src/jd/captcha/` | caution | 3479 | 0 | JNI | String offsets and slicing (26); Regex features the `regex` crate lacks (1) |
| 2 | `src/jd/captcha/pixelgrid/` | caution | 3482 | 0 | JNI | String offsets and slicing (10); Hash iteration order (2) |
| 2 | `src/jd/captcha/utils/` | caution | 1773 | 0 | JNI | String offsets and slicing (2); Integer width and overflow (97) |
| 2 | `src/jd/config/` | caution | 1089 | 0 | JNI | String offsets and slicing (4); Hash iteration order (1) |
| 2 | `src/jd/controlling/` | caution | 3061 | 0 | JNI | String offsets and slicing (9); Regexes built at runtime (6) |
| 2 | `src/jd/controlling/downloadcontroller/` | caution | 11254 | 0 | JNI | String offsets and slicing (66); Hash iteration order (12) |
| 2 | `src/jd/controlling/faviconcontroller/` | caution | 1346 | 0 | JNI | String offsets and slicing (17); Hash iteration order (2) |
| 2 | `src/jd/controlling/linkcollector/` | caution | 4549 | 0 | JNI | String offsets and slicing (33); Regexes built at runtime (6) |
| 2 | `src/jd/controlling/linkcrawler/` | caution | 6613 | 0 | JNI | String offsets and slicing (32); Regexes built at runtime (15) |
| 2 | `src/jd/controlling/packagecontroller/` | caution | 1584 | 0 | JNI | String offsets and slicing (9); Hash iteration order (2) |
| 2 | `src/jd/controlling/proxy/` | caution | 2554 | 0 | JNI | String offsets and slicing (12); Hash iteration order (3) |
| 2 | `src/jd/controlling/reconnect/` | caution | 1528 | 0 | JNI | String offsets and slicing (9); Regexes built at runtime (5) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/liveheader/` | caution | 4143 | 0 | JNI | String offsets and slicing (49); Hash iteration order (8) |
| 2 | `src/jd/controlling/reconnect/pluginsinc/liveheader/recorder/` | caution | 793 | 0 | JNI | String offsets and slicing (12); Regexes built at runtime (11) |
| 2 | `src/jd/gui/swing/dialog/` | caution | 2981 | 0 | JNI | String offsets and slicing (10); Regexes built at runtime (4) |
| 2 | `src/jd/gui/swing/jdgui/` | caution | 2806 | 0 | JNI | Regexes built at runtime (13); String offsets and slicing (2) |
| 2 | `src/jd/gui/swing/jdgui/components/` | caution | 1505 | 0 | JNI | Hash iteration order (2); Null references (47) |
| 2 | `src/jd/gui/swing/jdgui/components/premiumbar/` | caution | 1445 | 0 | JNI | Hash iteration order (3); Null references (61) |
| 2 | `src/jd/gui/swing/jdgui/components/toolbar/actions/` | caution | 1783 | 0 | JNI | Null references (47); Class inheritance (30) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/` | caution | 2205 | 0 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/advanced/` | caution | 1441 | 0 | JNI | String offsets and slicing (2); Null references (79) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/anticaptcha/` | caution | 10766 | 0 | JNI | String offsets and slicing (9); Hash iteration order (4) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/` | caution | 1969 | 0 | JNI | String offsets and slicing (12); Regexes built at runtime (6) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/packagizer/` | caution | 1719 | 0 | JNI | Hash iteration order (2); Null references (63) |
| 2 | `src/jd/gui/swing/jdgui/views/settings/panels/proxy/` | caution | 1700 | 0 | JNI | String offsets and slicing (5); Null references (57) |
| 2 | `src/jd/nutils/` | caution | 4322 | 0 | JNI | String offsets and slicing (363); Regex features the `regex` crate lacks (4) |
| 2 | `src/jd/plugins/` | caution | 17388 | 0 | JNI | String offsets and slicing (71); Regex features the `regex` crate lacks (15) |
| 2 | `src/jd/plugins/components/` | caution | 1963 | 0 | JNI | String offsets and slicing (21); Regex features the `regex` crate lacks (2) |
| 2 | `src/jd/plugins/decrypter/` | caution | 152291 | 0 | JNI | String offsets and slicing (618); Regexes built at runtime (447) |
| 2 | `src/jd/plugins/download/` | caution | 1772 | 0 | JNI | String offsets and slicing (18); Null references (82) |
| 2 | `src/jd/plugins/download/raf/` | caution | 4308 | 0 | JNI | String offsets and slicing (11); Hash iteration order (4) |
| 2 | `src/jd/plugins/hoster/` | caution | 300012 | 0 | JNI | String offsets and slicing (606); Regexes built at runtime (430) |
| 2 | `src/jd/utils/` | caution | 858 | 0 | JNI | String offsets and slicing (8); Regex features the `regex` crate lacks (3) |
| 2 | `src/org/jdownloader/api/` | caution | 1683 | 0 | JNI | Hash iteration order (4); String offsets and slicing (2) |
| 2 | `src/org/jdownloader/api/downloads/` | caution | 1841 | 0 | JNI | Hash iteration order (6); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/api/jdanywhere/api/` | caution | 1859 | 0 | JNI | String offsets and slicing (6); Hash iteration order (2) |
| 2 | `src/org/jdownloader/api/myjdownloader/` | caution | 3755 | 0 | JNI | Hash iteration order (4); Regexes built at runtime (2) |
| 2 | `src/org/jdownloader/captcha/v2/` | caution | 6947 | 0 | JNI | String offsets and slicing (20); Regexes built at runtime (7) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/keycaptcha/` | caution | 1237 | 0 | JNI | String offsets and slicing (58); Hash iteration order (1) |
| 2 | `src/org/jdownloader/captcha/v2/challenge/recaptcha/v2/` | caution | 1315 | 0 | JNI | Regexes built at runtime (12); Regex features the `regex` crate lacks (3) |
| 2 | `src/org/jdownloader/captcha/v2/solver/browser/` | caution | 1738 | 0 | JNI | Hash iteration order (2); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/captcha/v2/solver/solver9kw/` | caution | 2532 | 0 | JNI | String offsets and slicing (19); Hash iteration order (3) |
| 2 | `src/org/jdownloader/container/` | caution | 2045 | 0 | JNI | String offsets and slicing (47); Hash iteration order (4) |
| 2 | `src/org/jdownloader/controlling/` | caution | 1478 | 0 | JNI | Hash iteration order (10); String offsets and slicing (5) |
| 2 | `src/org/jdownloader/controlling/contextmenu/` | caution | 2004 | 0 | JNI | String offsets and slicing (9); Hash iteration order (7) |
| 2 | `src/org/jdownloader/controlling/contextmenu/gui/` | caution | 2990 | 0 | JNI | String offsets and slicing (35); Hash iteration order (2) |
| 2 | `src/org/jdownloader/controlling/ffmpeg/` | caution | 2199 | 0 | JNI | String offsets and slicing (11); Hash iteration order (3) |
| 2 | `src/org/jdownloader/controlling/filter/` | caution | 3475 | 0 | JNI | Regexes built at runtime (60); String offsets and slicing (10) |
| 2 | `src/org/jdownloader/controlling/packagizer/` | caution | 1661 | 0 | JNI | Regexes built at runtime (26); String offsets and slicing (9) |
| 2 | `src/org/jdownloader/downloader/hls/` | caution | 2966 | 0 | JNI | String offsets and slicing (20); Hash iteration order (4) |
| 2 | `src/org/jdownloader/extensions/` | caution | 1644 | 0 | JNI | String offsets and slicing (7); Regex features the `regex` crate lacks (2) |
| 2 | `src/org/jdownloader/extensions/extraction/` | caution | 4001 | 0 | JNI | String offsets and slicing (13); Regexes built at runtime (12) |
| 2 | `src/org/jdownloader/extensions/extraction/bindings/crawledlink/` | caution | 574 | 0 | JNI | String offsets and slicing (9); Regexes built at runtime (3) |
| 2 | `src/org/jdownloader/extensions/extraction/bindings/downloadlink/` | caution | 696 | 0 | JNI | String offsets and slicing (9); Hash iteration order (4) |
| 2 | `src/org/jdownloader/extensions/extraction/multi/` | caution | 4865 | 0 | JNI | String offsets and slicing (43); Regexes built at runtime (40) |
| 2 | `src/org/jdownloader/extensions/extraction/split/` | caution | 1680 | 0 | JNI | String offsets and slicing (26); Regexes built at runtime (14) |
| 2 | `src/org/jdownloader/gui/jdtrayicon/` | caution | 1426 | 0 | JNI | Regex features the `regex` crate lacks (2); Null references (76) |
| 2 | `src/org/jdownloader/gui/notify/gui/` | caution | 1333 | 0 | JNI | Hash iteration order (1); Null references (55) |
| 2 | `src/org/jdownloader/gui/toolbar/action/` | caution | 1950 | 0 | JNI | String offsets and slicing (3); Regexes built at runtime (1) |
| 2 | `src/org/jdownloader/gui/translate/` | caution | 5450 | 0 | JNI | - |
| 2 | `src/org/jdownloader/gui/views/components/` | caution | 1335 | 0 | JNI | String offsets and slicing (11); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/views/components/packagetable/` | caution | 4197 | 0 | JNI | String offsets and slicing (21); Regex features the `regex` crate lacks (2) |
| 2 | `src/org/jdownloader/gui/views/downloads/action/` | caution | 3748 | 0 | JNI | String offsets and slicing (9); Hash iteration order (4) |
| 2 | `src/org/jdownloader/gui/views/downloads/columns/` | caution | 4223 | 0 | JNI | String offsets and slicing (8); Dynamic typing (263) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/` | caution | 1976 | 0 | JNI | String offsets and slicing (4); Hash iteration order (2) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/addlinksdialog/` | caution | 1330 | 0 | JNI | String offsets and slicing (2); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/bottombar/` | caution | 1278 | 0 | JNI | String offsets and slicing (5); Hash iteration order (1) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/contextmenu/` | caution | 2834 | 0 | JNI | String offsets and slicing (6); Hash iteration order (3) |
| 2 | `src/org/jdownloader/gui/views/linkgrabber/quickfilter/` | caution | 1618 | 0 | JNI | Hash iteration order (5); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/plugins/` | caution | 1225 | 0 | JNI | String offsets and slicing (1); Dynamic typing (69) |
| 2 | `src/org/jdownloader/plugins/components/` | caution | 13195 | 0 | JNI | String offsets and slicing (54); Regexes built at runtime (42) |
| 2 | `src/org/jdownloader/plugins/components/captchasolver/` | caution | 1231 | 0 | JNI | Hash iteration order (4); Null references (65) |
| 2 | `src/org/jdownloader/plugins/components/config/` | caution | 10675 | 0 | JNI | Class inheritance (141); Null references (3) |
| 2 | `src/org/jdownloader/plugins/components/youtube/` | caution | 6974 | 0 | JNI | String offsets and slicing (20); Regexes built at runtime (10) |
| 2 | `src/org/jdownloader/plugins/components/youtube/configpanel/` | caution | 2699 | 0 | JNI | String offsets and slicing (4); Hash iteration order (4) |
| 2 | `src/org/jdownloader/plugins/components/youtube/variants/` | caution | 3063 | 0 | JNI | String offsets and slicing (3); Hash iteration order (2) |
| 2 | `src/org/jdownloader/plugins/config/` | caution | 985 | 0 | JNI | Regexes built at runtime (2); Hash iteration order (2) |
| 2 | `src/org/jdownloader/plugins/controller/` | caution | 1818 | 0 | JNI | String offsets and slicing (10); Hash iteration order (5) |
| 2 | `src/org/jdownloader/plugins/controller/host/` | caution | 1259 | 0 | JNI | Hash iteration order (4); String offsets and slicing (3) |
| 2 | `src/org/jdownloader/scripting/` | caution | 1611 | 0 | JNI | String offsets and slicing (9); Regex features the `regex` crate lacks (1) |
| 2 | `src/org/jdownloader/settings/` | caution | 2952 | 0 | JNI | Hash iteration order (3); String offsets and slicing (1) |
| 2 | `src/org/jdownloader/updatev2/` | caution | 2209 | 0 | JNI | String offsets and slicing (16); Regexes built at runtime (6) |
| 2 | `src/org/jdownloader/updatev2/gui/` | caution | 1739 | 0 | JNI | String offsets and slicing (7); Hash iteration order (1) |
| 3 | `src/org/jdownloader/jna/unix/` | caution | 37 | 98 | JNI | Null references (2); Exceptions (3) |
| 3 | `src/org/jdownloader/extensions/chat/settings/` | ready | 61 | 94 | JNI | Null references (4); Class inheritance (1) |
| 3 | `src/org/jdownloader/extensions/shutdown/actions/` | ready | 44 | 91 | JNI | Class inheritance (2); Null references (2) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/geetest/` | ready | 83 | 89 | JNI | Null references (4); Class inheritance (1) |
| 3 | `tools/` | ready | 131 | 89 | JNI | Null references (8); Exceptions (2) |
| 3 | `src/org/jdownloader/launcher/` | ready | 131 | 86 | JNI | Null references (8); Class inheritance (1) |
| 3 | `src/org/jdownloader/extensions/growl/` | ready | 115 | 83 | JNI | Null references (4); Class inheritance (2) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/adverigo/` | ready | 107 | 81 | JNI | Null references (6); Exceptions (7) |
| 3 | `src/org/jdownloader/extensions/translator/gui/actions/` | ready | 99 | 81 | JNI | String offsets and slicing (1); Class inheritance (4) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/model/` | ready | 180 | 77 | JNI | Null references (4); Class inheritance (1) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/helpers/` | caution | 105 | 76 | JNI | Hash iteration order (1); Null references (19) |
| 3 | `src/org/jdownloader/captcha/api/` | caution | 119 | 75 | JNI | Concurrency (6); Null references (5) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/areyouahuman/` | ready | 198 | 73 | JNI | Null references (18); Class inheritance (5) |
| 3 | `src/org/jdownloader/gui/laf/plain/` | ready | 205 | 73 | JNI | Null references (5); Dynamic typing (2) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/antibotsystem/` | caution | 139 | 71 | JNI | Regexes built at runtime (1); Null references (8) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/solvemedia/` | caution | 231 | 68 | JNI | Null references (18); Class inheritance (1) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/gui/actions/` | ready | 207 | 68 | JNI | String offsets and slicing (1); Null references (17) |
| 3 | `src/org/jdownloader/gui/laf/jddefault/` | ready | 194 | 67 | JNI | Null references (7); Dynamic typing (3) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/sweetcaptcha/` | ready | 215 | 63 | JNI | Null references (25); Class inheritance (5) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/confidentcaptcha/` | caution | 230 | 62 | JNI | String offsets and slicing (1); Null references (15) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/xsolver/` | ready | 475 | 60 | JNI | Hash iteration order (1); Division and modulo (14) |
| 3 | `src/org/jdownloader/captcha/v2/test/` | caution | 332 | 60 | JNI | Hash iteration order (1); Null references (47) |
| 3 | `src/org/jdownloader/captcha/v2/challenge/adscaptcha/` | ready | 334 | 56 | JNI | Null references (23); Dynamic typing (2) |
| 3 | `src/jd/update/` | ready | 437 | 53 | JNI | String offsets and slicing (3); Null references (24) |
| 3 | `src/org/jdownloader/extensions/infobar/` | ready | 588 | 52 | JNI | Null references (17); Class inheritance (9) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/` | ready | 376 | 52 | JNI | Null references (10); Integer width and overflow (7) |
| 3 | `src/org/jdownloader/crosssystem/windows/` | caution | 427 | 49 | JNI | Null references (14); Division and modulo (11) |
| 3 | `src/jd/nutils/svn/` | caution | 576 | 39 | JNI | String offsets and slicing (24); Null references (37) |
| 3 | `src/org/jdownloader/extensions/shutdown/` | caution | 1031 | 33 | JNI | Null references (40); Class inheritance (12) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/gui/` | caution | 618 | 29 | JNI | Hash iteration order (1); Null references (42) |
| 3 | `src/org/jdownloader/extensions/antistandby/` | caution | 672 | 25 | JNI | Hash iteration order (2); String offsets and slicing (1) |
| 3 | `src/org/jdownloader/plugins/components/youtube/ide/` | caution | 501 | 24 | JNI | String offsets and slicing (13); Regexes built at runtime (3) |
| 3 | `src/org/jdownloader/extensions/folderwatchV2/` | caution | 892 | 20 | JNI | String offsets and slicing (8); Hash iteration order (1) |
| 3 | `src/org/jdownloader/extensions/schedulerV2/actions/` | caution | 880 | 17 | JNI | String offsets and slicing (3); Class inheritance (25) |
| 3 | `src/jd/captcha/easy/load/` | caution | 820 | 12 | JNI | String offsets and slicing (8); Regex features the `regex` crate lacks (2) |
| 3 | `src/org/jdownloader/scripting/envjs/` | caution | 744 | 12 | JNI | String offsets and slicing (6); Hash iteration order (3) |
| 3 | `src/jd/captcha/easy/` | caution | 2096 | 0 | JNI | String offsets and slicing (1); Hash iteration order (1) |
| 3 | `src/org/jdownloader/extensions/chat/` | caution | 1640 | 0 | JNI | String offsets and slicing (47); Regexes built at runtime (14) |
| 3 | `src/org/jdownloader/extensions/eventscripter/` | caution | 3864 | 0 | JNI | String offsets and slicing (9); Hash iteration order (6) |
| 3 | `src/org/jdownloader/extensions/eventscripter/sandboxobjects/` | caution | 4789 | 0 | JNI | String offsets and slicing (9); Hash iteration order (6) |
| 3 | `src/org/jdownloader/extensions/translator/` | caution | 2131 | 0 | JNI | String offsets and slicing (38); Hash iteration order (2) |
| 3 | `src/org/jdownloader/extensions/translator/gui/` | caution | 1696 | 0 | JNI | String offsets and slicing (7); Regexes built at runtime (4) |
| 4 | `src/jd/captcha/specials/` | caution | 6352 | 0 | JNI | Hash iteration order (3); String offsets and slicing (1) |

## Maven dependencies

| Package | Units | Rust | Fit | Note |
| --- | ---: | --- | --- | --- |
| `org.appwork` | 358 | ? | unknown |  |
| `org.jdownloader` | 143 | ? | unknown |  |
| `jd.http` | 91 | ? | unknown |  |
| `net.miginfocom` | 72 | ? | unknown |  |
| `jd.plugins` | 55 | ? | unknown |  |
| `jd.controlling` | 49 | ? | unknown |  |
| `jd.parser` | 40 | ? | unknown |  |
| `jd.nutils` | 37 | ? | unknown |  |
| `org.bouncycastle` | 12 | ? | unknown |  |
| `org.w3c` | 10 | ? | unknown |  |
| `jd.gui` | 9 | ? | unknown |  |
| `org.seamless` | 8 | ? | unknown |  |
| `org.xml` | 7 | ? | unknown |  |
| `net.sf` | 5 | ? | unknown |  |
| `org.mozilla` | 5 | ? | unknown |  |
| `com.btr` | 3 | ? | unknown |  |
| `net.sourceforge` | 3 | ? | unknown |  |
| `org.tmatesoft` | 3 | ? | unknown |  |
| `com.jhlabs` | 2 | ? | unknown |  |
| `de.javasoft` | 2 | ? | unknown |  |
| `jd.websocket` | 2 | ? | unknown |  |
| `org.fourthline` | 2 | ? | unknown |  |
| `com.apple` | 1 | ? | unknown |  |
| `jd.captcha` | 1 | ? | unknown |  |
| `jd.config` | 1 | ? | unknown |  |
| `jd.crypt` | 1 | ? | unknown |  |
| `jd.utils` | 1 | ? | unknown |  |
| `jsyntaxpane.DefaultSyntaxKit` | 1 | ? | unknown |  |
| `jsyntaxpane.actions` | 1 | ? | unknown |  |
| `jsyntaxpane.syntaxkits` | 1 | ? | unknown |  |
| `net.lingala` | 1 | ? | unknown |  |
| `org.freedesktop` | 1 | ? | unknown |  |
| `org.schwering` | 1 | ? | unknown |  |

## Risk guide

- **String offsets and slicing** (High): JS indexes strings in UTF-16 code units, Rust in UTF-8 bytes. Offsets that cross the boundary must be converted, or non-ASCII text gets wrong ranges silently.
- **Regex features the `regex` crate lacks** (High): Lookaround, backreferences and the `y` flag are not in the `regex` crate. Use `fancy-regex` for those patterns, or rewrite them, and test them on non-ASCII text: `\w`, `\b` and case-insensitive matching differ between engines even where a pattern compiles. JS `/i` without `u` never matches a non-ASCII letter to an ASCII one, Rust `(?i)` does (`ſ` matches `s`, the Kelvin sign `K` matches `k`): write `(?i-u)` or compare with `eq_ignore_ascii_case`.
- **Regexes built at runtime** (High): Patterns come from data or config in JS syntax. Rust regex syntax differs, so user-visible behavior can change. Pin it with tests on real patterns.
- **Dynamic typing** (Medium): Values whose shape is checked at runtime need an explicit Rust enum or `serde_json::Value`.
- **Exceptions** (Low): Thrown errors become `Result`. Errors crossing the bridge must map back to the same JS error shape.
- **Class inheritance** (Medium): Class hierarchies become traits plus composition; `instanceof` checks become enums.
- **Reflection and prototypes** (Medium): Proxy, Reflect, Symbol and prototype tricks need a redesign, not a translation.
- **Callback-shaped APIs** (Medium): Function-typed parameters and methods cross the bridge on every call. Keep boundaries coarse: pass data in, get data out.
- **Integer width and overflow** (Medium): Python ints never overflow; C, Go and Java ints wrap or are undefined on overflow. Pick i64, i128 or a bignum crate deliberately, and use wrapping_* where the source wraps.
- **Division and modulo** (Medium): Python `//` and `%` floor toward negative infinity; Rust `/` and `%` truncate: use `div_euclid`/`rem_euclid` or explicit floor math. C division by zero is undefined.
- **Hash iteration order** (High): Set and map iteration order comes from the source language's hash function. A port cannot reproduce it: sort before output, or make the order part of the contract.
- **Concurrency** (Medium): Threads, goroutines and locks need a design in Rust (channels, Send/Sync), not a line-by-line translation; keep concurrency in the caller where possible.
- **Null references** (Medium): Any reference may be null in the source: decide per parameter whether it is `Option` and what null means, instead of mapping every value to `Option`.

## Whole app

Shape: **server**.

| Entry point | Kind | Found from |
| --- | --- | --- |
| `src/jd/captcha/JACController.java` | cli | `public static void main(` at src/jd/captcha/JACController.java:118 |
| `src/jd/captcha/JACTestrun.java` | cli | `public static void main(` at src/jd/captcha/JACTestrun.java:30 |
| `src/jd/captcha/JACTrain.java` | cli | `public static void main(` at src/jd/captcha/JACTrain.java:29 |
| `src/jd/captcha/ShowLetterDB.java` | cli | `public static void main(` at src/jd/captcha/ShowLetterDB.java:26 |
| `src/jd/captcha/easy/ColorTrainerGUI.java` | cli | `public static void main(` at src/jd/captcha/easy/ColorTrainerGUI.java:508 |
| `src/jd/captcha/easy/CopyExampleImageFromCaptchaFolder.java` | cli | `public static void main(` at src/jd/captcha/easy/CopyExampleImageFromCaptchaFolder.java:26 |
| `src/jd/captcha/easy/EasyCaptchaTool.java` | cli | `public static void main(` at src/jd/captcha/easy/EasyCaptchaTool.java:59 |
| `src/jd/captcha/easy/load/LoadAgain.java` | cli | `public static void main(` at src/jd/captcha/easy/load/LoadAgain.java:26 |
| `src/jd/captcha/specials/ColoredObject.java` | cli | `public static void main(` at src/jd/captcha/specials/ColoredObject.java:124 |
| `src/jd/captcha/specials/GifBlackCleaner.java` | cli | `public static void main(` at src/jd/captcha/specials/GifBlackCleaner.java:40 |
| `src/jd/captcha/specials/GmdMscCm.java` | cli | `public static void main(` at src/jd/captcha/specials/GmdMscCm.java:53 |
| `src/jd/captcha/specials/Linksave.java` | cli | `public static void main(` at src/jd/captcha/specials/Linksave.java:35 |
| `src/jd/captcha/specials/Lnkcrptws.java` | cli | `public static void main(` at src/jd/captcha/specials/Lnkcrptws.java:39 |
| `src/jd/captcha/utils/RecaptchaTypeTester.java` | cli | `public static void main(` at src/jd/captcha/utils/RecaptchaTypeTester.java:52 |
| `src/jd/controlling/X11ClipboardSupport.java` | cli | `public static void main(` at src/jd/controlling/X11ClipboardSupport.java:26 |
| `src/jd/controlling/reconnect/ReconnectPluginController.java` | cli | `public static void main(` at src/jd/controlling/reconnect/ReconnectPluginController.java:60 |
| `src/jd/controlling/reconnect/pluginsinc/liveheader/CFG_LIVEHEADER.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/liveheader/CFG_LIVEHEADER.java:10 |
| `src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderDetectionWizard.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderDetectionWizard.java:99 |
| `src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderScriptConfirmDialog.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderScriptConfirmDialog.java:77 |
| `src/jd/controlling/reconnect/pluginsinc/liveheader/SearchScriptDialog.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/liveheader/SearchScriptDialog.java:82 |
| `src/jd/controlling/reconnect/pluginsinc/speedporthybrid/SpeedPortHybrid.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/speedporthybrid/SpeedPortHybrid.java:69 |
| `src/jd/controlling/reconnect/pluginsinc/upnp/cling/UPNPDeviceScanner.java` | cli | `public static void main(` at src/jd/controlling/reconnect/pluginsinc/upnp/cling/UPNPDeviceScanner.java:239 |
| `src/jd/gui/swing/dialog/AboutDialog.java` | cli | `public static void main(` at src/jd/gui/swing/dialog/AboutDialog.java:150 |
| `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/ExceptionsRuleDialog.java` | cli | `public static void main(` at src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/ExceptionsRuleDialog.java:70 |
| `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/FilterRuleDialog.java` | cli | `public static void main(` at src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/FilterRuleDialog.java:71 |
| `src/jd/gui/swing/jdgui/views/settings/panels/reconnect/ReconnectDialog.java` | cli | `public static void main(` at src/jd/gui/swing/jdgui/views/settings/panels/reconnect/ReconnectDialog.java:67 |
| `src/jd/nutils/zip/ZipFill.java` | cli | `public static void main(` at src/jd/nutils/zip/ZipFill.java:26 |
| `src/jd/plugins/components/UserAgents.java` | cli | `public static void main(` at src/jd/plugins/components/UserAgents.java:567 |
| `src/jd/plugins/decrypter/ImcontentMe.java` | cli | `public static void main(` at src/jd/plugins/decrypter/ImcontentMe.java:63 |
| `src/jd/plugins/download/raf/FileBytesMap.java` | cli | `public static void main(` at src/jd/plugins/download/raf/FileBytesMap.java:227 |
| `src/jd/plugins/hoster/JoinPeerTubeOrg.java` | cli | `public static void main(` at src/jd/plugins/hoster/JoinPeerTubeOrg.java:2160 |
| `src/jd/update/Restarter.java` | cli | `public static void main(` at src/jd/update/Restarter.java:77 |
| `src/org/jdownloader/api/DeprecatedAPIHttpServerController.java` | server | `createServer(` at src/org/jdownloader/api/DeprecatedAPIHttpServerController.java:14 |
| `src/org/jdownloader/api/RemoteAPIController.java` | server | `.listen(` at src/org/jdownloader/api/RemoteAPIController.java:358 |
| `src/org/jdownloader/api/downloads/v2/PackageQueryStorable.java` | cli | `public static void main(` at src/org/jdownloader/api/downloads/v2/PackageQueryStorable.java:8 |
| `src/org/jdownloader/api/extraction/ArchiveStatusStorable.java` | cli | `public static void main(` at src/org/jdownloader/api/extraction/ArchiveStatusStorable.java:11 |
| `src/org/jdownloader/api/linkcollector/v2/CrawledLinkAPIStorableV2.java` | cli | `public static void main(` at src/org/jdownloader/api/linkcollector/v2/CrawledLinkAPIStorableV2.java:13 |
| `src/org/jdownloader/api/linkcollector/v2/CrawledPackageAPIStorableV2.java` | cli | `public static void main(` at src/org/jdownloader/api/linkcollector/v2/CrawledPackageAPIStorableV2.java:10 |
| `src/org/jdownloader/api/linkcollector/v2/CrawledPackageQueryStorable.java` | cli | `public static void main(` at src/org/jdownloader/api/linkcollector/v2/CrawledPackageQueryStorable.java:8 |
| `src/org/jdownloader/api/test/TestClient.java` | cli | `public static void main(` at src/org/jdownloader/api/test/TestClient.java:161 |
| `src/org/jdownloader/captcha/utils/ImagePHash.java` | cli | `public static void main(` at src/org/jdownloader/captcha/utils/ImagePHash.java:30 |
| `src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/KeyCaptchaAutoSolver.java` | cli | `public static void main(` at src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/KeyCaptchaAutoSolver.java:132 |
| `src/org/jdownloader/captcha/v2/solver/browser/CFG_BROWSER_CAPTCHA_SOLVER.java` | cli | `public static void main(` at src/org/jdownloader/captcha/v2/solver/browser/CFG_BROWSER_CAPTCHA_SOLVER.java:11 |
| `src/org/jdownloader/controlling/PasswordUtils.java` | cli | `public static void main(` at src/org/jdownloader/controlling/PasswordUtils.java:16 |
| `src/org/jdownloader/crosssystem/macos/AWTMacOSApplicationAdapter.java` | cli | `public static void main(` at src/org/jdownloader/crosssystem/macos/AWTMacOSApplicationAdapter.java:36 |
| `src/org/jdownloader/extensions/antistandby/JDAntiStandbyLinux.java` | cli | `public static void main(` at src/org/jdownloader/extensions/antistandby/JDAntiStandbyLinux.java:19 |
| `src/org/jdownloader/extensions/chat/CFG_CHAT.java` | cli | `public static void main(` at src/org/jdownloader/extensions/chat/CFG_CHAT.java:11 |
| `src/org/jdownloader/extensions/eventscripter/CFG_EVENT_CALLER.java` | cli | `public static void main(` at src/org/jdownloader/extensions/eventscripter/CFG_EVENT_CALLER.java:10 |
| `src/org/jdownloader/extensions/extraction/CFG_EXTRACTION.java` | cli | `public static void main(` at src/org/jdownloader/extensions/extraction/CFG_EXTRACTION.java:14 |
| `src/org/jdownloader/extensions/folderwatchV2/CFG_FOLDER_WATCH.java` | cli | `public static void main(` at src/org/jdownloader/extensions/folderwatchV2/CFG_FOLDER_WATCH.java:11 |
| `src/org/jdownloader/extensions/folderwatchV2/CrawlJobStorable.java` | cli | `public static void main(` at src/org/jdownloader/extensions/folderwatchV2/CrawlJobStorable.java:22 |
| `src/org/jdownloader/extensions/infobar/CFG_INFOBAR.java` | cli | `public static void main(` at src/org/jdownloader/extensions/infobar/CFG_INFOBAR.java:10 |
| `src/org/jdownloader/extensions/schedulerV2/CFG_SCHEDULER.java` | cli | `public static void main(` at src/org/jdownloader/extensions/schedulerV2/CFG_SCHEDULER.java:10 |
| `src/org/jdownloader/extensions/shutdown/CFG_SHUTDOWN.java` | cli | `public static void main(` at src/org/jdownloader/extensions/shutdown/CFG_SHUTDOWN.java:11 |
| `src/org/jdownloader/extensions/translator/CFG_TRANSLATOR.java` | cli | `public static void main(` at src/org/jdownloader/extensions/translator/CFG_TRANSLATOR.java:11 |
| `src/org/jdownloader/extensions/translator/TLocale.java` | cli | `public static void main(` at src/org/jdownloader/extensions/translator/TLocale.java:21 |
| `src/org/jdownloader/gui/IconKey.java` | cli | `public static void main(` at src/org/jdownloader/gui/IconKey.java:11 |
| `src/org/jdownloader/gui/jdtrayicon/CFG_TRAY_CONFIG.java` | cli | `public static void main(` at src/org/jdownloader/gui/jdtrayicon/CFG_TRAY_CONFIG.java:10 |
| `src/org/jdownloader/gui/notify/gui/CFG_BUBBLE.java` | cli | `public static void main(` at src/org/jdownloader/gui/notify/gui/CFG_BUBBLE.java:12 |
| `src/org/jdownloader/gui/shortcuts/CFG_SHORTCUT.java` | cli | `public static void main(` at src/org/jdownloader/gui/shortcuts/CFG_SHORTCUT.java:8 |
| `src/org/jdownloader/gui/views/components/HeaderScrollPane.java` | cli | `public static void main(` at src/org/jdownloader/gui/views/components/HeaderScrollPane.java:24 |
| `src/org/jdownloader/gui/views/linkgrabber/bottombar/MenuManagerLinkgrabberTabBottombar.java` | cli | `public static void main(` at src/org/jdownloader/gui/views/linkgrabber/bottombar/MenuManagerLinkgrabberTabBottombar.java:59 |
| `src/org/jdownloader/launcher/JDLauncher.java` | cli | `public static void main(` at src/org/jdownloader/launcher/JDLauncher.java:8 |
| `src/org/jdownloader/launcher/StandaloneLauncher.java` | cli | `public static void main(` at src/org/jdownloader/launcher/StandaloneLauncher.java:92 |
| `src/org/jdownloader/plugins/components/youtube/ItagHelper.java` | cli | `public static void main(` at src/org/jdownloader/plugins/components/youtube/ItagHelper.java:114 |
| `src/org/jdownloader/plugins/components/youtube/ide/ItagHelper.java` | cli | `public static void main(` at src/org/jdownloader/plugins/components/youtube/ide/ItagHelper.java:115 |
| `src/org/jdownloader/plugins/components/youtube/variants/YoutubeCustomVariantStorable.java` | cli | `public static void main(` at src/org/jdownloader/plugins/components/youtube/variants/YoutubeCustomVariantStorable.java:8 |
| `src/org/jdownloader/scripting/JavaScriptEngineFactory.java` | cli | `public static void main(` at src/org/jdownloader/scripting/JavaScriptEngineFactory.java:920 |
| `src/org/jdownloader/settings/staticreferences/CFG_9KWCAPTCHA.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_9KWCAPTCHA.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_ANTICAPTCHA_COM.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_ANTICAPTCHA_COM.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_API.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_API.java:10 |
| `src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA_SOLUTIONS.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA_SOLUTIONS.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_CHEAP_CAPTCHA.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_CHEAP_CAPTCHA.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_DBC.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_DBC.java:11 |
| `src/org/jdownloader/settings/staticreferences/CFG_END_CAPTCHA.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_END_CAPTCHA.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_GENERAL.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_GENERAL.java:16 |
| `src/org/jdownloader/settings/staticreferences/CFG_GUI.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_GUI.java:18 |
| `src/org/jdownloader/settings/staticreferences/CFG_IMAGE_TYPERZ.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_IMAGE_TYPERZ.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_LINKCOLLECTOR.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_LINKCOLLECTOR.java:10 |
| `src/org/jdownloader/settings/staticreferences/CFG_LINKFILTER.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_LINKFILTER.java:10 |
| `src/org/jdownloader/settings/staticreferences/CFG_LINKGRABBER.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_LINKGRABBER.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_PACKAGIZER.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_PACKAGIZER.java:10 |
| `src/org/jdownloader/settings/staticreferences/CFG_RECONNECT.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_RECONNECT.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_SILENTMODE.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_SILENTMODE.java:11 |
| `src/org/jdownloader/settings/staticreferences/CFG_SOUND.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_SOUND.java:10 |
| `src/org/jdownloader/settings/staticreferences/CFG_TWO_CAPTCHA.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_TWO_CAPTCHA.java:12 |
| `src/org/jdownloader/settings/staticreferences/CFG_YOUTUBE.java` | cli | `public static void main(` at src/org/jdownloader/settings/staticreferences/CFG_YOUTUBE.java:14 |
| `src/org/jdownloader/startup/Main.java` | cli | `public static void main(` at src/org/jdownloader/startup/Main.java:173 |
| `src/org/jdownloader/tests/IDETestRunner.java` | cli | `public static void main(` at src/org/jdownloader/tests/IDETestRunner.java:4 |
| `src/org/jdownloader/tests/IDETestRunnerStorableValidator.java` | cli | `public static void main(` at src/org/jdownloader/tests/IDETestRunnerStorableValidator.java:7 |
| `src/org/jdownloader/updatev2/_UPDATE.java` | cli | `public static void main(` at src/org/jdownloader/updatev2/_UPDATE.java:13 |
| `src/org/jdownloader/updatev2/gui/LAFOptions.java` | cli | `public static void main(` at src/org/jdownloader/updatev2/gui/LAFOptions.java:124 |
| `tools/captchaMethodChecker.java` | cli | `public static void main(` at tools/captchaMethodChecker.java:156 |

### Every dependency

| Dependency | Declared | Used by | Rust | Fit | Note |
| --- | --- | --- | --- | --- | --- |
| `org.appwork` | no | 358 | ? | unknown |  |
| `org.jdownloader` | no | 143 | ? | unknown |  |
| `jd.http` | no | 91 | ? | unknown |  |
| `net.miginfocom` | no | 72 | ? | unknown |  |
| `jd.plugins` | no | 55 | ? | unknown |  |
| `jd.controlling` | no | 49 | ? | unknown |  |
| `jd.parser` | no | 40 | ? | unknown |  |
| `jd.nutils` | no | 37 | ? | unknown |  |
| `org.bouncycastle` | no | 12 | ? | unknown |  |
| `org.w3c` | no | 10 | ? | unknown |  |
| `jd.gui` | no | 9 | ? | unknown |  |
| `org.seamless` | no | 8 | ? | unknown |  |
| `org.xml` | no | 7 | ? | unknown |  |
| `net.sf` | no | 5 | ? | unknown |  |
| `org.mozilla` | no | 5 | ? | unknown |  |
| `com.btr` | no | 3 | ? | unknown |  |
| `net.sourceforge` | no | 3 | ? | unknown |  |
| `org.tmatesoft` | no | 3 | ? | unknown |  |
| `com.jhlabs` | no | 2 | ? | unknown |  |
| `de.javasoft` | no | 2 | ? | unknown |  |
| `jd.websocket` | no | 2 | ? | unknown |  |
| `org.fourthline` | no | 2 | ? | unknown |  |
| `com.apple` | no | 1 | ? | unknown |  |
| `jd.captcha` | no | 1 | ? | unknown |  |
| `jd.config` | no | 1 | ? | unknown |  |
| `jd.crypt` | no | 1 | ? | unknown |  |
| `jd.utils` | no | 1 | ? | unknown |  |
| `jsyntaxpane.DefaultSyntaxKit` | no | 1 | ? | unknown |  |
| `jsyntaxpane.actions` | no | 1 | ? | unknown |  |
| `jsyntaxpane.syntaxkits` | no | 1 | ? | unknown |  |
| `net.lingala` | no | 1 | ? | unknown |  |
| `org.freedesktop` | no | 1 | ? | unknown |  |
| `org.schwering` | no | 1 | ? | unknown |  |

### Pieces, in port order

- wave 0: `ressourcen/code-ressourcen/image4j/` (183 lines)
- wave 0: `src/javax/enterprise/inject/` (13 lines)
- wave 0: `src/jd/captcha/translate/` (126 lines)
- wave 0: `src/jd/controlling/reconnect/pluginsinc/batch/translate/` (20 lines)
- wave 0: `src/jd/controlling/reconnect/pluginsinc/extern/translate/` (20 lines)
- wave 0: `src/jd/controlling/reconnect/pluginsinc/liveheader/remotecall/` (272 lines)
- wave 0: `src/jd/controlling/reconnect/pluginsinc/liveheader/translate/` (274 lines)
- wave 0: `src/jd/controlling/reconnect/pluginsinc/upnp/translate/` (50 lines)
- wave 0: `src/jd/gui/swing/components/multiprogress/` (147 lines)
- wave 0: `src/jd/gui/swing/jdgui/borders/` (69 lines)
- wave 0: `src/jd/nutils/nativeintegration/` (8 lines)
- wave 0: `src/jd/plugins/infogenerator/` (4 lines)
- wave 0: `src/org/jdownloader/actions/event/` (31 lines)
- wave 0: `src/org/jdownloader/api/cnl2/translate/` (17 lines)
- wave 0: `src/org/jdownloader/api/test/` (427 lines)
- wave 0: `src/org/jdownloader/api/toolbar/specialurls/` (7 lines)
- wave 0: `src/org/jdownloader/api/update/` (9 lines)
- wave 0: `src/org/jdownloader/captcha/utils/` (114 lines)
- wave 0: `src/org/jdownloader/captcha/v2/solver/experimental/` (97 lines)
- wave 0: `src/org/jdownloader/container/sft/` (1524 lines)
- wave 0: `src/org/jdownloader/controlling/browser/` (185 lines)
- wave 0: `src/org/jdownloader/controlling/domainrules/event/` (26 lines)
- wave 0: `src/org/jdownloader/credits/` (105 lines)
- wave 0: `src/org/jdownloader/crosssystem/windows/apache/sanselan/` (135 lines)
- wave 0: `src/org/jdownloader/encoding/` (234 lines)
- wave 0: `src/org/jdownloader/extensions/antistandby/translate/` (30 lines)
- wave 0: `src/org/jdownloader/extensions/chat/translate/` (45 lines)
- wave 0: `src/org/jdownloader/extensions/extraction/content/` (130 lines)
- wave 0: `src/org/jdownloader/extensions/extraction/translate/` (272 lines)
- wave 0: `src/org/jdownloader/extensions/folderwatchV2/translate/` (27 lines)
- wave 0: `src/org/jdownloader/extensions/growl/translate/` (20 lines)
- wave 0: `src/org/jdownloader/extensions/infobar/translate/` (38 lines)
- wave 0: `src/org/jdownloader/extensions/schedulerV2/translate/` (144 lines)
- wave 0: `src/org/jdownloader/extensions/shutdown/translate/` (74 lines)
- wave 0: `src/org/jdownloader/gui/jdtrayicon/translate/` (92 lines)
- wave 0: `src/org/jdownloader/gui/shortcuts/` (90 lines)
- wave 0: `src/org/jdownloader/gui/statusbar/` (7 lines)
- wave 0: `src/org/jdownloader/icon/` (95 lines)
- wave 0: `src/org/jdownloader/jdserv/stats/` (21 lines)
- wave 0: `src/org/jdownloader/nativ/` (152 lines)
- wave 0: `src/org/jdownloader/par2/` (311 lines)
- wave 0: `src/org/jdownloader/plugins/components/cryptojs/` (3 lines)
- wave 0: `src/org/jdownloader/plugins/components/dcm/` (3 lines)
- wave 0: `src/org/jdownloader/plugins/components/instagram/` (24 lines)
- wave 0: `src/org/jdownloader/plugins/components/kvs/` (3 lines)
- wave 0: `src/org/jdownloader/plugins/components/realDebridCom/api/` (57 lines)
- wave 0: `src/org/jdownloader/plugins/components/realDebridCom/api/json/` (414 lines)
- wave 0: `src/org/jdownloader/swf/` (73 lines)
- wave 0: `src/org/jdownloader/tests/` (15 lines)
- wave 0: `src/org/jdownloader/utils/` (227 lines)
- wave 0: `src/org/jdownloader/webcache/` (264 lines)
- wave 1: `src/org/jdownloader/translate/` (978 lines)
- wave 2: `src/jd/`, `src/jd/captcha/`, `src/jd/captcha/configuration/`, `src/jd/captcha/gui/`, `src/jd/captcha/pixelgrid/`, `src/jd/captcha/pixelobject/`, `src/jd/captcha/utils/`, `src/jd/config/`, `src/jd/controlling/`, `src/jd/controlling/accountchecker/`, `src/jd/controlling/captcha/`, `src/jd/controlling/downloadcontroller/`, `src/jd/controlling/downloadcontroller/event/`, `src/jd/controlling/faviconcontroller/`, `src/jd/controlling/linkchecker/`, `src/jd/controlling/linkcollector/`, `src/jd/controlling/linkcollector/autostart/`, `src/jd/controlling/linkcollector/event/`, `src/jd/controlling/linkcrawler/`, `src/jd/controlling/linkcrawler/modifier/`, `src/jd/controlling/packagecontroller/`, `src/jd/controlling/proxy/`, `src/jd/controlling/reconnect/`, `src/jd/controlling/reconnect/ipcheck/`, `src/jd/controlling/reconnect/ipcheck/event/`, `src/jd/controlling/reconnect/pluginsinc/batch/`, `src/jd/controlling/reconnect/pluginsinc/easybox804/`, `src/jd/controlling/reconnect/pluginsinc/extern/`, `src/jd/controlling/reconnect/pluginsinc/liveheader/`, `src/jd/controlling/reconnect/pluginsinc/liveheader/recoll/`, `src/jd/controlling/reconnect/pluginsinc/liveheader/recorder/`, `src/jd/controlling/reconnect/pluginsinc/liveheader/validate/`, `src/jd/controlling/reconnect/pluginsinc/speedporthybrid/`, `src/jd/controlling/reconnect/pluginsinc/upnp/`, `src/jd/controlling/reconnect/pluginsinc/upnp/cling/`, `src/jd/crypt/`, `src/jd/gui/`, `src/jd/gui/swing/`, `src/jd/gui/swing/components/`, `src/jd/gui/swing/components/linkbutton/`, `src/jd/gui/swing/dialog/`, `src/jd/gui/swing/jdgui/`, `src/jd/gui/swing/jdgui/components/`, `src/jd/gui/swing/jdgui/components/premiumbar/`, `src/jd/gui/swing/jdgui/components/speedmeter/`, `src/jd/gui/swing/jdgui/components/toolbar/`, `src/jd/gui/swing/jdgui/components/toolbar/actions/`, `src/jd/gui/swing/jdgui/interfaces/`, `src/jd/gui/swing/jdgui/maintab/`, `src/jd/gui/swing/jdgui/menu/`, `src/jd/gui/swing/jdgui/menu/actions/`, `src/jd/gui/swing/jdgui/menu/actions/sendlogs/`, `src/jd/gui/swing/jdgui/views/`, `src/jd/gui/swing/jdgui/views/myjd/`, `src/jd/gui/swing/jdgui/views/myjd/panels/`, `src/jd/gui/swing/jdgui/views/settings/`, `src/jd/gui/swing/jdgui/views/settings/components/`, `src/jd/gui/swing/jdgui/views/settings/panels/`, `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/`, `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/`, `src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/dialog/`, `src/jd/gui/swing/jdgui/views/settings/panels/advanced/`, `src/jd/gui/swing/jdgui/views/settings/panels/anticaptcha/`, `src/jd/gui/swing/jdgui/views/settings/panels/basicauthentication/`, `src/jd/gui/swing/jdgui/views/settings/panels/extensionmanager/`, `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/`, `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/`, `src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/test/`, `src/jd/gui/swing/jdgui/views/settings/panels/packagizer/`, `src/jd/gui/swing/jdgui/views/settings/panels/packagizer/test/`, `src/jd/gui/swing/jdgui/views/settings/panels/pluginsettings/`, `src/jd/gui/swing/jdgui/views/settings/panels/proxy/`, `src/jd/gui/swing/jdgui/views/settings/panels/reconnect/`, `src/jd/gui/swing/jdgui/views/settings/panels/urlordertable/`, `src/jd/gui/swing/jdgui/views/settings/sidebar/`, `src/jd/gui/swing/laf/`, `src/jd/gui/userio/`, `src/jd/nutils/`, `src/jd/nutils/io/`, `src/jd/nutils/zip/`, `src/jd/plugins/`, `src/jd/plugins/components/`, `src/jd/plugins/components/gopro/`, `src/jd/plugins/decrypter/`, `src/jd/plugins/download/`, `src/jd/plugins/download/raf/`, `src/jd/plugins/hoster/`, `src/jd/utils/`, `src/jd/utils/locale/`, `src/org/jdownloader/`, `src/org/jdownloader/actions/`, `src/org/jdownloader/api/`, `src/org/jdownloader/api/accounts/`, `src/org/jdownloader/api/accounts/v2/`, `src/org/jdownloader/api/captcha/`, `src/org/jdownloader/api/cnl2/`, `src/org/jdownloader/api/config/`, `src/org/jdownloader/api/content/`, `src/org/jdownloader/api/content/v2/`, `src/org/jdownloader/api/device/`, `src/org/jdownloader/api/dialog/`, `src/org/jdownloader/api/downloads/`, `src/org/jdownloader/api/downloads/v2/`, `src/org/jdownloader/api/extensions/`, `src/org/jdownloader/api/extraction/`, `src/org/jdownloader/api/jd/`, `src/org/jdownloader/api/jdanywhere/`, `src/org/jdownloader/api/jdanywhere/api/`, `src/org/jdownloader/api/jdanywhere/api/interfaces/`, `src/org/jdownloader/api/jdanywhere/api/storable/`, `src/org/jdownloader/api/linkcollector/`, `src/org/jdownloader/api/linkcollector/v2/`, `src/org/jdownloader/api/linkcrawler/`, `src/org/jdownloader/api/logs/`, `src/org/jdownloader/api/myjdownloader/`, `src/org/jdownloader/api/myjdownloader/api/`, `src/org/jdownloader/api/myjdownloader/event/`, `src/org/jdownloader/api/myjdownloader/remotemenu/`, `src/org/jdownloader/api/plugins/`, `src/org/jdownloader/api/polling/`, `src/org/jdownloader/api/reconnect/`, `src/org/jdownloader/api/system/`, `src/org/jdownloader/api/toolbar/`, `src/org/jdownloader/api/ui/`, `src/org/jdownloader/api/useragent/`, `src/org/jdownloader/api/utils/`, `src/org/jdownloader/auth/`, `src/org/jdownloader/captcha/blacklist/`, `src/org/jdownloader/captcha/event/`, `src/org/jdownloader/captcha/v2/`, `src/org/jdownloader/captcha/v2/challenge/altcha/`, `src/org/jdownloader/captcha/v2/challenge/clickcaptcha/`, `src/org/jdownloader/captcha/v2/challenge/cloudflareturnstile/`, `src/org/jdownloader/captcha/v2/challenge/cutcaptcha/`, `src/org/jdownloader/captcha/v2/challenge/hcaptcha/`, `src/org/jdownloader/captcha/v2/challenge/keycaptcha/`, `src/org/jdownloader/captcha/v2/challenge/keycaptcha/dialog/`, `src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/`, `src/org/jdownloader/captcha/v2/challenge/multiclickcaptcha/`, `src/org/jdownloader/captcha/v2/challenge/oauth/`, `src/org/jdownloader/captcha/v2/challenge/powcaptcha/`, `src/org/jdownloader/captcha/v2/challenge/recaptcha/v1/`, `src/org/jdownloader/captcha/v2/challenge/recaptcha/v2/`, `src/org/jdownloader/captcha/v2/challenge/stringcaptcha/`, `src/org/jdownloader/captcha/v2/solver/`, `src/org/jdownloader/captcha/v2/solver/antiCaptchaCom/`, `src/org/jdownloader/captcha/v2/solver/browser/`, `src/org/jdownloader/captcha/v2/solver/captchasolutions/`, `src/org/jdownloader/captcha/v2/solver/cheapcaptcha/`, `src/org/jdownloader/captcha/v2/solver/dbc/`, `src/org/jdownloader/captcha/v2/solver/endcaptcha/`, `src/org/jdownloader/captcha/v2/solver/gui/`, `src/org/jdownloader/captcha/v2/solver/imagetyperz/`, `src/org/jdownloader/captcha/v2/solver/jac/`, `src/org/jdownloader/captcha/v2/solver/service/`, `src/org/jdownloader/captcha/v2/solver/solver9kw/`, `src/org/jdownloader/captcha/v2/solver/twocaptcha/`, `src/org/jdownloader/captcha/v2/solverjob/`, `src/org/jdownloader/captcha/v2/tester/`, `src/org/jdownloader/container/`, `src/org/jdownloader/controlling/`, `src/org/jdownloader/controlling/contextmenu/`, `src/org/jdownloader/controlling/contextmenu/gui/`, `src/org/jdownloader/controlling/domainrules/`, `src/org/jdownloader/controlling/download/`, `src/org/jdownloader/controlling/ffmpeg/`, `src/org/jdownloader/controlling/ffmpeg/json/`, `src/org/jdownloader/controlling/filter/`, `src/org/jdownloader/controlling/hosterrule/`, `src/org/jdownloader/controlling/linkcrawler/`, `src/org/jdownloader/controlling/lists/`, `src/org/jdownloader/controlling/packagizer/`, `src/org/jdownloader/crosssystem/idlegetter/`, `src/org/jdownloader/crosssystem/macos/`, `src/org/jdownloader/dlc/`, `src/org/jdownloader/donate/`, `src/org/jdownloader/downloader/hds/`, `src/org/jdownloader/downloader/hls/`, `src/org/jdownloader/downloader/segment/`, `src/org/jdownloader/downloader/text/`, `src/org/jdownloader/extensions/`, `src/org/jdownloader/extensions/extraction/`, `src/org/jdownloader/extensions/extraction/actions/`, `src/org/jdownloader/extensions/extraction/bindings/crawledlink/`, `src/org/jdownloader/extensions/extraction/bindings/downloadlink/`, `src/org/jdownloader/extensions/extraction/bindings/file/`, `src/org/jdownloader/extensions/extraction/contextmenu/`, `src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/`, `src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/action/`, `src/org/jdownloader/extensions/extraction/gui/`, `src/org/jdownloader/extensions/extraction/gui/bubble/`, `src/org/jdownloader/extensions/extraction/gui/config/`, `src/org/jdownloader/extensions/extraction/gui/iffileexistsdialog/`, `src/org/jdownloader/extensions/extraction/multi/`, `src/org/jdownloader/extensions/extraction/split/`, `src/org/jdownloader/gui/`, `src/org/jdownloader/gui/components/`, `src/org/jdownloader/gui/dialog/`, `src/org/jdownloader/gui/event/`, `src/org/jdownloader/gui/helpdialogs/`, `src/org/jdownloader/gui/jdtrayicon/`, `src/org/jdownloader/gui/jdtrayicon/actions/`, `src/org/jdownloader/gui/mainmenu/`, `src/org/jdownloader/gui/mainmenu/action/`, `src/org/jdownloader/gui/mainmenu/container/`, `src/org/jdownloader/gui/notify/`, `src/org/jdownloader/gui/notify/captcha/`, `src/org/jdownloader/gui/notify/downloads/`, `src/org/jdownloader/gui/notify/gui/`, `src/org/jdownloader/gui/notify/linkcrawler/`, `src/org/jdownloader/gui/notify/reconnect/`, `src/org/jdownloader/gui/packagehistorycontroller/`, `src/org/jdownloader/gui/settings/`, `src/org/jdownloader/gui/sponsor/`, `src/org/jdownloader/gui/toolbar/`, `src/org/jdownloader/gui/toolbar/action/`, `src/org/jdownloader/gui/translate/`, `src/org/jdownloader/gui/views/`, `src/org/jdownloader/gui/views/components/`, `src/org/jdownloader/gui/views/components/packagetable/`, `src/org/jdownloader/gui/views/components/packagetable/actions/`, `src/org/jdownloader/gui/views/components/packagetable/columns/`, `src/org/jdownloader/gui/views/components/packagetable/context/`, `src/org/jdownloader/gui/views/components/packagetable/context/rename/`, `src/org/jdownloader/gui/views/components/packagetable/dragdrop/`, `src/org/jdownloader/gui/views/downloads/`, `src/org/jdownloader/gui/views/downloads/action/`, `src/org/jdownloader/gui/views/downloads/action/replacer/`, `src/org/jdownloader/gui/views/downloads/bottombar/`, `src/org/jdownloader/gui/views/downloads/columns/`, `src/org/jdownloader/gui/views/downloads/columns/candidatetooltip/`, `src/org/jdownloader/gui/views/downloads/context/submenu/`, `src/org/jdownloader/gui/views/downloads/contextmenumanager/`, `src/org/jdownloader/gui/views/downloads/overviewpanel/`, `src/org/jdownloader/gui/views/downloads/properties/`, `src/org/jdownloader/gui/views/downloads/table/`, `src/org/jdownloader/gui/views/downloads/table/linkproperties/`, `src/org/jdownloader/gui/views/linkgrabber/`, `src/org/jdownloader/gui/views/linkgrabber/actions/`, `src/org/jdownloader/gui/views/linkgrabber/addlinksdialog/`, `src/org/jdownloader/gui/views/linkgrabber/bottombar/`, `src/org/jdownloader/gui/views/linkgrabber/columns/`, `src/org/jdownloader/gui/views/linkgrabber/contextmenu/`, `src/org/jdownloader/gui/views/linkgrabber/overview/`, `src/org/jdownloader/gui/views/linkgrabber/properties/`, `src/org/jdownloader/gui/views/linkgrabber/quickfilter/`, `src/org/jdownloader/images/`, `src/org/jdownloader/jdserv/`, `src/org/jdownloader/jna/windows/`, `src/org/jdownloader/logging/`, `src/org/jdownloader/net/`, `src/org/jdownloader/osevents/`, `src/org/jdownloader/osevents/multios/`, `src/org/jdownloader/plugins/`, `src/org/jdownloader/plugins/accounts/`, `src/org/jdownloader/plugins/components/`, `src/org/jdownloader/plugins/components/archiveorg/`, `src/org/jdownloader/plugins/components/captchasolver/`, `src/org/jdownloader/plugins/components/config/`, `src/org/jdownloader/plugins/components/containers/`, `src/org/jdownloader/plugins/components/firefile/`, `src/org/jdownloader/plugins/components/google/`, `src/org/jdownloader/plugins/components/hds/`, `src/org/jdownloader/plugins/components/hls/`, `src/org/jdownloader/plugins/components/realDebridCom/`, `src/org/jdownloader/plugins/components/usenet/`, `src/org/jdownloader/plugins/components/youtube/`, `src/org/jdownloader/plugins/components/youtube/choosevariantdialog/`, `src/org/jdownloader/plugins/components/youtube/configpanel/`, `src/org/jdownloader/plugins/components/youtube/converter/`, `src/org/jdownloader/plugins/components/youtube/itag/`, `src/org/jdownloader/plugins/components/youtube/keepForCompatibility/`, `src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/`, `src/org/jdownloader/plugins/components/youtube/variants/`, `src/org/jdownloader/plugins/components/youtube/variants/generics/`, `src/org/jdownloader/plugins/config/`, `src/org/jdownloader/plugins/controller/`, `src/org/jdownloader/plugins/controller/container/`, `src/org/jdownloader/plugins/controller/crawler/`, `src/org/jdownloader/plugins/controller/host/`, `src/org/jdownloader/plugins/tasks/`, `src/org/jdownloader/premium/`, `src/org/jdownloader/scripting/`, `src/org/jdownloader/settings/`, `src/org/jdownloader/settings/advanced/`, `src/org/jdownloader/settings/staticreferences/`, `src/org/jdownloader/startup/`, `src/org/jdownloader/startup/commands/`, `src/org/jdownloader/updatev2/`, `src/org/jdownloader/updatev2/gui/`, `src/org/jdownloader/updatev2/restart/`, tangled: one piece (795870 lines)
- wave 2: `src/jd/controlling/container/` (59 lines)
- wave 2: `src/org/jdownloader/dialogs/` (188 lines)
- wave 3: `src/jd/captcha/easy/`, `src/jd/captcha/easy/load/`, tangled: one piece (2916 lines)
- wave 3: `src/jd/nutils/svn/` (576 lines)
- wave 3: `src/jd/update/` (437 lines)
- wave 3: `src/org/jdownloader/captcha/api/` (119 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/adscaptcha/` (334 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/adverigo/` (107 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/antibotsystem/` (139 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/areyouahuman/` (198 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/confidentcaptcha/` (230 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/geetest/` (83 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/solvemedia/` (231 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/sweetcaptcha/` (215 lines)
- wave 3: `src/org/jdownloader/captcha/v2/challenge/xsolver/` (475 lines)
- wave 3: `src/org/jdownloader/captcha/v2/test/` (332 lines)
- wave 3: `src/org/jdownloader/crosssystem/windows/` (427 lines)
- wave 3: `src/org/jdownloader/extensions/antistandby/` (672 lines)
- wave 3: `src/org/jdownloader/extensions/chat/`, `src/org/jdownloader/extensions/chat/settings/`, tangled: one piece (1701 lines)
- wave 3: `src/org/jdownloader/extensions/eventscripter/`, `src/org/jdownloader/extensions/eventscripter/sandboxobjects/`, tangled: one piece (8653 lines)
- wave 3: `src/org/jdownloader/extensions/folderwatchV2/` (892 lines)
- wave 3: `src/org/jdownloader/extensions/growl/` (115 lines)
- wave 3: `src/org/jdownloader/extensions/infobar/` (588 lines)
- wave 3: `src/org/jdownloader/extensions/schedulerV2/`, `src/org/jdownloader/extensions/schedulerV2/actions/`, `src/org/jdownloader/extensions/schedulerV2/gui/`, `src/org/jdownloader/extensions/schedulerV2/gui/actions/`, `src/org/jdownloader/extensions/schedulerV2/helpers/`, `src/org/jdownloader/extensions/schedulerV2/model/`, tangled: one piece (2366 lines)
- wave 3: `src/org/jdownloader/extensions/shutdown/`, `src/org/jdownloader/extensions/shutdown/actions/`, tangled: one piece (1075 lines)
- wave 3: `src/org/jdownloader/extensions/translator/`, `src/org/jdownloader/extensions/translator/gui/`, `src/org/jdownloader/extensions/translator/gui/actions/`, tangled: one piece (3926 lines)
- wave 3: `src/org/jdownloader/gui/laf/jddefault/` (194 lines)
- wave 3: `src/org/jdownloader/gui/laf/plain/` (205 lines)
- wave 3: `src/org/jdownloader/jna/unix/` (37 lines)
- wave 3: `src/org/jdownloader/launcher/` (131 lines)
- wave 3: `src/org/jdownloader/plugins/components/youtube/ide/` (501 lines)
- wave 3: `src/org/jdownloader/scripting/envjs/` (744 lines)
- wave 3: `tools/` (131 lines)
- wave 4: `src/jd/captcha/specials/` (6352 lines)

### Decisions for the user

**D1** (shape): The app is a server, entered through src/jd/captcha/JACController.java, src/jd/captcha/JACTestrun.java, src/jd/captcha/JACTrain.java, src/jd/captcha/ShowLetterDB.java, src/jd/captcha/easy/ColorTrainerGUI.java, src/jd/captcha/easy/CopyExampleImageFromCaptchaFolder.java, src/jd/captcha/easy/EasyCaptchaTool.java, src/jd/captcha/easy/load/LoadAgain.java, src/jd/captcha/specials/ColoredObject.java, src/jd/captcha/specials/GifBlackCleaner.java, src/jd/captcha/specials/GmdMscCm.java, src/jd/captcha/specials/Linksave.java, src/jd/captcha/specials/Lnkcrptws.java, src/jd/captcha/utils/RecaptchaTypeTester.java, src/jd/controlling/X11ClipboardSupport.java, src/jd/controlling/reconnect/ReconnectPluginController.java, src/jd/controlling/reconnect/pluginsinc/liveheader/CFG_LIVEHEADER.java, src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderDetectionWizard.java, src/jd/controlling/reconnect/pluginsinc/liveheader/LiveHeaderScriptConfirmDialog.java, src/jd/controlling/reconnect/pluginsinc/liveheader/SearchScriptDialog.java, src/jd/controlling/reconnect/pluginsinc/speedporthybrid/SpeedPortHybrid.java, src/jd/controlling/reconnect/pluginsinc/upnp/cling/UPNPDeviceScanner.java, src/jd/gui/swing/dialog/AboutDialog.java, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/ExceptionsRuleDialog.java, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/FilterRuleDialog.java, src/jd/gui/swing/jdgui/views/settings/panels/reconnect/ReconnectDialog.java, src/jd/nutils/zip/ZipFill.java, src/jd/plugins/components/UserAgents.java, src/jd/plugins/decrypter/ImcontentMe.java, src/jd/plugins/download/raf/FileBytesMap.java, src/jd/plugins/hoster/JoinPeerTubeOrg.java, src/jd/update/Restarter.java, src/org/jdownloader/api/DeprecatedAPIHttpServerController.java, src/org/jdownloader/api/RemoteAPIController.java, src/org/jdownloader/api/downloads/v2/PackageQueryStorable.java, src/org/jdownloader/api/extraction/ArchiveStatusStorable.java, src/org/jdownloader/api/linkcollector/v2/CrawledLinkAPIStorableV2.java, src/org/jdownloader/api/linkcollector/v2/CrawledPackageAPIStorableV2.java, src/org/jdownloader/api/linkcollector/v2/CrawledPackageQueryStorable.java, src/org/jdownloader/api/test/TestClient.java, src/org/jdownloader/captcha/utils/ImagePHash.java, src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/KeyCaptchaAutoSolver.java, src/org/jdownloader/captcha/v2/solver/browser/CFG_BROWSER_CAPTCHA_SOLVER.java, src/org/jdownloader/controlling/PasswordUtils.java, src/org/jdownloader/crosssystem/macos/AWTMacOSApplicationAdapter.java, src/org/jdownloader/extensions/antistandby/JDAntiStandbyLinux.java, src/org/jdownloader/extensions/chat/CFG_CHAT.java, src/org/jdownloader/extensions/eventscripter/CFG_EVENT_CALLER.java, src/org/jdownloader/extensions/extraction/CFG_EXTRACTION.java, src/org/jdownloader/extensions/folderwatchV2/CFG_FOLDER_WATCH.java, src/org/jdownloader/extensions/folderwatchV2/CrawlJobStorable.java, src/org/jdownloader/extensions/infobar/CFG_INFOBAR.java, src/org/jdownloader/extensions/schedulerV2/CFG_SCHEDULER.java, src/org/jdownloader/extensions/shutdown/CFG_SHUTDOWN.java, src/org/jdownloader/extensions/translator/CFG_TRANSLATOR.java, src/org/jdownloader/extensions/translator/TLocale.java, src/org/jdownloader/gui/IconKey.java, src/org/jdownloader/gui/jdtrayicon/CFG_TRAY_CONFIG.java, src/org/jdownloader/gui/notify/gui/CFG_BUBBLE.java, src/org/jdownloader/gui/shortcuts/CFG_SHORTCUT.java, src/org/jdownloader/gui/views/components/HeaderScrollPane.java, src/org/jdownloader/gui/views/linkgrabber/bottombar/MenuManagerLinkgrabberTabBottombar.java, src/org/jdownloader/launcher/JDLauncher.java, src/org/jdownloader/launcher/StandaloneLauncher.java, src/org/jdownloader/plugins/components/youtube/ItagHelper.java, src/org/jdownloader/plugins/components/youtube/ide/ItagHelper.java, src/org/jdownloader/plugins/components/youtube/variants/YoutubeCustomVariantStorable.java, src/org/jdownloader/scripting/JavaScriptEngineFactory.java, src/org/jdownloader/settings/staticreferences/CFG_9KWCAPTCHA.java, src/org/jdownloader/settings/staticreferences/CFG_ANTICAPTCHA_COM.java, src/org/jdownloader/settings/staticreferences/CFG_API.java, src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA.java, src/org/jdownloader/settings/staticreferences/CFG_CAPTCHA_SOLUTIONS.java, src/org/jdownloader/settings/staticreferences/CFG_CHEAP_CAPTCHA.java, src/org/jdownloader/settings/staticreferences/CFG_DBC.java, src/org/jdownloader/settings/staticreferences/CFG_END_CAPTCHA.java, src/org/jdownloader/settings/staticreferences/CFG_GENERAL.java, src/org/jdownloader/settings/staticreferences/CFG_GUI.java, src/org/jdownloader/settings/staticreferences/CFG_IMAGE_TYPERZ.java, src/org/jdownloader/settings/staticreferences/CFG_LINKCOLLECTOR.java, src/org/jdownloader/settings/staticreferences/CFG_LINKFILTER.java, src/org/jdownloader/settings/staticreferences/CFG_LINKGRABBER.java, src/org/jdownloader/settings/staticreferences/CFG_PACKAGIZER.java, src/org/jdownloader/settings/staticreferences/CFG_RECONNECT.java, src/org/jdownloader/settings/staticreferences/CFG_SILENTMODE.java, src/org/jdownloader/settings/staticreferences/CFG_SOUND.java, src/org/jdownloader/settings/staticreferences/CFG_TWO_CAPTCHA.java, src/org/jdownloader/settings/staticreferences/CFG_YOUTUBE.java, src/org/jdownloader/startup/Main.java, src/org/jdownloader/tests/IDETestRunner.java, src/org/jdownloader/tests/IDETestRunnerStorableValidator.java, src/org/jdownloader/updatev2/_UPDATE.java, src/org/jdownloader/updatev2/gui/LAFOptions.java, tools/captchaMethodChecker.java. Port every entry point, in that shape?

> Yes: an axum front door (`app front-door`) takes the server over first

**D2** (dependency org.appwork): Which crate replaces org.appwork (used by 358 units)?

> Research it against primary sources into rust/research/org.appwork.md before porting what uses it

**D3** (dependency org.jdownloader): Which crate replaces org.jdownloader (used by 143 units)?

> Research it against primary sources into rust/research/org.jdownloader.md before porting what uses it

**D4** (dependency jd.http): Which crate replaces jd.http (used by 91 units)?

> Research it against primary sources into rust/research/jd.http.md before porting what uses it

**D5** (dependency net.miginfocom): Which crate replaces net.miginfocom (used by 72 units)?

> Research it against primary sources into rust/research/net.miginfocom.md before porting what uses it

**D6** (dependency jd.plugins): Which crate replaces jd.plugins (used by 55 units)?

> Research it against primary sources into rust/research/jd.plugins.md before porting what uses it

**D7** (dependency jd.controlling): Which crate replaces jd.controlling (used by 49 units)?

> Research it against primary sources into rust/research/jd.controlling.md before porting what uses it

**D8** (dependency jd.parser): Which crate replaces jd.parser (used by 40 units)?

> Research it against primary sources into rust/research/jd.parser.md before porting what uses it

**D9** (dependency jd.nutils): Which crate replaces jd.nutils (used by 37 units)?

> Research it against primary sources into rust/research/jd.nutils.md before porting what uses it

**D10** (dependency org.bouncycastle): Which crate replaces org.bouncycastle (used by 12 units)?

> Research it against primary sources into rust/research/org.bouncycastle.md before porting what uses it

**D11** (dependency org.w3c): Which crate replaces org.w3c (used by 10 units)?

> Research it against primary sources into rust/research/org.w3c.md before porting what uses it

**D12** (dependency jd.gui): Which crate replaces jd.gui (used by 9 units)?

> Research it against primary sources into rust/research/jd.gui.md before porting what uses it

**D13** (dependency org.seamless): Which crate replaces org.seamless (used by 8 units)?

> Research it against primary sources into rust/research/org.seamless.md before porting what uses it

**D14** (dependency org.xml): Which crate replaces org.xml (used by 7 units)?

> Research it against primary sources into rust/research/org.xml.md before porting what uses it

**D15** (dependency net.sf): Which crate replaces net.sf (used by 5 units)?

> Research it against primary sources into rust/research/net.sf.md before porting what uses it

**D16** (dependency org.mozilla): Which crate replaces org.mozilla (used by 5 units)?

> Research it against primary sources into rust/research/org.mozilla.md before porting what uses it

**D17** (dependency com.btr): Which crate replaces com.btr (used by 3 units)?

> Research it against primary sources into rust/research/com.btr.md before porting what uses it

**D18** (dependency net.sourceforge): Which crate replaces net.sourceforge (used by 3 units)?

> Research it against primary sources into rust/research/net.sourceforge.md before porting what uses it

**D19** (dependency org.tmatesoft): Which crate replaces org.tmatesoft (used by 3 units)?

> Research it against primary sources into rust/research/org.tmatesoft.md before porting what uses it

**D20** (dependency com.jhlabs): Which crate replaces com.jhlabs (used by 2 units)?

> Research it against primary sources into rust/research/com.jhlabs.md before porting what uses it

**D21** (dependency de.javasoft): Which crate replaces de.javasoft (used by 2 units)?

> Research it against primary sources into rust/research/de.javasoft.md before porting what uses it

**D22** (dependency jd.websocket): Which crate replaces jd.websocket (used by 2 units)?

> Research it against primary sources into rust/research/jd.websocket.md before porting what uses it

**D23** (dependency org.fourthline): Which crate replaces org.fourthline (used by 2 units)?

> Research it against primary sources into rust/research/org.fourthline.md before porting what uses it

**D24** (dependency com.apple): Which crate replaces com.apple (used by 1 unit)?

> Research it against primary sources into rust/research/com.apple.md before porting what uses it

**D25** (dependency jd.captcha): Which crate replaces jd.captcha (used by 1 unit)?

> Research it against primary sources into rust/research/jd.captcha.md before porting what uses it

**D26** (dependency jd.config): Which crate replaces jd.config (used by 1 unit)?

> Research it against primary sources into rust/research/jd.config.md before porting what uses it

**D27** (dependency jd.crypt): Which crate replaces jd.crypt (used by 1 unit)?

> Research it against primary sources into rust/research/jd.crypt.md before porting what uses it

**D28** (dependency jd.utils): Which crate replaces jd.utils (used by 1 unit)?

> Research it against primary sources into rust/research/jd.utils.md before porting what uses it

**D29** (dependency jsyntaxpane.DefaultSyntaxKit): Which crate replaces jsyntaxpane.DefaultSyntaxKit (used by 1 unit)?

> Research it against primary sources into rust/research/jsyntaxpane.DefaultSyntaxKit.md before porting what uses it

**D30** (dependency jsyntaxpane.actions): Which crate replaces jsyntaxpane.actions (used by 1 unit)?

> Research it against primary sources into rust/research/jsyntaxpane.actions.md before porting what uses it

**D31** (dependency jsyntaxpane.syntaxkits): Which crate replaces jsyntaxpane.syntaxkits (used by 1 unit)?

> Research it against primary sources into rust/research/jsyntaxpane.syntaxkits.md before porting what uses it

**D32** (dependency net.lingala): Which crate replaces net.lingala (used by 1 unit)?

> Research it against primary sources into rust/research/net.lingala.md before porting what uses it

**D33** (dependency org.freedesktop): Which crate replaces org.freedesktop (used by 1 unit)?

> Research it against primary sources into rust/research/org.freedesktop.md before porting what uses it

**D34** (dependency org.schwering): Which crate replaces org.schwering (used by 1 unit)?

> Research it against primary sources into rust/research/org.schwering.md before porting what uses it

**D35** (tangled units): src/jd/, src/jd/captcha/, src/jd/captcha/configuration/, src/jd/captcha/gui/, src/jd/captcha/pixelgrid/, src/jd/captcha/pixelobject/, src/jd/captcha/utils/, src/jd/config/, src/jd/controlling/, src/jd/controlling/accountchecker/, src/jd/controlling/captcha/, src/jd/controlling/downloadcontroller/, src/jd/controlling/downloadcontroller/event/, src/jd/controlling/faviconcontroller/, src/jd/controlling/linkchecker/, src/jd/controlling/linkcollector/, src/jd/controlling/linkcollector/autostart/, src/jd/controlling/linkcollector/event/, src/jd/controlling/linkcrawler/, src/jd/controlling/linkcrawler/modifier/, src/jd/controlling/packagecontroller/, src/jd/controlling/proxy/, src/jd/controlling/reconnect/, src/jd/controlling/reconnect/ipcheck/, src/jd/controlling/reconnect/ipcheck/event/, src/jd/controlling/reconnect/pluginsinc/batch/, src/jd/controlling/reconnect/pluginsinc/easybox804/, src/jd/controlling/reconnect/pluginsinc/extern/, src/jd/controlling/reconnect/pluginsinc/liveheader/, src/jd/controlling/reconnect/pluginsinc/liveheader/recoll/, src/jd/controlling/reconnect/pluginsinc/liveheader/recorder/, src/jd/controlling/reconnect/pluginsinc/liveheader/validate/, src/jd/controlling/reconnect/pluginsinc/speedporthybrid/, src/jd/controlling/reconnect/pluginsinc/upnp/, src/jd/controlling/reconnect/pluginsinc/upnp/cling/, src/jd/crypt/, src/jd/gui/, src/jd/gui/swing/, src/jd/gui/swing/components/, src/jd/gui/swing/components/linkbutton/, src/jd/gui/swing/dialog/, src/jd/gui/swing/jdgui/, src/jd/gui/swing/jdgui/components/, src/jd/gui/swing/jdgui/components/premiumbar/, src/jd/gui/swing/jdgui/components/speedmeter/, src/jd/gui/swing/jdgui/components/toolbar/, src/jd/gui/swing/jdgui/components/toolbar/actions/, src/jd/gui/swing/jdgui/interfaces/, src/jd/gui/swing/jdgui/maintab/, src/jd/gui/swing/jdgui/menu/, src/jd/gui/swing/jdgui/menu/actions/, src/jd/gui/swing/jdgui/menu/actions/sendlogs/, src/jd/gui/swing/jdgui/views/, src/jd/gui/swing/jdgui/views/myjd/, src/jd/gui/swing/jdgui/views/myjd/panels/, src/jd/gui/swing/jdgui/views/settings/, src/jd/gui/swing/jdgui/views/settings/components/, src/jd/gui/swing/jdgui/views/settings/panels/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/, src/jd/gui/swing/jdgui/views/settings/panels/accountmanager/orderpanel/dialog/, src/jd/gui/swing/jdgui/views/settings/panels/advanced/, src/jd/gui/swing/jdgui/views/settings/panels/anticaptcha/, src/jd/gui/swing/jdgui/views/settings/panels/basicauthentication/, src/jd/gui/swing/jdgui/views/settings/panels/extensionmanager/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/editdialog/, src/jd/gui/swing/jdgui/views/settings/panels/linkgrabberfilter/test/, src/jd/gui/swing/jdgui/views/settings/panels/packagizer/, src/jd/gui/swing/jdgui/views/settings/panels/packagizer/test/, src/jd/gui/swing/jdgui/views/settings/panels/pluginsettings/, src/jd/gui/swing/jdgui/views/settings/panels/proxy/, src/jd/gui/swing/jdgui/views/settings/panels/reconnect/, src/jd/gui/swing/jdgui/views/settings/panels/urlordertable/, src/jd/gui/swing/jdgui/views/settings/sidebar/, src/jd/gui/swing/laf/, src/jd/gui/userio/, src/jd/nutils/, src/jd/nutils/io/, src/jd/nutils/zip/, src/jd/plugins/, src/jd/plugins/components/, src/jd/plugins/components/gopro/, src/jd/plugins/decrypter/, src/jd/plugins/download/, src/jd/plugins/download/raf/, src/jd/plugins/hoster/, src/jd/utils/, src/jd/utils/locale/, src/org/jdownloader/, src/org/jdownloader/actions/, src/org/jdownloader/api/, src/org/jdownloader/api/accounts/, src/org/jdownloader/api/accounts/v2/, src/org/jdownloader/api/captcha/, src/org/jdownloader/api/cnl2/, src/org/jdownloader/api/config/, src/org/jdownloader/api/content/, src/org/jdownloader/api/content/v2/, src/org/jdownloader/api/device/, src/org/jdownloader/api/dialog/, src/org/jdownloader/api/downloads/, src/org/jdownloader/api/downloads/v2/, src/org/jdownloader/api/extensions/, src/org/jdownloader/api/extraction/, src/org/jdownloader/api/jd/, src/org/jdownloader/api/jdanywhere/, src/org/jdownloader/api/jdanywhere/api/, src/org/jdownloader/api/jdanywhere/api/interfaces/, src/org/jdownloader/api/jdanywhere/api/storable/, src/org/jdownloader/api/linkcollector/, src/org/jdownloader/api/linkcollector/v2/, src/org/jdownloader/api/linkcrawler/, src/org/jdownloader/api/logs/, src/org/jdownloader/api/myjdownloader/, src/org/jdownloader/api/myjdownloader/api/, src/org/jdownloader/api/myjdownloader/event/, src/org/jdownloader/api/myjdownloader/remotemenu/, src/org/jdownloader/api/plugins/, src/org/jdownloader/api/polling/, src/org/jdownloader/api/reconnect/, src/org/jdownloader/api/system/, src/org/jdownloader/api/toolbar/, src/org/jdownloader/api/ui/, src/org/jdownloader/api/useragent/, src/org/jdownloader/api/utils/, src/org/jdownloader/auth/, src/org/jdownloader/captcha/blacklist/, src/org/jdownloader/captcha/event/, src/org/jdownloader/captcha/v2/, src/org/jdownloader/captcha/v2/challenge/altcha/, src/org/jdownloader/captcha/v2/challenge/clickcaptcha/, src/org/jdownloader/captcha/v2/challenge/cloudflareturnstile/, src/org/jdownloader/captcha/v2/challenge/cutcaptcha/, src/org/jdownloader/captcha/v2/challenge/hcaptcha/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/dialog/, src/org/jdownloader/captcha/v2/challenge/keycaptcha/jac/, src/org/jdownloader/captcha/v2/challenge/multiclickcaptcha/, src/org/jdownloader/captcha/v2/challenge/oauth/, src/org/jdownloader/captcha/v2/challenge/powcaptcha/, src/org/jdownloader/captcha/v2/challenge/recaptcha/v1/, src/org/jdownloader/captcha/v2/challenge/recaptcha/v2/, src/org/jdownloader/captcha/v2/challenge/stringcaptcha/, src/org/jdownloader/captcha/v2/solver/, src/org/jdownloader/captcha/v2/solver/antiCaptchaCom/, src/org/jdownloader/captcha/v2/solver/browser/, src/org/jdownloader/captcha/v2/solver/captchasolutions/, src/org/jdownloader/captcha/v2/solver/cheapcaptcha/, src/org/jdownloader/captcha/v2/solver/dbc/, src/org/jdownloader/captcha/v2/solver/endcaptcha/, src/org/jdownloader/captcha/v2/solver/gui/, src/org/jdownloader/captcha/v2/solver/imagetyperz/, src/org/jdownloader/captcha/v2/solver/jac/, src/org/jdownloader/captcha/v2/solver/service/, src/org/jdownloader/captcha/v2/solver/solver9kw/, src/org/jdownloader/captcha/v2/solver/twocaptcha/, src/org/jdownloader/captcha/v2/solverjob/, src/org/jdownloader/captcha/v2/tester/, src/org/jdownloader/container/, src/org/jdownloader/controlling/, src/org/jdownloader/controlling/contextmenu/, src/org/jdownloader/controlling/contextmenu/gui/, src/org/jdownloader/controlling/domainrules/, src/org/jdownloader/controlling/download/, src/org/jdownloader/controlling/ffmpeg/, src/org/jdownloader/controlling/ffmpeg/json/, src/org/jdownloader/controlling/filter/, src/org/jdownloader/controlling/hosterrule/, src/org/jdownloader/controlling/linkcrawler/, src/org/jdownloader/controlling/lists/, src/org/jdownloader/controlling/packagizer/, src/org/jdownloader/crosssystem/idlegetter/, src/org/jdownloader/crosssystem/macos/, src/org/jdownloader/dlc/, src/org/jdownloader/donate/, src/org/jdownloader/downloader/hds/, src/org/jdownloader/downloader/hls/, src/org/jdownloader/downloader/segment/, src/org/jdownloader/downloader/text/, src/org/jdownloader/extensions/, src/org/jdownloader/extensions/extraction/, src/org/jdownloader/extensions/extraction/actions/, src/org/jdownloader/extensions/extraction/bindings/crawledlink/, src/org/jdownloader/extensions/extraction/bindings/downloadlink/, src/org/jdownloader/extensions/extraction/bindings/file/, src/org/jdownloader/extensions/extraction/contextmenu/, src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/, src/org/jdownloader/extensions/extraction/contextmenu/downloadlist/action/, src/org/jdownloader/extensions/extraction/gui/, src/org/jdownloader/extensions/extraction/gui/bubble/, src/org/jdownloader/extensions/extraction/gui/config/, src/org/jdownloader/extensions/extraction/gui/iffileexistsdialog/, src/org/jdownloader/extensions/extraction/multi/, src/org/jdownloader/extensions/extraction/split/, src/org/jdownloader/gui/, src/org/jdownloader/gui/components/, src/org/jdownloader/gui/dialog/, src/org/jdownloader/gui/event/, src/org/jdownloader/gui/helpdialogs/, src/org/jdownloader/gui/jdtrayicon/, src/org/jdownloader/gui/jdtrayicon/actions/, src/org/jdownloader/gui/mainmenu/, src/org/jdownloader/gui/mainmenu/action/, src/org/jdownloader/gui/mainmenu/container/, src/org/jdownloader/gui/notify/, src/org/jdownloader/gui/notify/captcha/, src/org/jdownloader/gui/notify/downloads/, src/org/jdownloader/gui/notify/gui/, src/org/jdownloader/gui/notify/linkcrawler/, src/org/jdownloader/gui/notify/reconnect/, src/org/jdownloader/gui/packagehistorycontroller/, src/org/jdownloader/gui/settings/, src/org/jdownloader/gui/sponsor/, src/org/jdownloader/gui/toolbar/, src/org/jdownloader/gui/toolbar/action/, src/org/jdownloader/gui/translate/, src/org/jdownloader/gui/views/, src/org/jdownloader/gui/views/components/, src/org/jdownloader/gui/views/components/packagetable/, src/org/jdownloader/gui/views/components/packagetable/actions/, src/org/jdownloader/gui/views/components/packagetable/columns/, src/org/jdownloader/gui/views/components/packagetable/context/, src/org/jdownloader/gui/views/components/packagetable/context/rename/, src/org/jdownloader/gui/views/components/packagetable/dragdrop/, src/org/jdownloader/gui/views/downloads/, src/org/jdownloader/gui/views/downloads/action/, src/org/jdownloader/gui/views/downloads/action/replacer/, src/org/jdownloader/gui/views/downloads/bottombar/, src/org/jdownloader/gui/views/downloads/columns/, src/org/jdownloader/gui/views/downloads/columns/candidatetooltip/, src/org/jdownloader/gui/views/downloads/context/submenu/, src/org/jdownloader/gui/views/downloads/contextmenumanager/, src/org/jdownloader/gui/views/downloads/overviewpanel/, src/org/jdownloader/gui/views/downloads/properties/, src/org/jdownloader/gui/views/downloads/table/, src/org/jdownloader/gui/views/downloads/table/linkproperties/, src/org/jdownloader/gui/views/linkgrabber/, src/org/jdownloader/gui/views/linkgrabber/actions/, src/org/jdownloader/gui/views/linkgrabber/addlinksdialog/, src/org/jdownloader/gui/views/linkgrabber/bottombar/, src/org/jdownloader/gui/views/linkgrabber/columns/, src/org/jdownloader/gui/views/linkgrabber/contextmenu/, src/org/jdownloader/gui/views/linkgrabber/overview/, src/org/jdownloader/gui/views/linkgrabber/properties/, src/org/jdownloader/gui/views/linkgrabber/quickfilter/, src/org/jdownloader/images/, src/org/jdownloader/jdserv/, src/org/jdownloader/jna/windows/, src/org/jdownloader/logging/, src/org/jdownloader/net/, src/org/jdownloader/osevents/, src/org/jdownloader/osevents/multios/, src/org/jdownloader/plugins/, src/org/jdownloader/plugins/accounts/, src/org/jdownloader/plugins/components/, src/org/jdownloader/plugins/components/archiveorg/, src/org/jdownloader/plugins/components/captchasolver/, src/org/jdownloader/plugins/components/config/, src/org/jdownloader/plugins/components/containers/, src/org/jdownloader/plugins/components/firefile/, src/org/jdownloader/plugins/components/google/, src/org/jdownloader/plugins/components/hds/, src/org/jdownloader/plugins/components/hls/, src/org/jdownloader/plugins/components/realDebridCom/, src/org/jdownloader/plugins/components/usenet/, src/org/jdownloader/plugins/components/youtube/, src/org/jdownloader/plugins/components/youtube/choosevariantdialog/, src/org/jdownloader/plugins/components/youtube/configpanel/, src/org/jdownloader/plugins/components/youtube/converter/, src/org/jdownloader/plugins/components/youtube/itag/, src/org/jdownloader/plugins/components/youtube/keepForCompatibility/, src/org/jdownloader/plugins/components/youtube/keepForCompatibilitye/, src/org/jdownloader/plugins/components/youtube/variants/, src/org/jdownloader/plugins/components/youtube/variants/generics/, src/org/jdownloader/plugins/config/, src/org/jdownloader/plugins/controller/, src/org/jdownloader/plugins/controller/container/, src/org/jdownloader/plugins/controller/crawler/, src/org/jdownloader/plugins/controller/host/, src/org/jdownloader/plugins/tasks/, src/org/jdownloader/premium/, src/org/jdownloader/scripting/, src/org/jdownloader/settings/, src/org/jdownloader/settings/advanced/, src/org/jdownloader/settings/staticreferences/, src/org/jdownloader/startup/, src/org/jdownloader/startup/commands/, src/org/jdownloader/updatev2/, src/org/jdownloader/updatev2/gui/, src/org/jdownloader/updatev2/restart/ import each other (795870 lines). Port them as one piece?

> Yes: one piece in wave 2, no glue between its parts

**D36** (tangled units): src/jd/captcha/easy/, src/jd/captcha/easy/load/ import each other (2916 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

**D37** (tangled units): src/org/jdownloader/extensions/chat/, src/org/jdownloader/extensions/chat/settings/ import each other (1701 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

**D38** (tangled units): src/org/jdownloader/extensions/eventscripter/, src/org/jdownloader/extensions/eventscripter/sandboxobjects/ import each other (8653 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

**D39** (tangled units): src/org/jdownloader/extensions/schedulerV2/, src/org/jdownloader/extensions/schedulerV2/actions/, src/org/jdownloader/extensions/schedulerV2/gui/, src/org/jdownloader/extensions/schedulerV2/gui/actions/, src/org/jdownloader/extensions/schedulerV2/helpers/, src/org/jdownloader/extensions/schedulerV2/model/ import each other (2366 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

**D40** (tangled units): src/org/jdownloader/extensions/shutdown/, src/org/jdownloader/extensions/shutdown/actions/ import each other (1075 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

**D41** (tangled units): src/org/jdownloader/extensions/translator/, src/org/jdownloader/extensions/translator/gui/, src/org/jdownloader/extensions/translator/gui/actions/ import each other (3926 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

