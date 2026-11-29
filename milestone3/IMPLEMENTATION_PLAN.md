# Waymark M3 實作計畫｜從 Discord 分享到手機上的共同行程

**Group 4，2026/12/02 提交。** Mia 在 Discord 貼一則淡水老街 Reel。朋友能在手機地圖找到同一個地方，看到誰分享、誰想去，請 AI 把它排進台北行程。Alex 可以先看第三天修改前後的差異，再決定要不要套用。這是本次要做通的旅程，由一個 Codex 協調者統籌實作，一位使用者處理外部帳號、裝置操作與受測證據。

主對話按任務難度與相依關係派工。A 做手機前端與發佈，B 做 Discord、API 與部署，C 做旅程記憶和地點，D 做規劃、交通和版本。Q1 獨立驗收。第 2 節定義共用的操作，第 4 節提供台北行程測資，文末附 TypeScript 契約。[跳到模型分級與 11 張任務卡](#agent-dispatch)

**11/29 實作狀態。** 最新提交 `6c98a8d`。`m3-preview-1` 之後有六個提交：規格對齊、OpenRouter 模型層、登入／旅程／工作／部署、其餘 Discord 卡片、記憶／收集／規劃／路線、Discord 閘道與手機接線。後端（`apps/server/src/`，Fastify 加 SQLite）現在有 `auth/`、`trip/`、`jobs/`、`memory/`、`planner/`、`routes/`、`usage/` 和接上 discord.js 的 Discord Bot：Discord 登入、建立與加入旅程、持久工作佇列、收集與匯入、摘要、規劃、路線、HTTPS 連結頁、`/.well-known/`、簽署日曆連結，以及 `deploy/` 的 Dockerfile。Bot 在伺服器開始監聽後於背景連線，失敗時記錄原因並以遞增間隔（2 秒起、上限 5 分鐘）重試，不影響 API 與工作處理。第 2 節列的命令都已有實作。模型與地圖功能只在環境變數齊備時註冊，否則命令回 422 `UNSUPPORTED_COMMAND`、`GET /routes` 回 404，`GET /api/v1/capabilities` 如實回報。App 能用 Discord 登入、處理深層連結與加入，並依 capabilities 開關功能。**限制：** OpenRouter、Google Places／Routes、Whisper 相容轉錄、Discord OAuth 與閘道、EAS 建置、真機登入與 app link，都只以重播資料或假服務驗證（`npm test` 全部通過），從未實際呼叫，也沒有在裝置上跑過；下表稱「僅測試」。**第二波（後端）：** 地點類別標籤、移到他日、手動分組與取消分組、逐站的錯誤細節與營業時間警告、版本歷史與還原、規劃涵蓋整趟 90 天，見第 2 節末的「手動修改、版本與分類」。**仍待做：** 真服務與真機證據、每趟成本實測。啟動、重播、實機服務與安裝設定見 [英文 README](README.md)。

### 實作狀態（`6c98a8d`，11/29）

後文各節描述的是完成後的行為。標記有三種。**已實作**：在本機與 `npm test` 以真實的 SQLite 和 HTTP 驗證過，不需外部服務。**僅測試**：程式已寫好並接線，但只用重播資料、假 Discord、假 fetch 驗證，從未實際呼叫該服務。**待做**：仍在計畫內，沒有刪除。

| 範圍 | 已實作 | 僅測試（重播或假服務，從未實際呼叫） | 待做 |
|---|---|---|---|
| 手機 App | 四個分頁、Import log、地點詳情、Transport、Day 3 審閱。離線示範重播 AI Chat、Re-analyze、補地點、路線選擇。連後端時可審閱、套用、確認、暫停與恢復收集、手動加站、投票、筆記、匯出日曆，並依 capabilities 開啟 AI Chat、Ask AI、Change it with AI（`planner`）、Transport 路線（`routes`）、Re-analyze（`imports`）與補地點搜尋（`placeSearch`）；畫面會送出 `answer`、`resolve`、`exclude`、`edit_note`、`choose_route`、`retry_import`、`collect`。登入頁（Sign in with Discord、Try the offline demo）、Manage 的 Invite 與 Sign out、`waymark://trips/{t}[/proposals/{p}][?join=1]` 與同源 HTTPS 網址、8 秒輪詢與回前景重讀 | Discord 登入（PKCE、`expo-secure-store`、`expo-web-browser`；`auth.ts` 在 Node 測試，`native.ts` 沒有在裝置執行）、登入前保存連結並在登入後恢復、`?join=1`、`app.config.ts` 依 `EXPO_PUBLIC_WAYMARK_URL` 產生的 associatedDomains 與 intent filter。`tests/app-live-paths.test.ts` 用真的 client 對真的伺服器。建立旅程畫面（Create trip）：Bot 在沒有旅程的頻道回覆的 Open in app 連結 `{HTTPS 網址}/trips/new?guild&channel` 帶入頻道，Manage → Switch trip → New trip… 另有入口（離線示範不顯示），呼叫 `client.create` 並以白話顯示 `CHANNEL_*`、`AUTH_NOT_CONFIGURED` 等錯誤（僅測試，未在真機執行） | `summarize`／`add_place`／`preference`／`reorder` 的入口；伺服器已提供、App 尚未接上的：移到他日（`move_stop`）、手動分組與取消分組（`split_day`、`split`）、版本歷史與還原（`GET /versions`、`restore_version`）、手動修改被拒時的逐站細節（`error.details.issues`）與提案警告的 `stopId`／`date`、地點的 Google 類別標籤、編輯旅程設定（`update_trip`）、Excluded places 清單與 Restore（`edit_memory/restore`）、網頁版登入與同源 API 基底（`return=web`、`WAYMARK_WEB_DIR`）、建立旅程畫面的頻道名稱（`GET /channels/{c}`）、旅程選擇清單的 `memberCount` 與排序、讀取 `expiresAt`；兩平台真機建置、簽署與行動網路驗證結果 |
| HTTP API | `GET /health`；`/api/v1` 下 `GET /capabilities`（公開）、`/me`（含 `expiresAt`）、`/trips`（登入者加入的旅程，依開始日排序並帶 `memberCount`）、`GET /channels/{c}`（頻道名稱與讀取權）、`POST /trips`、`POST /trips/{t}/join`、`GET /trips/{t}`、`/proposals/{p}`、`/jobs/{j}`、`/chat`（共用 AI 聊天，第三波）、`/versions`（接受版歷史，新到舊）、`/versions/{n}`（某一版的完整 `AcceptedPlan`）、`/places/search`（需 Maps 金鑰，否則 422）、`/routes`（需 Maps 金鑰，否則 404）、`/calendar.ics?version=N`、`POST /trips/{t}/commands`；`/auth/discord`（`?return=web` 回到網頁版）、`/auth/discord/callback`、`/auth/mobile/exchange`（別名 `/auth/exchange`）、`/auth/logout`。設定 `WAYMARK_WEB_DIR` 時，同一個伺服器也提供 Expo 網頁版（靜態檔與 SPA 回退）。公開頁 `/trips/{t}[/proposals/{p}]` 與建立旅程的 `/trips/new?guild&channel`、`/.well-known/apple-app-site-association`、`/.well-known/assetlinks.json`、簽署連結 `/calendar/{t}.ics`。bearer 是會滑動的 Discord session（每次使用延長為 7 天，自登入起最長 30 天），或只在本機開啟的兩個兩小時示範 token | 與 Discord 的 OAuth 交換和頻道權限檢查（假的 Discord fetch） | 無新路徑待做；`/places/search`、`/routes` 要有 Maps 金鑰才有真結果 |
| 命令 | `collect`（範圍與 epoch）、`pause`（取消進行中的匯入與摘要）、`decide`、`confirm`、`unconfirm`、`edit_memory` 的九種編輯（含 `restore`）、`update_trip`（改名稱、日期、時區、細節與套用政策）、第三波的 `transfer_organizer`、`leave_trip`、`remove_member`、`rotate_invite`、`archive_trip`、`unarchive_trip`、`delete_trip`、`plan` 的 `manual`（`add_stop`、`remove_stop`、`retime`、`retime_day`、`reorder`、`move_stop`、`split_day`、`split`（含 `split: null` 取消分組）、`restore_version`，另有需 Routes 的 `choose_route`）。每個命令都需 `Idempotency-Key` | 需供應商的背景命令：`plan` 的 `draft`／`revise`、`answer`、`summarize`、`retry_import`，以及 `choose_route` 與 `/routes` 的真實 Google 回應。缺金鑰時回 422 `UNSUPPORTED_COMMAND` | 規劃模型還不會產生 `move_stop`、`split_day`、`restore_version`（`planner/schema.ts` 只收原本五種）；契約沒有「兩組以上」的分組（`Day.split` 固定兩組） |
| 記憶、規劃、交通 | `trip/`（建立、加入、命令分派、簽署日曆連結）、`jobs/`（SQLite 佇列、去重、重試、取消、重啟恢復、完成事件）、`review/`（手動提案、差異、套用、確認、日曆、版本歷史與還原、手動修改的營業時間警告）、`memory/` 的 epoch、收集範圍、來源去重與人工修正，`vote`、`set_candidate_note`、`vote_option` 不增加 revision，`usage/`（每次供應商呼叫一筆，`tripUsage` 加總） | `memory/` 的匯入（轉錄、擷取、Places 定位、寫入）與摘要、`planner/` 的草案、修改、澄清與行程檢查（ID、日界、重疊、營業時間、交通、分組與會合不動；涵蓋整趟，最長 90 天）、`routes/` 的交通選項 | 把 `TripPort`、`MemoryPort`、`ReviewPort`、`PlannerPort` 做成完整物件（現為函式、`LocalTripPort` 與 `MemoryService`，`acceptedVersion` 尚未進契約）；`tripUsage` 納入 Routes 並提供 API；真實每趟成本 |
| Discord | 無（全部需要 Discord） | 七種卡片 #18、#11、#22、#12、#19、#20、#21 與 Save & finish 對話框、discord.js 閘道（提及、訊息、按鈕、Modal，背景連線與重試）、每次點擊重查頻道讀取權、卡片與對話框存 SQLite 並在重啟後恢復、工作結束自動貼卡、Download .ics 回覆 15 分鐘的簽署連結。`discord/e2e.test.ts` 用假 client 走完整條流程 | 用真實 Discord 伺服器、權限與 Message Content intent 驗證；`permissions=84992` 的邀請連結還沒用過 |
| 供應商 | `model/` 的中立 `Usage`、`generateValidated`（一次修復、一次暫時性重試）、`provider_attempts` 紀錄；轉錄網址可設定 | OpenRouter chat（`json_schema`）、Whisper 相容轉錄（預設 OpenRouter 網址，可換 OpenAI）、Google Places、Google Routes，金鑰由伺服器在環境變數齊備時注入；Anthropic adapter 保留但沒有接線 | 實際呼叫並記錄各模型的結構化輸出成功率、修復次數與每次成本；擁有者決定轉錄供應商 |
| 部署 | 可設定的主機、連接埠、`WAYMARK_PUBLIC_URL`、CORS 來源、`WAYMARK_DEV_SESSIONS`、`WAYMARK_DB_PATH`，`.env.example`、`seed:demo`（示範旅程從今天起 14 天後開始，日期、行程與 `p7` 一起平移）、`deploy/Dockerfile`（含網頁版建置階段與 `WAYMARK_WEB_DIR`）與 `deploy/README.md`、`eas.json` 的 `preview` 設定 | `/.well-known/` 檔與安裝說明頁（由環境變數產生，測試只檢查內容，Apple 與 Google 還沒實際抓取） | 公開 HTTPS 主機、固定網域、持久磁碟（Dockerfile 已用 Podman 建置並執行，`docker` 指令在本機沒有權限）、簽署 APK 與 ad hoc iOS 安裝包、填入 `APPLE_TEAM_ID` 與簽章指紋 |

## 產品範圍與畫板對照

畫面名稱、按鈕與操作層級依 M2 的 22 張畫板。簡報第 17–20 頁定義分享、整理／規劃、共同編輯三個情境，第 37–38 頁驗收修改、確認與儲存。簡報第 24、30 頁原提 Web App，本次交付改成可裝在 iPhone 與 Android 上的測試版。[M2 互動原型](https://claude.ai/artifact/75jXxDxX1EwALYK2eui1Xs) · [38 頁上台版](../milestone2/slides_presentation.pdf)

### 手機上的四個分頁

| 分頁與畫板 | 成員打開後能做什麼 | 完成的判準 |
|---|---|---|
| **AI Chat**　#1、#17 | 要求產生三日草案，或只規劃 Day 2 的 13:15–17:30。在漁人碼頭、大稻埕、休息等有依據的方向中選一個，看建議站點及時段，可按 Apply 或 Keep original。從 Map 或 Trip 點 Ask AI 時帶入當天情境 | 兩個入口都能發起規劃。選大稻埕先得到待審預覽，只有按 Apply 才會改已接受行程 |
| **Map**　#2、#10 | 依城市或類別篩選、搜尋、點圖釘或候選卡看地點。詳情顯示地址、來源、備註、成員的四種反應；成員可打開原貼文或 Google Maps、選擇要加入的日期 | Mia 分享的淡水老街在 Import log 與地圖都指向同一候選。加入 Day 2 經過提案，已排日期能從接受版讀回 |
| **Trip**　#3–6、#9 | 切日期、在地圖與時間表之間切換。展開交通比較時間、票價、轉乘和步驟，選 Use 預覽。Day 3 的兩隊可走不同路線，在 Taipei Main Station 集合；未排候選留在 Drafts。修改預覽可 Edit、Apply 或 Keep original | M3 採 #3 左側時間軸，#4 上方時間帶保留為設計備選。#5 分組、#6 版本差異、#9 交通使用同一份行程，套用後兩端顯示同版 |
| **Manage**　#7 | 查看日期、城市、住宿、航班、步調、建立者與成員、連結的 Discord 頻道。分享邀請、開 Trip memory、匯出已接受版日曆。Switch trip 內的 New trip… 開啟建立旅程畫面（畫板沒有此畫面，僅用現有的設計系統元件組成，版面比照 Manage 的 56px 列） | 第二位有頻道權限的成員可從邀請加入；兩人看到相同旅程。匯出的日曆對應選定的已接受版本 |

**跨頁入口。** #8 Import log 從 AI Chat 或 Manage 的 Trip memory 開啟。列出已匯入、待補件和辨識失敗的來源，保留原分享者和時間。成員在來源仍獲授權時可按 Re-analyze 重試，或替 Riverside café 補地點。#13 TabBar、#14 AI button、#15 Place card、#16 Itinerary page 由 A 各實作一次，供前述畫面共用。

### Discord 的七種卡片

| 畫板 | 觸發與驗收 |
|---|---|
| **#18 Scope** | 首次提及 Waymark 時，成員選 From now on 或 Include earlier messages。B 記下頻道與授權起點。單次摘要再選 From reply／From here／All earlier，最多只能讀到已授權範圍。Include earlier messages 與摘要範圍會先把 Bot 離線或當時沒看到的舊訊息補讀進來（有上限、由舊到新、重複執行不會重複收集）。頻道還沒有旅程時改回覆 Create this trip in the app first，附 Open in app 連結 |
| **#11 Place card、#22 Clarify** | C 辨識到淡水老街後，B 發地點卡，顯示原貼文、分享者、地圖連結和 Must go／Want to／No opinion／Skip。遇到缺店名的 Riverside café，成員可 Add place 或 Not this time，保留判斷的來源 |
| **#12 Summary & options、#19 Generate** | 摘要分 Decided／Undecided，標出涵蓋的訊息與時間。Memory only 保存摘要，Generate plan 產生待審草案，Open in app 回到該旅程或提案。成員投下午方向票，手機可讀回票數 |
| **#20 Change proposal、#21 Confirm & finish** | Mia 要求第三天從 08:30 改成 11:00 並跳過中正紀念堂。接受後中正紀念堂回候選區，第 1、2 天照舊。Confirm／Unconfirm 記錄本人對該版本的意見。Save & finish 先顯示保存內容，確認後暫停收集，重開仍可編輯 |

**這一週的取捨。** 先完成上表的操作。#7 的增減天數、改綁／解除頻道與刪除旅程排在三個情境通過之後，第一版顯示實際可用的控制項。#4 的替代版面也排在之後。M2 第 26 頁把主動推薦未分享的新地點及 LINE 列入後續；成員可以手動加地點。原型上的票數、票價與 AI 建議僅作測資，演示版本要顯示成員的實際選擇與執行結果。[M2 正式報告](../milestone2/GROUP_4_MILESTONE_2.pdf)

## 1. 誰負責哪個模組

一個 Codex 協調者維護相依關係、派工、整合及交件狀態。A／B／C／D 是四個模組邊界，共用一份 v1 契約，可先用第 4 節的測資開發。Q1 獨立審查功能與證據，模組缺陷交回協調者安排修正。所有目錄都相對於 `milestone3/`。各卡目前的完成度見 §5 的完成度表。

| 工作包／角色 | 執行方式 | 擁有的程式與決定 | 第一次交接 |
|---|---|---|---|
| **A　手機 App** | Codex 的模組任務 | `apps/mobile/`（入口 `App.tsx`、`index.ts`，程式在 `src/{platform,ui,features}/`）。Expo／React Native 的四個分頁、共用元件、登入回跳與深層連結、前景刷新、日曆分享、iOS／Android 安裝包。四個分頁、`waymark://` 連結解析、8 秒刷新、日曆分享、Discord 登入（PKCE、SecureStore）與依 capabilities 開關功能都已寫好；登入與連結只在 Node 測試，尚未在真機驗證 | 用測資從 Discord 連結打開指定提案，展示待審、接受後與過期三種狀態。將連結格式、使用者提供的真機測試結果交給 B |
| **B　Discord 與後端整合** | Codex 的模組任務 | `apps/server/src/{discord,http,trip,jobs,auth}/`，以及 `config.ts`、`index.ts`。五個目錄都已實作，Discord 部分僅以假傳輸層和假 client 測試；命令去重與成員檢查分在 `review/service.ts`（同步命令）、`trip/`（建立與加入）和 `jobs/`（背景命令）。七種卡片、登入、旅程權限、來源範圍、命令去重、背景工作與部署。把同一個操作轉給 C 或 D | 給 A 一個可用手機網路登入的 HTTPS 網址；給 C 一筆含授權範圍的來源；給 D 一筆有身分、版本及來源的規劃請求 |
| **C　記憶與地點** | Codex 的模組任務 | `apps/server/src/{memory,places,model}/`。`places/`、`model/`、`memory/`、`usage/` 都已實作，供應商呼叫僅以重播驗證。Understand、Ground、摘要、匯入狀態、候選／偏好、成員修正、投票、Places 查詢及共用的 OpenRouter 模型連線 | 交一份包含淡水老街與兩個來源、待澄清咖啡店、已決／未決摘要及方向票的記憶快照。A 用來畫地圖，D 用來規劃 |
| **D　行程、交通與版本** | Codex 的模組任務 | `apps/server/src/{planner,routes,review}/`。`review/`、`planner/`、`routes/` 都已實作，模型與 Google 呼叫僅以重播驗證。Draft、Revise、路段比較、分組與集合、提案差異、接受版本、個別確認和日曆 | 交一筆會保留前兩天與分組的 Day 3 提案。A、B 都能用同一個 ID 檢視、接受或拒絕，再讀回同一版本 |
| **Q1　獨立驗收** | 獨立 reviewer | `tests/integration/`、`evaluation/`（現有 `tests/review-flow.test.ts`、`tests/app-live-paths.test.ts` 與 `evaluation/day3-review/` 截圖）。依契約與情境檢查整合、重現步驟及實測證據，不兼任 A／B／C／D 的功能實作 | 先列 §4 的預期結果；整合後回報可重現缺陷與尚缺的人類實測證據 |
| **使用者　人類操作者** | 一位使用者 | 外部帳號與憑證、頻道與主機權限、iOS 簽署、手機操作、邀請經同意的受測者、收集實測及錄影證據、最終提交 | 提供可用的外部服務與兩平台測試裝置，依驗收步驟回傳實際結果。真正使用者／受測者是自願參與測試的人，不是額外開發者 |

B 管共用 SQLite 連線、migration runner 和工作佇列，C、D 各管自己資料表的寫入與 migration。C 維護擷取及模型呼叫，D 維護規劃 prompt 和行程驗證。C 交地點與座標，D 交交通時間與選項，A 呈現與收集成員選擇。Codex 依模組任務接通 M2 提案的 Whisper／Places／Routes；AI 模型改經 OpenRouter 呼叫（§3「模型呼叫與費用」），仍分擷取與規劃兩級，模型 ID 由環境變數設定。使用者提供所需外部權限與獲准資料。記錄實際模型 ID、失敗情況與每趟成本，對照簡報的 US$2 估算。[M2 簡報第 23–25、28–31 頁](../milestone2/slides_presentation.pdf)

```mermaid
flowchart LR
    Mobile["A · iOS / Android<br/>AI Chat · Map · Trip · Manage"]
    Chat["Discord 群組與卡片"]
    Chat -->|"Open in app"| Mobile
    subgraph Server["一台常駐後端"]
      Bot["B · Discord Bot"]
      Entry["B · Trip 與工作佇列"]
      Memory["C · 旅程記憶與地點"]
      Planner["D · Planner / Review"]
      DB[("持久化 SQLite")]
      Bot <--> Entry
      Entry -->|"收集或修正"| Memory
      Entry -->|"規劃或核准"| Planner
      Memory -->|"同版記憶快照"| Planner
      Entry --> DB
      Memory --> DB
      Planner --> DB
    end
    Chat <--> Bot
    Mobile <-->|"HTTPS /api/v1"| Entry
    Memory -->|"擷取、摘要、地點辨識（經 ModelPort）"| OR["OpenRouter<br/>chat completions"]
    Memory -->|"轉錄（另設端點）"| Whisper["Whisper 相容端點"]
    Memory -->|"地點查詢"| Places["Google Places"]
    Planner -->|"經 C 的 ModelPort 呼叫規劃模型"| OR
    Planner --> Routes["Google Routes"]
```

### 真機測試與後端部署

課程要求能依 README 在本機重現。為了讓組員和受測者離開開發電腦也能使用，團隊另外提供雙平台安裝包及一個固定的 HTTPS 網址。一台常駐主機即可執行 Fastify、Discord Bot 與工作處理，SQLite 放在重新部署仍保留的磁碟上（路徑由 `WAYMARK_DB_PATH` 設定）。伺服器預設綁 `127.0.0.1:3000`，`WAYMARK_HOST`、`WAYMARK_PORT`（或 `PORT`）可改；`deploy/Dockerfile` 使用 `0.0.0.0:8080` 與 `/data/waymark.sqlite`，步驟見 `deploy/README.md`。[M3 作業規格](https://docs.google.com/document/d/1f_e977FQVdIpVFO7rHM773MVLVu1sZUJekJLDzXhDFg/edit)

- **B 管網址。** Discord 旅程卡用 `{HTTPS 網址}/trips/{t}`，提案卡用 `{HTTPS 網址}/trips/{t}/proposals/{p}`，加入邀請用 `/trips/{t}?join=1&invite={token}`。App 另認 `waymark://trips/{t}[/proposals/{p}][?join=1&invite={token}]`。HTTPS 網址只在其來源等於 App 連線的來源（網頁版為當前來源，否則為已連線的伺服器或 `EXPO_PUBLIC_API_URL`）時被接受，其他來源、帶帳密、fragment 或其他 query 的連結一律忽略。已安裝時開到指定內容，未安裝時同一網址顯示測試版安裝說明。**已實作：** 連結解析與卡片網址產生；伺服器的 `/trips/{t}[/proposals/{p}]` 安裝說明頁（「Open in the app」按鈕，以及 `WAYMARK_ANDROID_INSTALL_URL`、`WAYMARK_IOS_INSTALL_URL` 的下載連結）；`/.well-known/apple-app-site-association` 與 `assetlinks.json`（由 `APPLE_TEAM_ID`、`WAYMARK_ANDROID_SHA256_FINGERPRINTS` 等環境變數產生，未設定時帶 `REPLACE_WITH_...` 佔位字串）；`app.config.ts` 在建置時依 `EXPO_PUBLIC_WAYMARK_URL` 加入 associatedDomains 與 Android intent filter；登入前保存連結、登入後恢復。B 逐次驗證旅程權限。**待做（需要使用者）：** 填入 Team ID 與簽章指紋，用兩支真機確認系統真的把 HTTPS 連結交給 App，並記錄冷啟動與背景返回的結果。
- **A 管兩個安裝包。** Android 交付簽署的 APK（`eas.json` 的 `preview` 設定已備，實際建置結果待使用者回報）。iOS 用團隊的 Apple Developer Program 帳號登記測試機 UDID，產生 ad hoc 安裝連結。App ID 與 Android 套件名現為 `org.waymark.trip`。A 提供簽章指紋，B 在網域的 `/.well-known/` 提供兩平台驗證檔。兩支手機均應能關掉開發電腦後從 Discord 進入同一筆提案。[Expo 安裝與簽署](https://docs.expo.dev/build/internal-distribution/) · [App 連結](https://docs.expo.dev/linking/overview/)

## 2. 大家共用的 API

A 的 App 經由 HTTPS 呼叫下表的路徑，全部以 `/api/v1` 開頭。B 的 Discord Bot 在同一個後端程序呼叫 `TripPort`。兩端共用旅程權限、操作與版本。可從附錄複製完整 TypeScript 型別，或從 repo 匯入。[共用契約](packages/contracts/src/index.ts)。附錄與該檔逐字相同。下表的路徑與命令都已在後端實作，逐項狀態見上方「實作狀態」表。Bot 在同一個程序透過 `discord/server-ports.ts` 呼叫 `trip/service.ts` 的 `LocalTripPort`。它是 `TripPort` 的子集（`list`、`forChannel`、`create`、`join`、`view`、`proposal`、`job`、`calendar`、`run`，加上記憶模組的 `onMessage`、`searchPlaces`），另有契約沒有的 `acceptedVersion(actor, tripId, version)`（讀取包含歷史的接受版）與 `versions(actor, tripId)`（接受版歷史列表，回契約的 `VersionSummary[]`）。`routeOptions` 走 `routes/service.ts`，沒有放進 `TripPort`。`acceptedVersion` 與 `versions` 仍須納入契約或改用 `ReviewPort`。

### 手機從 Discord 登入

使用者從 Discord 開啟旅程或提案時，A 先在手機保存要開的 `tripId`、選用的 `proposalId` 與加入意圖。若尚未登入，A 產生隨機 `state` 和 PKCE `code_verifier`，暫存於 SecureStore，再用系統瀏覽器開啟登入網址。`code_challenge` 是 verifier 的 SHA-256 雜湊經 base64url 編碼（無 padding）。[原生 App 登入流程](https://www.rfc-editor.org/rfc/rfc8252) · [PKCE S256](https://www.rfc-editor.org/rfc/rfc7636)

**狀態：四條 `/auth` 路徑都已實作，但只用假的 Discord 測試（`apps/server/src/auth/auth.test.ts`、`apps/mobile/src/platform/auth.test.ts`），沒有對真實 Discord 或在真機上執行過。** 需要 `DISCORD_CLIENT_ID` 與 `DISCORD_CLIENT_SECRET`；未設定時 `GET /auth/discord` 回 503 `AUTH_NOT_CONFIGURED`，`GET /capabilities` 的 `discordLogin` 為 false。`state` 須為 16–200 個 `[A-Za-z0-9._~-]` 字元，`code_challenge` 為 43 字元，`code_challenge_method` 必為 `S256`，否則 422 `INVALID_INPUT`。同一個客戶端連續發起太多次登入會得到 429 `RATE_LIMITED` 與 `Retry-After`，且不寫入任何資料。向 Discord 只要 `identify` 權限，Discord 的 token 不保存。Waymark 的一次性 code 60 秒有效、只能用一次；session 會滑動：登入時 7 天有效，之後每次經驗證的請求都把到期時間延到「現在起 7 天」，但最晚是登入後 30 天（為了不頻繁寫入，同一個 session 每小時最多延長一次）。資料庫只存雜湊。目前的到期時間由 `GET /me` 的 `expiresAt` 與每個已驗證回應的標頭 `X-Session-Expires-At` 提供。App 把 `state`、`code_verifier` 與 session 存在 `expo-secure-store`，用 `expo-web-browser` 開系統瀏覽器；手機的回跳是 `waymark://`。瀏覽器改帶 `?return=web`：Discord 回呼後導向 `{WAYMARK_PUBLIC_URL}/auth/callback?state&code`（或 `error=access_denied`），只能回到公開網址自己的來源，不接受任何呼叫端指定的位址；網頁版以同一個 `/auth/mobile/exchange`（別名 `/auth/exchange`）換 session。本機示範仍可用：伺服器啟動時為 Alex、Mia 各印一個兩小時的隨機 token（存在記憶體，重啟即失效）。預設只有 loopback 且沒有 `WAYMARK_PUBLIC_URL` 時才開，其他部署須設 `WAYMARK_DEV_SESSIONS=1`。App 在 Manage 的 **Connect to test server** 貼上後以 bearer 呼叫 `GET /api/v1/me` 驗證，token 只放記憶體。這個入口只在開發模式或 `EXPO_PUBLIC_ALLOW_TEST_SESSION=1`（`preview` 設定已開）時出現。App 的連結解析刻意拒絕 `waymark://auth/callback`，回跳由登入模組處理。未帶或帶了無效 token 回 401 `UNAUTHENTICATED`；不是旅程成員回 403 `FORBIDDEN`。

| 方法與路徑 | 輸入 | 成功回應與用途 |
|---|---|---|
| GET `/auth/discord` | `MobileAuthStart` 的 query 欄位，另可帶 `return=app`（預設）或 `return=web`，其他值回 422 `INVALID_INPUT` | B 將 App 的 state 與 challenge 綁到本次登入，另產生一次性 Discord OAuth state 並綁定瀏覽器工作階段，302 到 Discord |
| GET `/auth/discord/callback` | Discord 回傳的 `state`，以及 `code` 或拒絕授權的 `error` | Discord 只回到已登記的後端 HTTPS 位址。B 驗證瀏覽器工作階段並核銷 OAuth state，在後端交換 Discord code、取得身分。B 只導向固定的位址：`return=app` 是 `waymark://auth/callback`，`return=web` 是 `{WAYMARK_PUBLIC_URL}/auth/callback`。query 為 `MobileAuthReturn`，帶回原 App state。成功時附 Waymark 的一次性 code，使用者拒絕時附 `error=access_denied` |
| POST `/auth/mobile/exchange` | JSON `MobileExchange` | B 以原 challenge 驗證 verifier，再以單筆交易核銷綁定該成員、有效 60 秒的 Waymark code 並建立 session。200 `MobileSession`，`expiresAt` 是 7 天後的 UTC ISO 8601 時間（session 滑動延長，見上） |
| POST `/auth/logout` | `Authorization: Bearer <accessToken>`，空 body | B 撤銷本次手機 session，回 204。A 清除本機憑證，已失效回 401 時亦清除 |

A 只處理對應本次登入的 callback 和 state。成功後把 verifier 換成 Waymark session，將 token 存在 SecureStore，呼叫受保護的 API 時放入 Authorization header。App 回到先前保存的畫面，需要加入時先呼叫 `join` 再讀提案。B 只在後端保存 Discord 憑證，App 回呼網址只攜帶一次性結果。若取消或關掉瀏覽器，A 清除本次 verifier 和 state，保留目的畫面供重試。code 過期、已使用或 verifier 不符都回 401 `UNAUTHENTICATED`，A 重新啟動登入。B 遇到未通過驗證的 Discord state，在瀏覽器結束流程。

### 讀取資料與加入旅程

| 方法與路徑 | 送什麼 | 成功回應與用途 |
|---|---|---|
| GET `/capabilities` | 無，不需登入 | 200 `Capabilities`，八個布林：`planner`、`routes`、`placeSearch`、`imports`、`summaries`、`transcription`、`discordBot`、`discordLogin`。不含旅程或成員資訊。內容依伺服器啟動時註冊了什麼而定，見下方「功能旗標」。A 在載入旅程時讀取，據此開關功能；404 或讀不到視為沒有任何供應商功能 |
| GET `/me` | bearer token | 200 `Me`（`Member` 加 `expiresAt`，session 目前的到期時間）。A 用此 ID 顯示自己的地點票與版本確認。每個已驗證的回應另帶標頭 `X-Session-Expires-At`（瀏覽器可讀取） |
| GET `/trips` | bearer token | 200 `TripInfo[]`，列出已加入的旅程。進行中與未來的旅程在前，依 `firstDate` 由近到遠；已結束的在後，依 `lastDate` 由新到舊（「今天」以各旅程自己的時區計）；**已封存的旅程排在最後**（`archived: true`），內部順序同已結束的旅程。每筆多帶 `memberCount`、`organizerId`、`applyPolicy`，已知頻道名稱時有 `channelName`；清單**不含** `inviteToken` |
| GET `/channels/{c}` | bearer token | 200 `ChannelInfo`：建立旅程畫面用它取代原始頻道 ID。有 `DISCORD_BOT_TOKEN` 時回頻道與伺服器名稱（`name`、`guildName`）與 `canRead`；只有讀得到該頻道的人才拿得到名稱，讀不到時 `canRead=false` 且名稱為 null。結果快取一分鐘。`hasTrip` 表示該頻道已有旅程，只有成員才會拿到 `tripId`。沒有 Bot 時 `resolved=false`、`canRead=null`（示範 session 為 true），只回 ID 並在 `note` 說明；Discord 沒回應時 503 `CHANNEL_CHECK_UNAVAILABLE`；`c` 不是合法頻道 ID 回 422 `INVALID_INPUT`。建立旅程時伺服器把頻道名稱存進 `trip.channelName` |
| POST `/trips` | `NewTrip` | 201 `TripInfo`。B 驗證操作者可讀取指定頻道，以本人 ID 寫入 creatorId 並加入成員。需 `Idempotency-Key`。`channelId` 只含字母、數字、底線與連字號，日期範圍最多 90 天。每個測試頻道綁一趟旅程，重複綁定回 409 `CHANNEL_ALREADY_BOUND`；操作者讀不到頻道回 403 `FORBIDDEN`；伺服器無法查證（沒有 `DISCORD_BOT_TOKEN` 或 Discord 沒回應）回 503 `CHANNEL_CHECK_UNAVAILABLE` |
| POST `/trips/{t}/join` | body `{"invite":"…"}` 或查詢 `?invite=…`（目前的邀請 token）。沒有其他欄位 | 200 `TripView`。第三波起必須帶旅程**目前**的邀請 token，缺少、錯誤或已被 `rotate_invite` 換掉回 403 `INVITE_INVALID`；token 對了之後 B 仍驗證登入者可讀取該旅程綁定的 Discord 頻道（讀不到回 403 `FORBIDDEN`）。已封存的旅程回 409 `TRIP_ARCHIVED`。需 `Idempotency-Key`；已是成員時不需 token，直接回目前的 `TripView`；離開或被移除的人拿目前有效的 token 可以再加入（見下方「角色、邀請、離開、封存與共用聊天」） |
| GET `/trips/{t}` | 無 body | 200 `TripView`，包括基本資料、成員、收集狀態、記憶、已接受版本及待審提案。A 的四個分頁共用這份快照。第三波多帶：每位成員的 `role`、`trip.organizerId`、`trip.applyPolicy`、`trip.inviteToken`（只給成員）、`trip.archived`、`formerMembers`、`chatRevision` |
| GET `/trips/{t}/chat?before=<id>&limit=50` | 選填的游標與筆數（`limit` 1–100，預設 50） | 200 `ChatPage`：`{entries, hasMore, revision}`，entries 新者在後。無 `before` 時是最新的 `limit` 筆，有 `before` 時是該 id 之前的 `limit` 筆；下一頁用 `entries[0].id` 當 `before`。成員與頻道讀取權檢查同其他讀取（非成員 403）；`before`、`limit` 不合法回 422 `INVALID_INPUT` |
| GET `/trips/{t}/proposals/{p}` | 無 body | 200 `Proposal`，可查看已套用、拒絕或過期的提案。Bot 卡片可用 ID 重新讀取狀態 |
| GET `/trips/{t}/jobs/{j}` | 無 body | 200 `Job`。輪詢至終態，取回提案、澄清問題、摘要、記憶版本或失敗原因 |
| GET `/trips/{t}/versions` | 無 body | 200 `VersionSummary[]`，新到舊，每筆一個接受版：`version`、`acceptedAt` 與 `acceptedBy`（把它變成接受版的成員；`update_trip` 平移日期或換時區產生的版本也記錄操作者）、`differences`（該版相對前一版的差異，與提案上顯示的相同）、`confirmedBy`（成員 ID）、`current`。歷史功能之前就存在的版本沒有 `acceptedAt`／`acceptedBy`，`differences` 為空。只有成員、且仍讀得到旅程頻道的人可讀，與其他旅程讀取相同（403／401）。已實作 |
| GET `/trips/{t}/versions/{n}` | 版本號 `n`（正整數） | 200 `AcceptedPlan`：該版完整行程與當時的 `confirmedBy`。`n` 不存在回 404 `NOT_FOUND`，不是正整數回 422 `INVALID_INPUT`。權限同上。要回到舊版不是直接覆寫，而是送 `plan/manual` 的 `restore_version`（見本節末），產生一般的待審提案。已實作 |
| GET `/trips/{t}/places/search?q=...` | 成員輸入的地名或地址 | 200 `Place[]`，每筆除 `id`、`name`、座標、`address`、`city` 外，Google 有給時還帶 `primaryType` 與 `types`（最多 12 個），伺服器用它們決定類別標籤。B 驗證成員，C 搜尋 Places。選中的 placeId 可綁回原候選，或從地圖加新地點。已實作（僅以重播驗證），需 Places 金鑰（`GOOGLE_PLACES_API_KEY`，或共用的 `GOOGLE_MAPS_API_KEY`），否則對成員回 422 `UNSUPPORTED_COMMAND`。空字串回 `[]`，超過 200 字回 422 `INVALID_INPUT`，Google 失敗回 502 `UPSTREAM_UNAVAILABLE` |
| GET `/trips/{t}/routes?version=2&from=s1&to=s2&modes=rail,bus` | 已接受版本、同一段交通的站點 ID、允許的方式 | 200 `RouteOption[]`。預設 Rail + Bus。顯示可取得的時間、票價、轉乘、步驟。Use 將 optionId 送入手動提案。無可用選項回空陣列。已實作（僅以重播驗證），只在設定 Routes 金鑰（`GOOGLE_ROUTES_API_KEY`，或共用的 `GOOGLE_MAPS_API_KEY`）時註冊，否則 404 `NOT_FOUND`。`modes` 可選 `walk,rail,bus,taxi,bike,drive`，`taxi` 恆為空陣列；兩站須在同一天；出發時間是 `from` 站在該版本的結束時間；任一站沒有已定位的地點回空陣列；Google 對所有方式都失敗回 502 `UPSTREAM_UNAVAILABLE`。App 連後端且 `routes` 為真時使用，離線示範仍用樣本路線 |
| GET `/trips/{t}/calendar.ics?version=2` | 已接受版本號 | 200 `text/calendar`。D 匯出指定版本，A 以登入憑證讀取檔案，透過手機的分享選單匯出。版本不存在回 404，`version` 缺漏或不是正整數回 422 `INVALID_INPUT`。已實作，可匯出歷史版本。Discord #21 的 Download .ics 改用簽署連結 `GET /calendar/{t}.ics?version&member&exp&sig`，15 分鐘有效、綁定一位成員，且該人仍須是旅程成員，它不是 bearer |

**路徑狀態。** `GET /health`（無需登入，不在 `/api/v1` 下）回 `{status:"ok"}`。`/capabilities`、`/me`、`/trips`、`/channels/{c}`、`POST /trips`、`/trips/{t}/join`、`/trips/{t}`、`/proposals/{p}`、`/jobs/{j}`、`/places/search`、`/calendar.ics` 都已註冊；`/routes` 只在設定 Routes 金鑰時註冊。`/trips` 回登入者加入的所有旅程；旅程不存在回 404 `NOT_FOUND`，不是成員回 403 `FORBIDDEN`。真正的 Discord session 每次讀取與命令還會重查頻道讀取權（讀取結果快取 30 秒，命令每次重查），失去權限回 403 `FORBIDDEN` 且不寫入；本機示範 token 不屬於任何 Discord 帳號，不做此檢查。Manage 的邀請連結格式為 `{伺服器網址}/trips/{t}?join=1&invite={token}`（token 取自 `TripView.trip.inviteToken`），只在公開 HTTPS 伺服器、且是目前旅程成員時出現。帶 Origin 標頭的瀏覽器請求，來源須等於 `WAYMARK_PUBLIC_URL` 的來源或列在 `WAYMARK_ALLOWED_ORIGINS`；沒設 `WAYMARK_PUBLIC_URL` 的本機伺服器另接受 localhost、127.0.0.1 與 [::1]。其餘回 403 `FORBIDDEN`，原生 App 不帶 Origin 不受影響。不在 `/api/v1` 下的公開路徑不需登入、不透露旅程內容：`GET /trips/{t}[/proposals/{p}]`（安裝說明頁，`?join=1` 切換說明文字，`invite=` 只在 token 格式合法時原樣帶進 `waymark://` 連結與「在瀏覽器繼續」連結）、`GET /.well-known/apple-app-site-association`、`GET /.well-known/assetlinks.json`，以及上面說的簽署日曆連結 `GET /calendar/{t}.ics`。**網頁版。** 設定 `WAYMARK_WEB_DIR`（指向 `expo export --platform web` 的輸出目錄，其中要有 `index.html`）後，伺服器也從同一個來源提供網頁版：檔案帶正確的 Content-Type 與 ETag，`_expo/static/` 與 `assets/`（檔名含雜湊）可長期快取，其他檔案要求重新驗證；不是檔案、也不是下列路徑的 GET／HEAD 都回 `index.html`（SPA 回退），帶副檔名卻不存在的檔案回 404。`/api`、`/health`、`/.well-known`、`/calendar` 與上面的 `/trips/{t}`、`/trips/new` 頁面不受影響。`/trips/{t}` 與 `/trips/new` 的安裝說明頁多一個「在瀏覽器繼續」連結，指向同一路徑加 `web=1`，此時回 `index.html` 交給網頁版。沒設定時行為不變。

**功能旗標。** `GET /api/v1/capabilities` 的每個旗標都由伺服器實際註冊的功能決定，而註冊取決於環境變數：`planner` 需要 `OPENROUTER_API_KEY` 與 `WAYMARK_MODEL_PLANNING`（抽取模型預設同規劃模型）；`routes` 需要 `GOOGLE_ROUTES_API_KEY`；`placeSearch` 需要 `GOOGLE_PLACES_API_KEY`（兩者沒設時都退回共用的 `GOOGLE_MAPS_API_KEY`）；`imports` 需要 `OPENROUTER_API_KEY`、`WAYMARK_MODEL_EXTRACTION` 與 Places 金鑰；`summaries` 只需前兩者；`transcription` 需要 `WAYMARK_TRANSCRIPTION_MODEL` 與金鑰（`WAYMARK_TRANSCRIPTION_KEY`，網址為預設的 OpenRouter 時可沿用 `OPENROUTER_API_KEY`）；`discordBot` 在閘道連上之後才為真；`discordLogin` 需要 `DISCORD_CLIENT_ID` 與 `DISCORD_CLIENT_SECRET`。沒有任何金鑰的本機伺服器回八個 false。

新旅程的 `collection=inactive`、`accepted=null`、基準行程版本為 0。B 由 bearer token 或 Discord 事件取得操作者，逐次檢查旅程與頻道權限，並檢查所用的 job、source、candidate、proposal 歸屬該旅程。Discord 按鈕可攜帶旅程與版本，但身分取自當下的點擊者。

### 操作與回應

所有操作都送到 **POST `/trips/{t}/commands`**。每一列的欄位放在同一個 JSON 物件。例：`{"kind":"confirm","planVersion":2}`。HTTP 回應使用下表的型別本身，不另包一層 `data`。

| `kind` | 除 kind 外的欄位 | 負責執行 | 成功回應 | 現況（11/29） |
|---|---|---|---|---|
| `collect` | `scope: ReadScope` | B，確認範圍後啟動或恢復 | 200 `TripView` | 已實作。第一次呼叫或暫停後呼叫都開始新 epoch；已在收集時重複同一範圍不變，改範圍則取消舊 epoch 的工作。`from_message` 要有 `messageId`。Discord 的 #18 呼叫它（僅測試） |
| `pause` | 無 | B，保存目前接受版、停止收集 | 200 `TripView` | 已實作。停止收集，取消進行中的匯入與摘要工作並把來源標為 `cancelled`；晚到的結果因 epoch 不符被丟棄 |
| `edit_memory` | `memoryRevision, edit: MemoryEdit` | C，人工補景點、澄清、改偏好、排除、還原排除或投票 | 200 `TripView` | 已實作，九種編輯全部可用。`restore` 是 `exclude` 的反向：被排除的候選（仍在 `memory.candidates`，`state` 為 `excluded`，App 的「Excluded places」清單就是這些）回到 `resolved`（有地點）或 `unresolved`，保留票與筆記；不是排除狀態時不變。只有 `resolve`、`exclude`、`restore`、`add_place`、`preference`、`edit_note` 增加 `memory.revision` 並使基準不符的待審提案變為 `stale`；`vote`、`set_candidate_note`、`vote_option` 不增加。`resolve` 的 `placeId` 須來自先前的搜尋結果。`resolve`、`add_place` 與匯入把地點接到沒有標籤的候選時，依 Google 的 `primaryType`／`types` 設類別標籤（`Food`、`Sights`、`Transit`、`Stay`、`Shopping`，對應不到就不加）；已有標籤（例如手動或模型給的）一律保留。對已配對同一地點的候選再 `resolve` 一次，只補上類別，不增加 `revision` |
| `retry_import` | `sourceId` | B 載入原先獲准的分享與媒體，C 重試該筆失敗的匯入 | 202 `JobRef`，成功結果為 `{kind:"memory",revision}` | 已實作（僅測試）。需 OpenRouter 抽取模型與 Places 金鑰，否則 422 `UNSUPPORTED_COMMAND`。只重試失敗或已取消、仍在範圍內、尚無重試進行中的來源（匯入因逾時或伺服器重啟中斷時，來源會標為 `failed` 並附原因；卡在 `queued`／`running` 但工作已不存在的來源也可重試），否則 409 `IMPORT_NOT_RETRYABLE` |
| `summarize` | `range: SummaryRange` | B 篩選獲准訊息，C 保存摘要、筆記及可選的方向投票，回傳 summaryId | 202 `JobRef` | 已實作（僅測試）。需 `OPENROUTER_API_KEY` 與 `WAYMARK_MODEL_EXTRACTION`，否則 422 `UNSUPPORTED_COMMAND`；收集尚未開啟時回 409 `INVALID_INPUT` |
| `plan` | `base: Base, request: PlanRequest, replacesProposalId?` | B 固定輸入快照，D 生成首案、自然語言修改或手動修改的預覽 | 202 `JobRef` | 已實作。`manual` 的 `add_stop`、`remove_stop`、`retime`、`retime_day`、`reorder`（保留分組與會合站）、`move_stop`、`split_day`、`split`、`restore_version` 在同一個請求內結束，語意見本節末的「手動修改、版本與分類」；`choose_route` 需 Routes。`draft`、`revise` 是背景工作（僅測試），需 `OPENROUTER_API_KEY` 與 `WAYMARK_MODEL_PLANNING`，否則 422。手動被拒時 job 的 `error.details.issues` 逐站說明原因；有 Places 金鑰時會查營業時間並以提案警告呈現 |
| `answer` | `jobId` 及 `text` 或 `optionId`，二選一 | B 讀出原規劃工作保存的 `clarify`。選項 ID 須屬於該題，再將回答與來源交給 D | 202 新的 `JobRef` | 已實作（僅測試），條件同 `plan` 的模型規劃。原工作須是已成功並帶 `clarify` 的規劃，選項 ID 須屬該題，否則 422 `INVALID_INPUT`；基準已過期回 409 `STALE_BASE` |
| `decide` | `proposalId, action: "apply" 或 "reject"` | D，套用或拒絕指定提案 | 200 `TripView` | 已實作。旅程的 `applyPolicy` 為 `organizer` 時，非組織者送 apply **或** reject 都回 403 `ORGANIZER_ONLY`（見下方新增小節） |
| `confirm`／`unconfirm` | `planVersion` | D，記錄或撤回呼叫者對該版本的同意 | 200 `TripView` | 已實作 |
| `update_trip` | `TripPatch`：`name`、`firstDate`、`lastDate`、`timezone`、`details`（`cities`、`stay`、`flights`、`pace`，只改有送的鍵，`stay: null` 清除）皆選填，至少一個 | B，任何成員、任何時候 | 200 `TripView` | 已實作。名稱與細節直接生效，不動行程版本與 `memory.revision`（App 每 8 秒重讀整份 `TripView`，不必另行遞增）。**日期**：往任一端加長一律允許，已接受版會補上空白的日子（不產生新版本，待審提案維持有效）；縮短時，被移除的日子若在已接受版或任何待審提案裡仍有站點，回 409 `TRIP_DAYS_IN_USE`，訊息列出日期，否則允許（空白的日子一併移除）。長度不變的日期改變視為整趟平移：已接受版的每個日期與時間（含分組支線）平移，成為新的接受版，確認重置，待審提案變為 `stale`。總長仍最多 90 天，其餘日期驗證同建立旅程。**時區**：沒有接受版時直接改；有接受版時保留牆上時間（10:00 仍是 10:00），重算每個時間的 UTC offset，同樣成為新版本。日期與時區可同時改，只產生一個新版本。Discord 的版本卡由使用者在提案卡上按 Confirm version 才貼，伺服器不會自動宣告新版本。第三波多一個欄位 `applyPolicy: "anyone" 或 "organizer"`，只有組織者能改，其他人送（即使同時送別的欄位）回 403 `ORGANIZER_ONLY`，一個欄位都不改 |
| `transfer_organizer` | `memberId` | B，組織者 | 200 `TripView` | 第三波已實作。目標須是現任成員且不是自己（404 `NOT_FOUND`／422 `INVALID_INPUT`）；非組織者 403 `ORGANIZER_ONLY` |
| `leave_trip` | 無 | B，任何成員（不需頻道讀取權） | 200 `TripExit`（`{tripId, exit:"left"}`） | 第三波已實作。組織者在還有別人時 409 `ORGANIZER_MUST_TRANSFER`；唯一成員 409 `LAST_MEMBER`（改用封存或刪除）。已封存的旅程也能離開 |
| `remove_member` | `memberId` | B，組織者 | 200 `TripView` | 第三波已實作。目標不是成員 404 `NOT_FOUND`，目標是自己 422 `INVALID_INPUT`。同時換掉邀請 token |
| `rotate_invite` | 無 | B，組織者 | 200 `TripView`（新 token 在 `trip.inviteToken`） | 第三波已實作。舊連結立即失效 |
| `archive_trip`／`unarchive_trip` | 無 | B，組織者 | 200 `TripView` | 第三波已實作。封存後唯讀、釋放 Discord 頻道；還原時頻道已被別的旅程占用回 409 `CHANNEL_ALREADY_BOUND` |
| `delete_trip` | `confirmName`（須與旅程名稱完全相同） | B，組織者 | 200 `TripExit`（`{tripId, exit:"deleted"}`） | 第三波已實作。名稱不符 422 `INVALID_INPUT`。刪除後同一把 key 重送得 404 |

`TripView.trip.firstDate` 等欄位就是這些命令的結果，沒有另外的版本號。伺服器要求每個 `commands` 請求帶 `Idempotency-Key`（1–200 個可見 ASCII 字元），缺少回 422 `INVALID_INPUT`；多餘欄位也回 422 `INVALID_INPUT`；一個請求的手動變更最多 64 筆。手動規劃必須已有接受版，否則工作以 `failed`、`INFEASIBLE` 結束。手動規劃的工作在同一個請求內結束，`GET /jobs/{j}` 只會看到 `succeeded` 或 `failed`。背景命令（`plan` 的 `draft`／`revise`、`answer`、`summarize`、`retry_import`）回 202，輪詢時會看到 `queued`、`running`，最後是 `succeeded`、`failed` 或 `cancelled`。工作與提案的 ID 是隨機 UUID，只有示範提案固定為 `p7`；本文的 `j7`、`p7` 是範例代稱。

來源 `sourceId`、候選 `candidateId`、地點供應商的 `placeId` 和行程站點 `stopId` 分開使用。同一地點的多則分享可以合併成一個候選，同一候選可以出現在不同站點。A 用這些 ID 連起原文、地點卡與行程，保留被移出行程的候選。

### 原型按鈕如何接到契約

| 入口 | 讀取與操作 |
|---|---|
| **AI Chat**（離線示範與連後端都可操作；連後端時需 `planner` 為真，否則停用並說明原因） | 生成首案送 `plan/draft`，修改接受版送 `plan/revise`。規劃 Day 2 下午時指定 `request.context.date` 和帶 UTC offset 的 `window.start/end`。A 保存 jobId。若結果是 `clarify`，點 B · Dadaocheng 送 `answer {jobId,optionId}`，也可回覆文字。若沿用已保存的摘要選項，在規劃請求的 context 傳 `selectedOption:{summaryId,pollId,optionId}`。這兩條路都可取得待審提案。Discord 投方向票另送 `edit_memory/vote_option`。 |
| **Map／Place details**（讀取、投票、筆記、`add_stop`、`exclude`、搜尋與補地點（`resolve`）都已接後端；搜尋需 `placeSearch`；App 尚未送 `add_place`） | Map 依座標畫點，用 place.city 與候選標籤篩選。Place details 讀地址、來源及成員反應。四種票依序對應 `heart/check/minus/cross`。筆記用 `edit_memory/set_candidate_note`（`candidateId,text`，傳 null 清除本人筆記）。點 Day 1／2／3 後選時段，以 `plan/manual` 加入 `add_stop`，預覽通過才寫入該日。移除一站用 `remove_stop`，略過整個候選用 `edit_memory/exclude`。 |
| **Trip／Transport**（時間表、差異、Apply／Keep original、Confirm、Transport 的路線與 `choose_route` 都已接後端；路線需 `routes`） | 用 `accepted.itinerary.days` 畫時間表、分組與會合點，從未排入且未排除的候選顯示 Drafts。點交通段帶入該版本與首尾 stop ID，按 Use 送 `plan/manual` 的 `choose_route`。提案畫面用 `proposal.preview/differences/warnings`。Apply 與 Keep original 分別對應 `decide/apply`、`decide/reject`。 |
| **Manage／Trip memory**（Manage、日曆匯出、Pause 與 Resume collecting、Invite 連結、Re-analyze、`resolve` 都已接後端；Re-analyze 需 `imports`，Invite 需公開 HTTPS 伺服器） | Manage 從 `trip` 讀名稱、日期、時區、`creatorId`、`details`（城市、住宿、航班、步調）和 B 從 Discord 取得的 `channelName`（缺值時顯示 `channelId`），從 `members` 顯示成員。缺少選填資料時顯示未提供。M3 核心提供唯讀資料、分享加入連結與匯出 .ics。Trip memory 以 `memory.sources[].importState` 顯示匯入進度、結果與失敗原因，再依 `candidate.sourceIds` 找到地點。Re-analyze 用 `retry_import`，Needs details 用搜尋 → `edit_memory/resolve`。 |
| **Discord · Scope、Place card、Clarify**（已實作，僅以假 Discord 測試） | Scope 的選擇送 `collect`。獲准分享完成後，Place card 以 `edit_memory/vote` 記錄實際按鈕者。Clarify 的 Add place 用搜尋與 `resolve` 綁回原候選，Not this time 用 `exclude`。 |
| **Discord · Summary & options、Generate、Change proposal、Confirm & finish**（四組卡片都已實作，僅以假 Discord 測試） | `summarize` 產生摘要卡，Memory only 停在已存的摘要。Generate plan 和 Edit 經 `plan` 產生提案。Open in app 打開旅程或該提案。變更卡呼叫 `decide`，版本卡呼叫 `confirm/unconfirm`。Save & finish 先顯示保存內容，成員確認後送 `pause`。 |

旅程的三種 POST（建立、加入、commands）各帶 `Idempotency-Key`，例如一次點擊產生的 UUID。Bot 使用 Discord interaction ID（`review-adapter.ts` 只接受 1–20 位數字的 ID）。同步 commands 以（旅程、操作者、key）為範圍，保存正規化後的命令與回應；背景命令由工作佇列以同一範圍去重。完全相同的重試（欄位順序不論）回原先結果或同一個 job ID，用相同 key 送不同內容回 409 `KEY_REUSED`。失敗的請求不保存回應。建立旅程與加入旅程也以（操作者、key）去重：同 key 同內容回第一次的結果，建立時同 key 不同內容回 409 `KEY_REUSED`。登入交換與登出各用上方的憑證規則。A 在旅程畫面開啟時每 8 秒短輪詢，App 回到前景時重讀快照，以伺服器回傳的版本為準；收到 401 或 403 時停止並顯示重試。

### 錯誤與狀態

| 情況 | 回應 | 呼叫端行為 |
|---|---|---|
| 尚未登入、session 過期或已撤銷／無權存取旅程 | 401 `UNAUTHENTICATED`／403 `FORBIDDEN` | 401 清除失效憑證，保存原畫面目的地並顯示登入入口。403 說明所需頻道權限 |
| 旅程中的物件不存在 | 404 `NOT_FOUND` | 重新載入旅程 |
| 格式或參照錯誤 | 422 `INVALID_INPUT`（body 不是 JSON 時回 400 `INVALID_INPUT`） | 顯示原因，讓使用者修改 |
| 還沒開始收集（`collection` 為 `inactive`；已暫停不算）就要求 `summarize` | 409 `INVALID_INPUT` | 先在 #18 開啟收集，再要求摘要 |
| 已知不可行的行程 | 手動與模型規劃：工作 `failed` 並帶 `INFEASIBLE` 與具體衝突（HTTP 仍為 202 與 200）。沒有可修改的行程時 `revise` 也以此結束。手動修改另帶 `error.details.issues`（`StopIssue[]`：`code`、`message`、`stopId`、`otherStopId`、`date`），列出找到的每一個問題而不只是第一個，`message` 已寫出站名與時間 | 顯示原因；用 `stopId` 與 `date` 標在對應的列上 |
| 要還原的版本，其日期已不在旅程內（旅程被平移或縮短）或時區不同 | 409 `TRIP_DATES_CHANGED`，訊息列出日期 | 說明該版不能還原；改用目前的版本編輯 |
| 命令、手動變更或編輯在此伺服器沒有提供：未設定對應的模型或地圖金鑰、沒有 Routes 的 `choose_route`、不認得的手動變更種類 | 422 `UNSUPPORTED_COMMAND`（`GET /capabilities` 會預先告知） | 隱藏或停用該操作 |
| Discord 登入未設定／登入發起過於頻繁 | 503 `AUTH_NOT_CONFIGURED`／429 `RATE_LIMITED`（帶 `Retry-After`） | 顯示伺服器尚未設定登入，改用離線示範／稍後重試 |
| 頻道已有旅程／無法查證頻道權限 | 409 `CHANNEL_ALREADY_BOUND`／503 `CHANNEL_CHECK_UNAVAILABLE`（沒有 `DISCORD_BOT_TOKEN` 或 Discord 沒回應） | 改用該頻道已綁的旅程／稍後重試 |
| 非組織者做組織者才能做的事（移除成員、換邀請、改套用政策、封存、還原封存、刪除、轉讓），或在 `applyPolicy=organizer` 下套用／保留原案 | 403 `ORGANIZER_ONLY` | 隱藏或停用該按鈕，說明只有組織者能做 |
| 旅程已封存，要求任何寫入（計畫、記憶、收集、確認、決定、`update_trip`、換邀請、移除、轉讓），或加入 | 409 `TRIP_ARCHIVED` | 顯示唯讀並讓組織者從封存還原；`unarchive_trip`、`delete_trip`、`leave_trip` 仍可用 |
| 加入時沒有帶目前的邀請 token | 403 `INVITE_INVALID` | 說明連結已失效，請組織者提供新連結 |
| 組織者要離開但還有別人／唯一成員要離開 | 409 `ORGANIZER_MUST_TRANSFER`／409 `LAST_MEMBER` | 先轉讓組織者／改用封存或刪除 |
| 伺服器內部錯誤 | 500 `INTERNAL` | 顯示重試 |
| 基準過期／提案已結案／key 重用 | 409 `STALE_BASE`／`ALREADY_DECIDED`／`KEY_REUSED` | 取回最新快照，重新預覽後再操作 |
| 縮短旅程日期時，被移除的日子還有站點（已接受版或待審提案） | 409 `TRIP_DAYS_IN_USE`，訊息列出日期 | 先移除那幾天的站點，或保留這些日期 |
| 匯入已完成或已超出本次收集範圍 | 409 `IMPORT_NOT_RETRYABLE` | 重新讀取該筆 Import log。失去旅程或頻道讀取權仍回 403 |
| 外部模型或地圖服務失敗（含 OpenRouter 回應不符結構且已修復重試過） | 已受理的 job 進入 `failed`，附 `UPSTREAM_UNAVAILABLE` 與原因 | 顯示重試。單站缺少營業時間、交通估計則以 warning 或 null 呈現。同步的地點搜尋與 `/routes` 失敗時回 502 `UPSTREAM_UNAVAILABLE` |
| 媒體無法取用（空檔、不支援的容器、無語音、未設定轉錄） | 匯入工作以 `failed`、`MEDIA_UNAVAILABLE` 結束，`Source.importState` 為 `failed` 並附原因，不是 `UPSTREAM_UNAVAILABLE`。貼文另有文字或分享連結時，音訊失敗不使整筆失敗 | 該分享標為失敗並顯示原因 |

錯誤 body 格式為 `{"error":{"code":"STALE_BASE","message":"Refresh this trip and review the new version.","current":{"planVersion":2,"memoryRevision":4}}}`。若 job 開始後才發現資料已變動，查詢 job 仍回 HTTP 200，body 的 `status` 為 `failed`，`error.code` 同樣為 `STALE_BASE`。背景 job 輪詢時可回 `queued` 或 `running`，停止收集而取消的匯入工作回 `cancelled`。這些狀態、job 開始後才發現的 `STALE_BASE` 與 `IMPORT_NOT_RETRYABLE` 都已實作（模型工作僅以重播測試）；手動規劃在同一個請求內結束。契約的 `ApiErrorCode` 列出伺服器會送出的 24 個錯誤碼（第三波加 `ORGANIZER_ONLY`、`TRIP_ARCHIVED`、`INVITE_INVALID`、`ORGANIZER_MUST_TRANSFER`、`LAST_MEMBER`）。手動修改被拒時 body 多一個 `details`：`{"error":{"code":"INFEASIBLE","message":"…","details":{"issues":[{"code":"OVERLAP","message":"Longshan 13:00–14:00 starts before Lunch 12:15–13:15 ends.","stopId":"s9","otherStopId":"sLunch","date":"2026-11-22"}]}}}`（`details` 只出現在這種拒絕，其他錯誤不帶）。

### 手動修改、版本與分類（第二波，後端）

以下都走 `POST /trips/{t}/commands`，要 `Idempotency-Key`、成員身分與頻道讀取權，和其他命令一樣；回 202 `JobRef`，`GET /jobs/{j}` 讀結果。

| 項目 | 行為 |
|---|---|
| **`move_stop { stopId, toDate, start, end }`** | 一個提案內把一個全員站點從原本那天搬到另一天：從原日移除（連同它的交通段，與 `remove_stop` 一樣不替鄰站補直達段），在目標日依時間插入。站點 ID 與來源保持不變，差異行寫 `Day 1 · Move Tamsui Old Street from Day 2, 14:00–15:15`。拒絕（`INFEASIBLE`，帶 `details.issues`）：分組處與會合站（`PROTECTED_STOP`）、某一組支線上的站（也是 `PROTECTED_STOP`，該站只屬於那幾位成員，請移除後重加）、不在旅程內的日期（`OUTSIDE_TRIP`）、同一天（`NO_CHANGE`，請用 `retime`）、不存在的站（`UNKNOWN_STOP`）、與目標日既有站點重疊（`OVERLAP`） |
| **`split_day`** | `{ date, afterStopId, branches: SplitBranchDraft[], meeting: {stopId} 或 {candidateId,start,end} }`。從當天某個全員站點之後分成兩組，每組有成員與自己的站點（已解析的候選與時間）；`meeting` 是緊接在分開站點之後的既有全員站點，或新增一個。伺服器產生站點 ID 與每組的 `legs`（分開站 → 各站 → 會合站，時間未知），產生與規劃器相同的 `Day.split`，並把全員線上「分開站 → 會合站」的直達段拿掉。驗證：每位成員剛好在一組（`MEMBER_UNASSIGNED`／`MEMBER_IN_BOTH_GROUPS`／`NOT_A_MEMBER`）、兩組都要有人、至少一組有站點、組數：少於兩組 `TOO_FEW_GROUPS`，**多於兩組 `TOO_MANY_GROUPS`（`Day.split.branches` 的型別固定兩組，契約不動）**、各組站點時間遞增且不重疊、不早於分開站結束（`OVERLAP`）、會合站不早於任何一組的最後一站（`PAST_MEETUP`）、當天已分組（`ALREADY_SPLIT`，先取消）。檢查與規劃器共用 `review/manual.ts` 的 `dayIssues` |
| **`split`** | 契約原有的種類，現在可用。`split: null` 取消當天的分組：支線站點從行程移除（候選仍在清單裡），會合站留在全員線上，補回分開站到會合站的直達段（時間未知）；當天沒有分組時 `NO_CHANGE`。`split: Day['split']`（完整結構、用戶端自選站點 ID）也接受，檢查同 `split_day`，伺服器重建 `legs` 與 `sourceIds`；一個請求可先 `split: null` 再送新的 `split` 重新分組。因此不另設 `unsplit` |
| **`reorder`** | 早已實作，指令解析器本來就接受（`reorder.test.ts` 有經 HTTP 的測試）。App 尚未送出 |
| **逐站的錯誤細節** | 不可行的手動修改，job 的 `error` 是 `INFEASIBLE`，`message` 已寫出站名與時間，並帶 `details.issues: StopIssue[]`：`code`、`message`、`stopId`（出問題的站，兩站衝突時是較晚的那站）、`otherStopId`、`date`。一次列出找到的所有問題。`code`：`OVERLAP`、`ENDS_BEFORE_START`、`OUTSIDE_DAY`、`DEPARTURE_OUTSIDE_DAY`、`PAST_MEETUP`、`TRAVEL_TIME`（交通時間不夠，已知分鐘數時）、`BAD_SPLIT`、`BAD_LEG`、`UNKNOWN_STOP`、`UNKNOWN_DAY`、`OUTSIDE_TRIP`、`UNRESOLVED_PLACE`、`PROTECTED_STOP`、`NOT_A_MEMBER`、`MEMBER_IN_BOTH_GROUPS`、`MEMBER_UNASSIGNED`、`TOO_FEW_GROUPS`、`TOO_MANY_GROUPS`、`ALREADY_SPLIT`、`NO_CHANGE`。App 用 `stopId` 找到列。規劃器的檢查不變（仍用自己的訊息） |
| **營業時間警告** | 有 Places 金鑰時，手動修改只查「新增或移動的站點」的營業時間（和規劃器一樣只對動過的站）：整天休息 → `PLACE_CLOSED`，不在營業時間內 → `OUTSIDE_HOURS`，查了但沒有資料 → `HOURS_UNKNOWN`（規劃器同一個代碼），都是提案的 `warnings`，帶 `stopId`（對應 `preview` 裡那一站，含支線上的站）與 `date`，**不拒絕**。查詢失敗當作未知，同規劃器。Google 只回今天起七天內的營業時間，所以超出這個範圍的日子不查詢、也不警告（省下一次 Enterprise 等級的 Place Details 呼叫）。查詢在交易之外先做（網路呼叫），同一個 key 重送讀回第一次的結果、不再查。編輯舊提案（`replacesProposalId`）時，舊提案裡仍存在的非營業時間警告保留，營業時間警告重算。沒有金鑰就沒有營業時間檢查 |
| **差異行的寫法** | 規劃器與手動提案相同，用旅程第幾天與旅程當地的時鐘，不出現日期或 ISO 時間：`Day 3 departure 08:30 → 11:00`、`Day 2 · Add Bopiliao Historic Block 14:10–14:50`、`Day 3 · Change Longshan Temple 13:00–14:00 → 13:05–14:05`、`Day 3 · Remove Chiang Kai-shek Memorial Hall`、`Day 1 · Move …`、`Day 2 · Reorder: A → B → C`、`Day 3 · Use rail (22 min) from A to B`、`Day 2 · Split after Tamsui Old Street: Mia + Alex \| Ben + Yuki; meet at Taipei Main Station 16:00`、`Day 2 · Merge the groups back into one`、`Restore version 1`（`review/describe.ts`）。Discord 卡片直接沿用 |
| **版本歷史** | `GET /versions`（`VersionSummary[]`，新到舊）與 `GET /versions/{n}`（`AcceptedPlan`），見讀取表。資料表 `review_versions` 增加 `accepted_at`、`accepted_by`、`differences` 三欄（migration `review-version-meta-v1`）。套用提案與 `update_trip` 造成新版本時寫入。 |
| **`restore_version { version }`** | 新的手動變更種類，必須是該請求唯一的變更（否則 422 `INVALID_INPUT`）。建立一般的待審提案：`preview` 是舊版的行程，基準是目前版本與記憶，差異行第一行是 `Restore version N`；之後 Apply 照常成為新版本（舊版不被改動，歷史只增不減）。**跨日期變更的決定：拒絕，不依位置平移。** 舊版的每一天都必須仍是旅程的日期（旅程變長時舊版仍適用，新增的日子是空的），且時區的 UTC offset 要與現在相同；否則 409 `TRIP_DATES_CHANGED`，訊息列出不在旅程內的日期。理由：平移會把行程搬到另一組日期，成員很難預期，而且旅程被平移時 `update_trip` 已經把「目前版」一併搬過去，要的話從目前版編輯即可。其他拒絕：版本不存在 404 `NOT_FOUND`、就是目前這一版或與目前相同（`INFEASIBLE`，`NO_CHANGE`）、舊版用到的地點現在已不在清單（被排除，`UNRESOLVED_PLACE`，先 `restore` 該地點）。 |
| **誰確認了** | 不需新欄位：`TripView.accepted.confirmedBy` 是成員 ID，與 `TripView.members` 對照就得到已確認與未確認的名字；每個歷史版本的 `confirmedBy` 也在 `VersionSummary` 與 `AcceptedPlan` 裡。Bot 提醒不在範圍內 |
| **地點類別** | Places 搜尋的欄位遮罩加上 `places.primaryType,places.types`，`Place` 多兩個選填欄位 `primaryType`、`types`。這兩個欄位和 `displayName`、`formattedAddress`、`addressComponents`、`location` 一樣屬於 Text Search **Pro** 等級，所以搜尋費用等級不變（營業時間、評分等 Enterprise 欄位仍只在 `facts` 查詢才要）。`resolve`、`add_place` 與匯入把地點接到沒有標籤的候選時，用對照表設標籤：餐飲類（restaurant、cafe、bakery、bar、food、各種 `*_restaurant`、night_market）→ `Food`；tourist_attraction、museum、park、temple、shrine、church、historical_landmark、zoo、aquarium、art_gallery 等 → `Sights`；train_station、subway_station、transit_station、bus_station、airport 等 → `Transit`；lodging、hotel 等 → `Stay`；shopping_mall、market、store 等 → `Shopping`；其餘不設。先看 `primaryType`，再依 `types` 順序；夜市（名稱含 Night Market 或「夜市」）一律 `Food`。App 的 `categoryOf` 認得 Food、Shopping、Sights、Stay；`Transit` 顯示為灰色的「Transit」標籤。已有標籤（模型或手動）不動；匯入的佔位標籤 `shared-post` 不算類別，類別標籤接在它後面。程式在 `places/categories.ts` |
| **規劃範圍** | `planner/time.ts` 的 `tripDates` 原本最多 31 天，90 天的旅程會被截掉後面的日子。現在涵蓋整趟，上限就是建立與 `update_trip` 允許的 90 天（`maxTripDays`）。營業時間查詢改成逐日（先排前面的日子），每次規劃最多 60 筆，所以很長的旅程是後面的日子不查 |
| **範例資料** | `fixtures/trip-view.json` 的候選現在直接帶標籤與成員投票（離線示範原本在 `demo.ts` 補的那些，已移除），地點的 `city` 與 `trip.details.cities` 改成 `Taipei City`／`New Taipei City`，與伺服器對台灣城市的命名一致，臨場加入的地點不會多出第二個「Taipei」篩選 |


### 角色、邀請、離開、封存與共用聊天（第三波，後端）

以下都走既有的路徑：寫入是 `POST /trips/{t}/commands`（`Idempotency-Key`、成員身分與頻道讀取權，另加下列角色檢查），讀取是成員限定的 GET。契約的改動全部是新增（選填欄位、新命令種類、新錯誤碼）。資料庫新增兩個 migration：`trip-invites-v1`（表 `trip_invites`）與 `chat-v1`（表 `chat_entries`）；其餘資料都放在既有的旅程快照裡。

| 項目 | 行為與決定 |
|---|---|
| **角色** | 旅程快照存 `trip.organizerId`；沒有這個欄位的舊旅程（含示範旅程）以 `creatorId` 為組織者，所以不需要資料轉換。建立旅程的人一開始是組織者，`transfer_organizer` 把角色交給另一位現任成員（`creatorId` 是歷史，不變）。伺服器每次回傳 `TripView` 時才算出每位成員的 `role`（`organizer` 或 `member`），所以不會存成兩份。`Me`（`/me`）沒有 `role`。**只有組織者**能：`remove_member`、`rotate_invite`、`update_trip` 的 `applyPolicy`、`archive_trip`、`unarchive_trip`、`delete_trip`、`transfer_organizer`。其他成員做這些回 403 `ORGANIZER_ONLY`（`update_trip` 若同時送別的欄位，整個請求被拒，不會只改一半）。其餘一切（投票、筆記、確認、規劃、`update_trip` 的名稱與日期）維持任何成員都能做 |
| **離開與移除** | `leave_trip`（本人）與 `remove_member`（組織者）都把該人從 `members` 拿掉，旅程立刻從他的 `GET /trips` 消失，所有旅程路由與命令對他回 403 `FORBIDDEN`（旅程不存在回 404）。**登入 session 不受影響**，他其他的旅程照常使用。`leave_trip` 不需要頻道讀取權（失去頻道的人正是需要離開的人）。**留下的資料**：他的票、投票、方向票、筆記、訊息來源與分組支線上的 `memberIds` 全部保留原 ID；`TripView.formerMembers`（`{id,name}[]`，沒有人離開時不存在）保留名字，App 查 ID 時先找 `members`，找不到再找 `formerMembers`，顯示成「Ben（已離開）」之類的淺色樣式；兩邊都找不到才退回顯示 ID。**會撤回的資料**：他從目前接受版的 `confirmedBy` 移除（所以分母變少，確認進度重算）；歷史版本的 `confirmedBy` 不動。他排在 `Day.split.branches` 的支線仍保留 ID：App 把該組照常畫出並把他標成已離開，要不要改分組由成員用 `split_day`／`split` 決定，伺服器不自動重排。規劃器與手動修改的檢查把 `formerMembers` 當作那一天分組裡合法的人，所以不會因為有人離開就拒絕修改那一天；給模型的輸入在有人離開時多一個 `formerMembers`，提示詞要它保留現有分組、不把他們放進新分組（新的 `split_day` 仍只能用現任成員）。**規則**：組織者離開前必須先 `transfer_organizer`（409 `ORGANIZER_MUST_TRANSFER`）；唯一的成員不能離開（409 `LAST_MEMBER`，請改封存或刪除，這樣不會留下沒有任何人能操作的旅程）；組織者不能移除自己（422，改用 `leave_trip`）。`leave_trip` 與 `delete_trip` 的回應是 `TripExit`，不是 `TripView`。重送同一把 key：離開後得 403，刪除後得 404（旅程或成員資格已不存在，重新讀 `GET /trips` 即可） |
| **邀請連結** | 每趟旅程一個隨機 token（16 位元組 base64url，22 個字元），存在獨立的 `trip_invites` 表，**不進旅程快照**，因此不會出現在旅程清單、頻道查詢或 Discord 的資料裡。**以明文存**：成員必須能再次看到連結（Manage → Invite），雜湊就沒有用；它的力量也有限（持有者還要讀得到該 Discord 頻道才能加入），而且組織者隨時能換。比對用固定時間比較。`TripView.trip.inviteToken` 只給成員。舊旅程第一次被讀取時才補發 token。`rotate_invite` 換新 token，舊連結立即失效；已是成員的人拿舊連結加入仍回成功（不需要 token）。**`remove_member` 會自動換 token**，被移除的人手上的舊連結因此不能讓他回來；離開的人沒有被換掉，目前有效的連結仍可讓他回來（舊的 key 也不會擋，要看 token 與頻道權限）。產品尚未部署，**沒有 token 的舊連結（`?join=1` 後面沒有 `invite=`）不再能加入**，App 會收到 403 `INVITE_INVALID` 並說明連結已失效。**連結格式**：網頁／分享連結 `{伺服器網址}/trips/{t}?join=1&invite={token}`，App 深層連結 `waymark://trips/{t}?join=1&invite={token}`，加入 API `POST /api/v1/trips/{t}/join`（body `{"invite":"{token}"}` 或 `?invite={token}`）。連結頁只在 token 符合 `^[A-Za-z0-9_-]{16,64}$` 時才把它寫進連結。Discord 的卡片按鈕只連到 `/trips/{t}` 與提案，從不放 token（卡片是公開訊息）；非成員點按鈕得到「Not a Waymark member」並被告知向組織者要邀請連結 |
| **套用政策** | `trip.applyPolicy`：`anyone`（預設）或 `organizer`，由組織者用 `update_trip` 設定。`organizer` 時，`decide` 的 `apply` **和** `reject`（Keep original）都只有組織者能做，其他人回 403 `ORGANIZER_ONLY` 且提案維持待審。理由：能駁回的人也能讓旅程卡住；成員仍可確認版本、投票、提案與在聊天或 Discord 討論。兩個入口共用同一個檢查，所以 Discord 的 Apply／Keep original 按鈕被非組織者按到時，回覆「Only the organizer can do this」並說明原因；待審的 #20 卡片在此政策下的頁尾多一句 `Only the organizer can apply` |
| **封存與還原** | `archive_trip`（組織者；已封存時不變）：旅程唯讀、停止收集（`active` 變 `paused`，進行中的匯入來源標為 `cancelled`）、該旅程所有排隊或執行中的工作取消（`queue.cancelTrip`）、待審提案全部標為 `stale`、**Discord 頻道釋放**（`trips.channel_id` 改成不可能是頻道 ID 的 `archived:{tripId}`，快照仍存真正的 `trip.channelId`，讀取權檢查用它），同一個頻道可建立新旅程，`GET /channels/{c}` 的 `hasTrip` 為 false，Bot 立即不再收集（找不到綁定）。唯讀的意思：除 `unarchive_trip`、`archive_trip`、`delete_trip`、`leave_trip` 外，所有寫入（含背景命令與手動規劃、確認、決定、`update_trip`、換邀請、移除、轉讓）回 409 `TRIP_ARCHIVED`，加入也一樣；讀取照常。`unarchive_trip`：頻道已被別的旅程占用時回 409 `CHANNEL_ALREADY_BOUND`（訊息說明要先封存或刪除那一趟），否則重新綁定；收集狀態維持 `paused`（`inactive` 維持原樣），由組織者再用 `collect` 恢復。`GET /trips` 把已封存的排最後並帶 `archived: true`。被取消的工作會在聊天紀錄留下 `cancelled` 的狀態列 |
| **刪除** | `delete_trip { confirmName }`（組織者）：`confirmName` 去掉頭尾空白後須與旅程名稱**完全相同**（區分大小寫），否則 422 `INVALID_INPUT` 且什麼都不動。在同一個交易內取消工作並硬刪除：旅程快照（含記憶、收集到的訊息文字、提案與版本）、`review_proposals`、`review_versions`、`review_operations`、`review_jobs`、`trip_operations`、`memory_collections`、`memory_sources`（含媒體與逐字稿）、`memory_places`、`route_options`、`job_queue`、`provider_attempts`、`trip_invites`、`chat_entries`、示範旅程記號，以及 Discord 的 `discord_cards`、`discord_reviews`、`discord_dialogs` 與該旅程工作的 `discord_job_posts`（這些表只有 Bot 連線過才存在，沒有就略過）。**用量資料也刪除而不是匿名保留**：它按旅程記錄，刪掉才符合「刪除一切」，成本以供應商自己的帳單為準。Discord 頻道釋放。之後所有旅程路由回 404（對前成員也是）；刪除之後才結束的工作不會把聊天紀錄寫回來 |
| **共用 AI 聊天** | 每趟旅程一份紀錄，所有成員看到同一份，`GET /trips/{t}/chat`（見讀取表）。伺服器在原本處理 `plan` 與 `answer` 的地方寫入，條目只新增、不修改，`id` 是該旅程內遞增的十進位整數字串（用 `Number(id)` 比較），每筆有 `at`。`TripView.chatRevision` 是最新的 id（空的是 0），App 每 8 秒的輪詢發現它變大才去取新條目。**條目種類**（契約 `ChatEntry`）：`message`（成員的訊息，`memberId`、`text`、可帶 `context` 的日期與時段、`answers` 指向被回答的 clarify 工作；沒有 `instruction` 的 `draft` 記為「Plan the whole trip.」）、`pick`（成員選了 clarify 選項或已存方向票的選項，帶 `optionId` 與 `label`）、`clarify`（AI 的問題與選項，`options` 有值就是 A/B/C 選擇）、`proposal`（AI 的結果，帶 `proposalId`，狀態另查提案）、`status`（進度列：受理時寫 `working` 與 App 顯示的四行步驟 `Read N messages`／`Match N places`／`Build N-day plan` 或 `Plan Day N` 或 `Update the plan`／`Check hours & travel time`；沒有結果就結束時寫 `failed`（帶 `error.code`、`message`）或 `cancelled`）。同一輪的條目共用 `jobId`；一個 `working` 之後沒有同 `jobId` 的後續條目，就表示還在跑。要記錄的是 `plan`（`draft`、`revise`）與 `answer`，Discord 來源的請求也寫；`plan` 的 `manual`、摘要與匯入不寫。`message` 與 `clarify` 的文字最多 2000 字，選項最多 8 個、標籤 200 字，錯誤訊息 500 字，超過就截斷並加「…」；每趟旅程最多保留最新的 2000 筆。成功結果與條目在同一個交易寫入，失敗與取消由工作結束事件寫入。批准、保留原案這類決定不另寫條目（提案狀態查 `GET /proposals/{p}`，這是已知的後續項目） |
| **Discord 一致性** | 被移除或離開的人：Bot 先解析點擊者，該頻道有旅程而他不是成員，所以回「Not a Waymark member」，內容改為向組織者要邀請連結；提及 Bot 的訊息仍然靜默略過。旅程封存後頻道沒有旅程，提及會得到「Create this trip in the app first」，舊卡片被按時，卡片轉接器在頻道比對失敗時多查一次旅程，回一句原因：封存是 409 `TRIP_ARCHIVED`（「This trip was archived…」）、已刪除是 404（「This trip was deleted…」）、已不是成員是 403（「You are no longer a member of this trip.」），經由既有的錯誤私訊路徑（`buildErrorNote`）送出，不執行任何動作。收集與重新分析類寫入由伺服器的封存檢查擋下，所以兩個入口一致 |

**資料表與 migration。** `trip-invites-v1`：`trip_invites(trip_id PRIMARY KEY, token, rotated_at)`。`chat-v1`：`chat_entries(trip_id, seq, at, payload JSON, PRIMARY KEY(trip_id, seq))`。`TripInfo` 新增選填欄位 `organizerId`、`applyPolicy`、`archived`、`inviteToken`；`Member.role`、`TripView.formerMembers`、`TripView.chatRevision` 同為選填；`SyncCommand` 加五種命令，新的 `ExitCommand`／`TripExit` 給 `leave_trip` 與 `delete_trip`；`TripPort.join` 多一個選填的 `invite`；`ChatEntry`、`ChatPage` 是新型別。範例資料 `fixtures/trip-view.json` 加上 `role`、`trip.organizerId`、`trip.applyPolicy`（讀取時伺服器仍會重算）。

## 3. 後端模組怎麼接

| 介面與負責人 | 呼叫者 | 輸入、輸出與責任 |
|---|---|---|
| `TripPort` · B | A 的 HTTP client、B 的 Discord adapter | 驗證 actor、旅程與權限。以 `forChannel` 找旅程、`onMessage` 收獲准分享、`run` 接成員操作，回傳 `TripView` 或 `JobRef`。保存 Discord 卡片的 channel/message ID 與對應的候選、提案或版本。App 或 Bot 寫入成功後，B 用已提交的狀態更新原卡片，Discord 暫時失敗時重試。現況：`trip/service.ts` 的 `LocalTripPort` 實作 `list`、`forChannel`、`create`、`join`、`view`、`proposal`、`job`、`calendar`、`run` 與 `acceptedVersion`，`onMessage`、`searchPlaces` 來自記憶模組，`routeOptions` 走 `routes/service.ts`。Bot 用 `discord/server-ports.ts` 包一層，每次點擊都重查頻道讀取權，失去權限回 403 且不寫入。 |
| `MemoryPort`、`TranscriptionPort`、`ModelPort` · C | B 提供來源、C 擷取與整理、D 讀地點事實與呼叫模型 | `ingest` 接已核可的來源和媒體，必要時轉錄可取得的音訊。`snapshot` 回傳同一個 revision 的候選、偏好、來源與摘要。`searchPlaces`、`facts` 回地點及營業區間。`ModelPort` 的實作是呼叫 OpenRouter 的 adapter（見下方「模型呼叫與費用」）。C 和 D 各自驗證模型 JSON 與來源 ID。現況：`model/` 的 OpenRouter 與 Whisper 相容 adapter、`places/` 的 `searchPlaces`／`facts` 由 `memory/adapters.ts` 在環境變數齊備時接線（僅以重播驗證）。`memory/` 以函式和 `MemoryService`（`register`、`ingestMessage`、`searchPlaces`、`canSearch`）提供 `ingest`、`edit`、`summarize`，沒有 `MemoryPort` 形狀的整體物件；規劃預設直接讀旅程保存的記憶當作 `snapshot`。Anthropic adapter 保留，沒有接線。 |
| `PlannerPort`、`RoutesPort` · D | B 的規劃工作、D 的 Planner | 固定 `GenerationInput` 的旅程、記憶、接受版本、請求及補答。首案回 `drafted`，修改回有型別的 `patch`，缺資訊可回 `clarify` 與附來源的選項。比較路線時傳地點、出發時間、可接受的交通方式。現況：`planner/` 以 `plan.draft`、`plan.revise`、`answer` 三個工作處理器實作（僅以重播驗證），沒有獨立的 `PlannerPort` 物件；`routes/` 提供 `RoutesPort` 與 `/routes`。 |
| `ReviewPort` · D | B 的工作佇列與同步操作 | `propose` 計算預覽及與接受版的差異。`decide` 接受或拒絕指定提案，`setConfirmation` 寫入實際操作者對該版本的意見，`calendar` 匯出指定接受版本。現況：這些行為以函式存在於 `review/service.ts`、`manual.ts`、`manual-jobs.ts`、`calendar.ts`，簽名以資料庫連線為參數，尚未包成 `ReviewPort`；模型規劃的提案由 `planner/handlers.ts` 直接寫入，並用同一套差異計算（`manual-differences.ts`）。 |

**收集與 Import log。** B 在呼叫 C 之前保存來源和工作狀態，故模型失敗仍查得到原分享。未啟用、已暫停、超出範圍的頻道訊息不排入工作。C 合併同一地點的來源，保留人工修正。私人影片或模糊名稱可留下待補資料的候選。B 在 `Source.importState` 提供這筆分享最近一次匯入的 job ID 與狀態。成功可為 imported 或 needs_details，失敗附 reason，因暫停而取消則為 cancelled。重試須是該旅程有權讀取、仍在本次收集範圍內的失敗分享。B 載入原本的媒體，並讓同一來源只執行一個重試工作。暫停後取消舊工作，每次恢復增加 epoch，C 在寫入時再比對 epoch 與狀態。只有影響規劃的記憶變更才增加 revision。**現況：** 已照此實作。`resolve`、`exclude`、`add_place`、`preference`、`edit_note` 與影響規劃的匯入結果增加 revision，並使基準不符的待審提案變為 `stale`；`vote`、`set_candidate_note`、`vote_option` 不增加，待審提案仍可 Apply（測試 `a vote, a candidate note and a direction vote leave a pending proposal reviewable`、`votes and personal notes keep the revision, planning edits raise it`）。暫停取消舊工作，每次恢復增加 epoch，匯入在最後寫入時再比對 epoch（測試 `an answer that arrives after the epoch moved on is discarded`）。

**兩端的使用者輸入。** B 將手機的要求或補答記為 `origin=app`、`url=null`，作者取自 session。Bot 呼叫非同步 `run` 時可傳內部參數 `discordSource`，標為 `origin=discord` 並保留真實的 Discord 原文連結。外部 Reel 或貼文的網址另存 `sharedPost`。只有要匯入的分享才帶 `importState`。B 把來源 ID 放進規劃輸入，C、D 只使用該旅程獲准的來源。B 用同一操作 key 重試時，須取回原來源與原 job。

**Day 2 的方向選擇。** D 以指定日期、時間窗和既有候選產生選項，C 提供已知營業時間，未知為 null。使用者按選項後，B 依原 job 取回選項與來源，將選項放入 GenerationInput.answers 的 selectedOption。選項不存在回 422 INVALID_INPUT。若引用先前的方向票，則驗證 summary/poll/option 彼此隸屬。D 保留其他日期與時段，將結果送入同一個提案審閱流程。需要補地名時，用搜尋與 `resolve` 修正原候選，再從最新 revision 規劃。無法排入時段或分組後無法準時會合，回傳具體衝突供成員修正。

**摘要與路線。** `collect.scope` 決定可讀的訊息。`summarize.range` 選其中一段來整理。From reply 從被回覆訊息、From here 從指定訊息算起，All earlier 涵蓋已授權的歷史，截止於成員提出摘要要求時。C 保存時間範圍、訊息數、Decided／Undecided 及其來源，供兩端再次開啟。交通比較按指定版本、路段與出發時間查詢，保留每種方式可取得的步驟、時間、票價和轉乘。無方案回空陣列，缺資料的數值回 null。成員選用路線後仍可先預覽。

**接受、拒絕與確認。** B 維護 SQLite 連線與 migration runner，各人維護自己模組的資料表。網路請求在交易外執行。D 建提案和套用時都比對 `base.planVersion` 與 `base.memoryRevision`。Apply 在同一筆交易內檢查 pending、寫入新版、結束提案並記錄操作結果。Reject 只結束提案。每個新版本從零位成員確認開始。Edit 以 `replacesProposalId` 指向的預覽作起點，新提案存妥後將舊提案標為 stale，並相對於已接受版本列出完整差異。Save & finish 暫停收集後仍可重開同一版行程、查看來源與待確認者。

### 模型呼叫與費用（OpenRouter）

**決定（2026/11/29，擁有者）。** AI 經 OpenRouter 呼叫低價模型，取代對 Anthropic 的直接呼叫，涵蓋 extract、ground、summarize、draft、revise。OpenRouter 是 OpenAI 相容的 chat completions API，網址 `https://openrouter.ai/api/v1/chat/completions`。Google Places 與 Routes 不變。`ModelPort` 的契約不變，`model/` 已新增 OpenRouter adapter（`openrouter.ts`，僅以重播驗證），沿用 `provider.ts` 的 `ProviderError`、`observe` 與重播測試作法。Anthropic adapter 保留、有測試，但不再是目標路徑，也沒有接線。

| 項目 | 規格 |
|---|---|
| 模型 ID | 只由環境變數提供：`WAYMARK_MODEL_EXTRACTION` 給 extract、ground、summarize，`WAYMARK_MODEL_PLANNING` 給 draft、revise。程式與文件不寫死模型名（測試的 `fixtureModels` 只用於離線重播）。金鑰為 `OPENROUTER_API_KEY`，由後端注入 adapter 的 fetch，不進手機也不進回應 |
| 請求 | system 放指令，user 放文字與 `image_url`。`response_format` 用 `json_schema`（`strict: true`），並設 `provider.require_parameters: true`，只路由到支援該參數的端點。結構化輸出的支援因端點而異，選模型時需在 OpenRouter 的模型頁確認 |
| 每個回應都驗證 | adapter 只把內容解析成 `unknown`。C2 驗證 extract、ground、summarize，D1 驗證 draft、revise：先對 schema，再檢查所有來源、候選、站點 ID 都在輸入內，不得出現輸入以外的地點 |
| 有界修復 | 驗證失敗最多再呼叫一次，把驗證錯誤附在輸入後。暫時性失敗（逾時、429、5xx）最多重試一次。仍失敗就停止，工作以 `failed`、`UPSTREAM_UNAVAILABLE` 結束，附原因，且不寫入任何部分記憶或提案 |
| 用量與費用 | 每次呼叫經 `observe` 回報供應商、操作、要求與實際模型、耗時、HTTP 狀態與用量。用量欄位改成與供應商無關：輸入與輸出 token、快取 token、音訊秒數、`costUsd`（供應商有回報才填，否則留空，不推估）。每次呼叫寫成一筆（旅程、工作、操作、模型、用量、費用）。每趟旅程加總後與簡報的 US$2 估算比較，Places、Routes 與轉錄另列 |
| 現況 | `ProviderOperation.provider` 現為 `openrouter`、`anthropic`、`whisper`、`google_places`、`google_routes`，`Usage` 是中立格式。`usage/` 的 `provider_attempts` 表每次呼叫一筆（含修復與重試），`tripUsage(db, tripId)` 把 chat、轉錄、Places 與 Routes 分開加總（App 的路線查詢與規劃的交通時間都經同一個紀錄器寫入）；沒有 API 或畫面顯示。沒有任何真實呼叫，所以還沒有每趟成本的實測 |

**轉錄。** 維持獨立、可設定的 Whisper 相容端點，介面為 `TranscriptionPort`，與聊天模型分開設定。`createWhisperTranscription` 現在接受 `url` 與 `model`，網址預設為 OpenRouter 的 `https://openrouter.ai/api/v1/audio/transcriptions`（`OPENROUTER_TRANSCRIPTIONS_URL`），也可傳 `OPENAI_TRANSCRIPTIONS_URL`。伺服器以 `WAYMARK_TRANSCRIPTION_MODEL` 啟用，網址 `WAYMARK_TRANSCRIPTION_URL`，金鑰 `WAYMARK_TRANSCRIPTION_KEY`（網址為 OpenRouter 時可沿用 `OPENROUTER_API_KEY`）。OpenRouter 的官方 OpenAPI 文件（`openrouter.ai/openapi.yaml`）列有 `POST /api/v1/audio/transcriptions`，可用 OpenAI 風格的 multipart 上傳（單檔上限 25 MB），回 `{text, usage}`，型號如 `openai/whisper-large-v3`。這些只從規格文件確認，尚未實際呼叫。要用 OpenRouter 還是 OpenAI 直接提供，由擁有者決定。

**設定與環境變數。** 伺服器在 `apps/server/src/config.ts`（主機、連接埠、公開網址、Discord、App 連結）、`index.ts`、`memory/adapters.ts`、`planner/wiring.ts`、`routes/env.ts` 與 `db/` 讀環境變數，手機 App 讀 `EXPO_PUBLIC_*`。伺服器變數的完整清單與註解在 `.env.example`，手機 App 的 `EXPO_PUBLIC_*` 在 `apps/mobile/.env.example`（Expo 從 `apps/mobile` 讀 `.env`）；兩份都只有變數名稱、註解與空值，空值視為未設定。模型 ID 只來自環境變數；`WAYMARK_MODEL_PLANNING` 單獨設定即可啟用規劃（抽取模型預設同規劃模型），匯入與摘要則需要 `WAYMARK_MODEL_EXTRACTION`。

| 變數 | 使用者 | 狀態 | 用途 |
|---|---|---|---|
| `WAYMARK_DB_PATH` | 伺服器、`seed:demo` | 已實作 | SQLite 檔案，預設 `data/waymark.sqlite` |
| `WAYMARK_HOST`、`WAYMARK_PORT`（或 `PORT`） | 伺服器 | 已實作 | 綁定位址與連接埠，預設 `127.0.0.1:3000` |
| `WAYMARK_PUBLIC_URL` | 伺服器 | 已實作 | 公開 HTTPS 來源：OAuth 回呼主機、卡片連結與簽署日曆連結的基底。Discord Bot 要求 https |
| `WAYMARK_WEB_DIR` | 伺服器 | 已實作 | Expo 網頁版輸出目錄（要有 `index.html`）。設定後同一個伺服器也提供網頁版與網頁登入的回跳頁；Docker 映像預設 `/app/web` |
| `WAYMARK_ALLOWED_ORIGINS`、`WAYMARK_DEV_SESSIONS`、`WAYMARK_SIGNING_SECRET` | 伺服器 | 已實作 | 額外的 CORS 來源；示範 token 與跳過頻道檢查（預設只在 loopback 且沒有公開網址時開）；日曆連結的簽署金鑰（可省略，會在 SQLite 產生） |
| `DISCORD_CLIENT_ID`、`DISCORD_CLIENT_SECRET` | 伺服器 | 已實作，僅測試 | Discord 登入 |
| `DISCORD_BOT_TOKEN` | 伺服器 | 已實作，僅測試 | 啟動 Bot；建立與加入旅程時查證頻道讀取權 |
| `APPLE_TEAM_ID`、`WAYMARK_IOS_BUNDLE_ID`、`WAYMARK_ANDROID_PACKAGE`、`WAYMARK_ANDROID_SHA256_FINGERPRINTS`、`WAYMARK_ANDROID_INSTALL_URL`、`WAYMARK_IOS_INSTALL_URL` | 伺服器 | 已實作 | `/.well-known/` 檔與安裝說明頁的內容 |
| `OPENROUTER_API_KEY` | 伺服器 | 已實作，僅測試 | OpenRouter bearer 金鑰 |
| `WAYMARK_MODEL_EXTRACTION` | 伺服器 | 已實作，僅測試 | extract、ground、summarize 的 OpenRouter 模型 ID |
| `WAYMARK_MODEL_PLANNING` | 伺服器 | 已實作，僅測試 | draft、revise 的 OpenRouter 模型 ID |
| `WAYMARK_TRANSCRIPTION_MODEL`、`WAYMARK_TRANSCRIPTION_URL`、`WAYMARK_TRANSCRIPTION_KEY` | 伺服器 | 已實作，僅測試；供應商待擁有者決定 | 獨立的 Whisper 相容端點（網址預設 OpenRouter） |
| `GOOGLE_PLACES_API_KEY` | 伺服器 | 已實作，僅測試 | Places API (New)：地點搜尋、匯入、營業時間 |
| `GOOGLE_ROUTES_API_KEY` | 伺服器 | 已實作，僅測試 | Routes API：交通比較、規劃交通時間 |
| `GOOGLE_MAPS_API_KEY` | 伺服器 | 已實作，僅測試 | 選填，上面兩把沒設時的共用金鑰 |
| `EXPO_PUBLIC_API_URL`、`EXPO_PUBLIC_WAYMARK_URL`、`EXPO_PUBLIC_ALLOW_TEST_SESSION` | 手機 App | 已實作 | App 登入的伺服器與 HTTPS 連結的信任來源；建置時產生 associatedDomains 與 intent filter；顯示 Connect to test server |

### 三條端到端流程

以下把各模組的銜接逐步列出。「狀態」欄標明目前是已實作、僅測試（只以重播或假服務驗證）或待做。每一步的型別都在附錄。

**流程 A　Discord 分享 → 收集 → 理解與定位 → 記憶 → App**

| 步 | 動作 | 負責模組與契約 | 狀態 |
|---|---|---|---|
| A-1 | 成員在頻道提及 Waymark。B2 以 `TripPort.forChannel(actor, channelId)` 找旅程。找不到時，Bot 在頻道回覆 Create this trip in the app first，附 Open in app 連結 `{HTTPS 網址}/trips/new?guild={g}&channel={c}`（`guild` 在伺服器外的訊息可省略），App 開啟 Create trip 畫面並帶入頻道（流程 C-8）。因 Discord 事件沒有時區、日期與名稱，Bot 不猜測 | B2、B1 · `TripInfo \| null` | 僅測試（`discord/cards.test.ts`、`gateway.test.ts`） |
| A-2 | Scope 卡 #18 的按鈕送 `run(actor, tripId, {kind:"collect", scope}, key)`，key 為 interaction ID。B1 驗證點擊者可讀該頻道，設 `collection="active"`，每次恢復 `epoch + 1`，保存 `scope`。回 `TripView` | B2 → B1 · `SyncCommand`、`ReadScope` | `collect` 已實作；Scope 卡按鈕僅測試 |
| A-3 | 閘道收到訊息，B2 組出 `Source`（`origin:"discord"`、`url` 為 Discord 原文連結、外部 Reel 網址放 `sharedPost`）與 `media`，呼叫 `TripPort.onMessage(channelId, source, media)`。B1 對未啟用、已暫停、超出範圍的訊息回 `null`，其餘在同一筆交易保存來源、`importState:{status:"queued", jobId}` 與工作，回 `JobRef` | B2 → B1 · `Source`、`ScopedSource["media"]`、`JobRef` | `onMessage`、來源與工作的保存已實作；閘道收訊僅測試 |
| A-3a | 補讀歷史：Include earlier messages、摘要的 From reply／From here／All earlier，以及 Bot 離線期間的訊息，都由 `discord/backfill.ts` 向 Discord 讀取頻道歷史（每頁 100 則，預設最多 500 則，從授權起點起、由舊到新），逐則走與即時訊息相同的 `onMessage`，所以仍由旅程判斷是否在授權範圍內，已見過的訊息回傳原有的工作，重複執行不會重複收集。Bot 在 `ShardReady`／`ShardResume` 時對所有收集中的頻道補讀一次（startup catch-up） | B2 → B1 · `onMessage` | 僅測試（`discord/e2e.test.ts`） |
| A-3b | 編輯與刪除：已收集的訊息被編輯時 `onMessageEdited` 重新匯入（未見過的訊息視為新訊息）；被刪除（含批次刪除）時 `onMessageDeleted` 移除其文字、連結與媒體，並從摘要中排除。成為提及 Bot 或變空的編輯不動原狀 | B2 → C2 · `MemoryPort` 之外的 `MessageLifecycle` | 僅測試（`discord/e2e.test.ts`） |
| A-4 | 工作執行器在取得獲准媒體後組成 `ScopedSource{tripId, epoch, source, media}`，呼叫 `MemoryPort.ingest`。工作與 epoch 在每次寫入前重驗 | B1 `jobs/` → C2 · `ScopedSource` | 僅測試（`ingest` 需 OpenRouter 抽取模型與 Maps 金鑰才註冊） |
| A-5 | 有音訊時，C2 呼叫 `TranscriptionPort.transcribe({sourceId, audio})`，取得 `{text, sourceId}`。`MEDIA_UNAVAILABLE` 使 `importState` 成為 `failed`（附原因）或 `needs_details` | C2 → C1 · `TranscriptionPort` | 僅測試（需 `WAYMARK_TRANSCRIPTION_MODEL` 與金鑰） |
| A-6 | 理解：`ModelPort.generate({task:"extract", instruction, text, images, jsonSchema})` 走 OpenRouter 擷取模型。C2 以 schema 與來源 ID 驗證，必要時修復一次，結果為提及的地點（標籤、城市、`sourceIds`） | C2 → C1 · `ModelPort` | 僅測試 |
| A-7 | 定位：`MemoryPort.searchPlaces(tripId, query)` 查 Google Places，回 `Place[]`；`task:"ground"` 只能從回傳的 `Place[]` 挑選，不得產生輸入以外的地點。唯一明確者 `state:"resolved"`，多個或缺名稱者 `state:"unresolved"` 並放 `choices`（待補資料） | C2 → C1 `places/` · `Place`、`Candidate` | 僅測試 |
| A-8 | 寫入：一筆交易內再次比對 epoch 與 `collection`，合併同一地點的來源（`sourceIds` 聯集），保留人工修正，更新 `Source.importState`（`imported`、`needs_details`、`failed`）。只有影響規劃的變更才增加 `memory.revision` | C2、B1 · `MemorySnapshot`、`ImportState` | 已實作（本機邏輯，輸入為重播資料；epoch 檢查見 `memory.test.ts`） |
| A-9 | 提交後 B1 通知 B2，貼出 Place card #11 或 Clarify #22，並持久保存（頻道、訊息 ID）與候選的對應 | B1 → B2 | 僅測試（`discord/jobs.ts`，卡片綁定存 SQLite） |
| A-10 | App 以 `GET /trips/{t}` 讀 `TripView.memory`，Map 與 Import log 讀同一候選與來源。Re-analyze 送 `retry_import{sourceId}`，回 202 `JobRef`，輪詢 `GET /jobs/{j}` 至 `{kind:"memory", revision}` | A2、B1 · `TripView`、`Job` | 讀取、離線示範已實作；`retry_import` 需模型與 Maps 金鑰，僅測試 |
| A-11 | 反應：Discord 按鈕或 App 送 `edit_memory{memoryRevision, edit:{kind:"vote", candidateId, value}}`，操作者取自 session 或點擊者。revision 過期回 409 `STALE_BASE` | B2／A2 → B1 → C2 · `MemoryEdit` | 已實作（`vote` 不增加 revision；Discord 按鈕端僅測試） |

**流程 B　App 或 Discord 請求 → 規劃工作 → 模型（OpenRouter）→ 驗證後的提案 → 審閱 → 接受版本 → 確認 → 日曆**

| 步 | 動作 | 負責模組與契約 | 狀態 |
|---|---|---|---|
| B-1 | 請求：App 送 `POST /trips/{t}/commands`，body 為 `{kind:"plan", base, request, replacesProposalId?}`，帶 `Idempotency-Key`。Discord 的 Generate plan／Edit 呼叫 `run(actor, tripId, cmd, interactionId, discordSource)`。B1 驗證成員、檢查 `base` 等於目前版本（否則 409 `STALE_BASE`），在同一筆交易保存請求來源（App：`origin:"app"`、`url:null`；Discord：原文連結）、工作與操作紀錄，回 202 `JobRef` | A／B2 → B1 · `AsyncCommand`、`PlanRequest`、`JobRef` | `manual` 已實作；`draft`／`revise` 僅測試（需 `OPENROUTER_API_KEY` 與 `WAYMARK_MODEL_PLANNING`） |
| B-2 | 工作執行器固定 `GenerationInput`：旅程、成員、`MemoryPort.snapshot` 的同版記憶、接受版、請求、`requestSourceId`、被編輯的提案（`editing`）與 `answers`（含 `selectedOption`） | B1 `jobs/` · `GenerationInput` | 已實作（`planner/handlers.ts`；記憶預設取旅程保存的版本，revision 不符則工作 `failed`、`STALE_BASE`） |
| B-3 | `PlannerPort.generate` 取得 `MemoryPort.facts` 的營業區間，呼叫 `ModelPort.generate({task:"draft"\|"revise", ...})`，走 OpenRouter 規劃模型 | D1 → C1 · `ModelPort` | 僅測試（營業區間只在有 Maps 金鑰時提供，否則不顯示也不檢查） |
| B-4 | D1 驗證：schema，再檢查所有 `candidateId` 已解析、`stopId` 存在、`sourceIds` 在輸入內，時窗、營業時間、分組與 16:00 類的會合約束。不符修復一次，仍不符則工作 `failed`、`UPSTREAM_UNAVAILABLE`。資訊不足時回 `clarify`，工作成功並帶 `{kind:"clarify", question, options}`，App 以 `answer{jobId, optionId \| text}` 取得新工作 | D1 · `DraftResult` | 僅測試（`planner/check.ts`、`validate.ts`：ID、日界、重疊、營業時間、交通、分組與會合；修復一次；衝突為 `INFEASIBLE`，其餘為 `UPSTREAM_UNAVAILABLE`） |
| B-5 | `ReviewPort.propose(tripId, base, draft, replacesProposalId?)` 用同一套手動變更引擎算預覽與差異，保存為 `pending` 提案；被取代的提案同一交易內標為 `stale`。工作以 `{kind:"proposal", proposalId}` 結束 | D2 · `Proposal`、`Outcome` | 手動變更、差異與提案已實作；模型產生的 `drafted`／`patch` 僅測試，由 `planner/` 直接保存 |
| B-6 | 提示：B2 貼出或更新 #20，Open in app 連到 `/trips/{t}/proposals/{p}`。App 輪詢 `GET /jobs/{j}` 到終態，再讀 `GET /proposals/{p}` | B1 → B2、A3 · `Job`、`Proposal` | App 的輪詢與讀取已實作；工作結束時 Bot 更新 #19 並貼 #20，僅測試 |
| B-7 | 審閱：Apply 或 Keep original 送 `decide{proposalId, action}`，Discord 的 key 為 interaction ID。Apply 在單筆交易內要求提案 `pending`、`base` 等於目前版本，寫入 `version = base.planVersion + 1`、`confirmedBy=[]`，保存舊版本、把其他基準過期的提案標為 `stale`。後到者得 409 `STALE_BASE` 或 `ALREADY_DECIDED`；同 key 重送回原結果 | A3／B2 → B1 → D2 · `SyncCommand` | 已實作 |
| B-8 | 卡片同步：B2 在每次 `run` 成功後重讀已提交狀態並重畫原卡。#20 變為 Applied，其 Confirm version 貼出 #21 | B2 · `ReviewMessageTransport` | 僅測試（discord.js 傳輸層用假 client；跨端重畫見 `discord/e2e.test.ts`） |
| B-9 | 確認：`confirm`／`unconfirm{planVersion}`，操作者取自 session 或點擊者。版本不是目前接受版回 409 `STALE_BASE`。Save & finish 先顯示保存內容，確認後送 `pause` | A3／B2 → D2、B1 | 已實作（Discord 按鈕端僅測試） |
| B-10 | 日曆：`GET /trips/{t}/calendar.ics?version=N`（bearer）回 `text/calendar`，歷史版本可匯出；App 用分享選單匯出。Discord #21 的 Download .ics 按鈕回覆只有點擊者看得到的訊息，內含簽署連結 `{HTTPS 網址}/calendar/{t}.ics?version&member&exp&sig`（`trip/calendar-link.ts`），15 分鐘有效、綁定該成員，每次按都產生新連結 | D2、A2 · `ReviewPort.calendar` | API 與 App 匯出已實作；Discord 按鈕連結僅測試 |

**流程 C　登入 → 加入旅程 → 深層連結 → 建立旅程**

| 步 | 動作 | 負責模組與契約 | 狀態 |
|---|---|---|---|
| C-1 | 連結：Discord 卡片的 HTTPS 網址或 `waymark://trips/{t}[/proposals/{p}][?join=1]`，以及建立旅程的 `{HTTPS 網址}/trips/new?guild={g}&channel={c}` 與 `waymark://trips/new?...`。`new` 是建立頁，不是旅程 ID：伺服器與 App 都不把它當 ID 解讀。已安裝時由系統交給 App，否則顯示安裝說明頁 | B2 產生網址；A1 解析；B0 提供網域檔 | 解析、網址產生、安裝說明頁與 `/.well-known/` 已實作；系統是否把 HTTPS 連結交給 App 尚未在真機驗證 |
| C-2 | App 的 `readDestination` 解出 `Destination`：`{tripId, proposalId?, join?}`，或建立旅程的 `{newTrip:{channelId, guildId?}}`（`channel` 必填、不接受其他參數）。只有 `waymark://trips/...` 或與已連線伺服器同源的 HTTPS 連結有效，其他一律忽略。App 把目的地保存在裝置的 SecureStore，使冷啟動後仍可恢復 | A1 · `Destination` | 解析已實作；保存在 Node 測試，未在裝置執行 |
| C-3 | 無有效 session 時，App 產生 `state` 與 PKCE `code_verifier` 存入 SecureStore，開系統瀏覽器到 `GET /api/v1/auth/discord?state&code_challenge&code_challenge_method=S256`（`MobileAuthStart`）。B1 綁定後 302 到 Discord OAuth | A1 → B1 | 已實作（Node 測試，未在真機執行） |
| C-4 | Discord 回到後端的 `/auth/discord/callback`。B1 驗證瀏覽器工作階段與 OAuth state，在後端交換 code 取得 Discord 使用者 ID，產生 60 秒、一次性、綁定該成員的 Waymark code，導向 `waymark://auth/callback?state&code` 或 `error=access_denied`（`MobileAuthReturn`） | B1 | 僅測試（假 Discord） |
| C-5 | App 比對 `state`，送 `POST /auth/mobile/exchange{code, code_verifier}`，取得 `MobileSession`（7 天、會滑動的 bearer）並存入 SecureStore。code 過期、已用或 verifier 不符回 401 `UNAUTHENTICATED`，App 重新開始登入，目的地保留 | A1 ↔ B1 · `MobileExchange`、`MobileSession` | 已實作（Node 測試，未在真機執行） |
| C-6 | 載入：`GET /me`、`GET /trips`。若 `Destination.join` 為真，送 `POST /trips/{t}/join`（`Idempotency-Key` 對同一個目的地保持不變），B1 以 Discord 使用者 ID 驗證可讀取綁定頻道後加入成員並回 `TripView`；否則 `GET /trips/{t}`。無權回 403 `FORBIDDEN`，App 顯示所需頻道權限 | A1 → B1 · `TripView`、`Member` | App 與伺服器都已實作；頻道讀取權檢查需 `DISCORD_BOT_TOKEN`，僅測試 |
| C-7 | 若有 `proposalId`，App 開到該提案畫面，讀 `GET /trips/{t}/proposals/{p}`，狀態可為待審、已套用、拒絕或過期。取消登入時清除 verifier 與 state，保留目的地供重試。任何 401 清除 token 並回到 C3；登出 `POST /auth/logout` 回 204 | A1、A3 · `Proposal` | 提案畫面與登出（`POST /auth/logout`）已實作 |
| C-8 | 建立旅程：頻道沒有旅程時，成員提及 Waymark，Bot 回覆 Open in app（A-1）。App 開啟 Create trip 畫面，帶入頻道（連結跨登入保存，與 C-2 相同），欄位為旅程名稱、第一天與最後一天（`YYYY-MM-DD`，最多 90 天）、時區（預設為裝置時區，台北範例用 `Asia/Taipei`）與選填的城市、住宿、航班、步調（即 `NewTrip.details`）。送出時以 `client.create` 呼叫 `POST /trips`，`Idempotency-Key` 對同一份內容保持不變，成功後讀 `GET /trips/{t}` 並開啟該旅程。伺服器驗證操作者可讀該頻道。失敗以白話顯示：409 `CHANNEL_ALREADY_BOUND`（已有旅程，改開該旅程或請成員邀請）、403 `FORBIDDEN`（讀不到頻道）、503 `CHANNEL_CHECK_UNAVAILABLE`（稍後重試，或伺服器尚未設定 Bot）、503 `AUTH_NOT_CONFIGURED`、401 `UNAUTHENTICATED`、422 `INVALID_INPUT`（顯示伺服器原因）。另一入口是 Manage → Switch trip → New trip…：使用最近一次建立連結的頻道，不知道頻道時說明要在 Discord 頻道提及 @Waymark。離線示範隱藏此入口 | A1、B1 · `NewTrip`、`TripInfo` | App、伺服器與 `tests/app-live-paths.test.ts` 的 client 對真伺服器已測；Bot 連結僅測試；未在真機與真 Discord 執行 |

## 4. 三個可重跑的整合情境

用同一趟 Taipei Fall Trip（`taipei`，`Asia/Taipei`，11/20–22），分別還原每個情境的起始狀態。Mia、Alex、Ben、Yuki 各有自己的身分。範例選在台北，因為 Google Routes API 在日本境內查不到電鐵或公車路線（實測大阪站到難波只回傳步行），台北則能回傳捷運方案，實際查詢才有交通比較與時間；範例地點使用真實的 Google 地點 ID 與座標。以下是開發用合成資料與預期結果。測試版驗收時，把同一套步驟放到經同意的 Discord 測試頻道與實機上執行，記下實際結果。

**目前能重跑的範圍。** 情境 ③ 的審閱、套用、確認、Keep original、兩人競爭 Apply、同 key 重送、重啟後保留版本、v1 與 v2 的日曆匯出，能在本機後端與 `npm test` 重跑（`tests/review-flow.test.ts`、`apps/server/src/discord/review.test.ts`），不需外部服務；`npm run seed:demo` 仍以 `fixtures/day3-patch.json` 預先寫入提案 `p7` 與來源 `m3`（日期預設平移到今天起 14 天後，以免 Routes 因出發日已過而略過交通；測試直接讀 fixtures，維持固定的 11/20–11/22）。情境 ① 的收集、匯入、補地點與 Re-analyze（`memory/memory.test.ts`）、情境 ② 的 Dadaocheng 預覽、從 App 先問、從空行程 Generate，以及情境 ③ 由模型產生 patch（`planner/planner.test.ts`）也都能在 `npm test` 重跑，但用的是重播的 OpenRouter 與 Places 回應。`discord/e2e.test.ts` 用假 Discord 把收集、匯入、投票、補地點、摘要、規劃、套用、確認、儲存、下載與重啟接成一條。這些都沒有用真服務、真 Discord 或真機跑過。要用真服務重跑，在 `.env` 設定金鑰（見英文 README 的「Run with live services」），結果與合成測資要分開列。

| 情境與畫板 | 從哪裡開始 | 兩端怎麼驗收 |
|---|---|---|
| **① Mia 分享，Ben 補地點**。11、8、10、22 | 在已啟用的頻道分享淡水老街 Reel，同一地點再由另一人分享一次。Ben 的 Riverside café 只有名稱線索 | Discord 出現含來源的地點卡。App 的 Map 和 Import log 找得到同一個候選、兩筆來源及每位成員的反應。Ben 從 Add place 選定地址後保留原來源。另以解析失敗的貼文測一次 Re-analyze，重送只產生同一份工作結果 |
| **② Alex 選大稻埕，讓 AI 預覽下午的安排**。12、1、17、9 | 先給 Day 2 留 13:15–17:30 空檔，備妥已分享、可辨識的候選。Discord 摘要列 Decided／Undecided 及方向投票。以 `sum2/poll2/dadaocheng` 識別大稻埕選項 | 在 App 的 AI Chat 選 Dadaocheng，讀回只改 Day 2 下午的待審預覽，原版與投票數維持原值。Keep original 後空檔仍在。從同一基準重跑並 Apply，再看 Trip 時段及兩站的 Transport。另從空行程測一次 Generate，Apply 後才有 v1 |
| **③ 第三天晚出發，兩組仍能會合**。5、6、20、21 | 還原下方 v1，Mia 在 Discord 說「第三天十一點出發，跳過中正紀念堂」。兩組已約好 16:00 在 Taipei Main Station 會合 | 手機顯示 v1→待審差異，兩個入口都能 Keep original。Alex 按 Apply 後顯示 v2、0/4，Mia 再 Confirm 才是 1/4。中正紀念堂回到候選，兩組的成員及會合站保留，第 1、2 天逐欄相同。Save & finish 可取消，完成後暫停收集。重開 App 仍可從 Manage 匯出 v2 的日曆 |

**情境 ② 的請求。** `vote_option` 記錄成員在 Discord 對方向的意見。按 AI Chat 的 Dadaocheng 按鈕會提出以下 `POST /api/v1/trips/taipei/commands`。三個方向先存在 `SavedSummary.poll`，整理時使用的訊息可從摘要筆記追溯。若成員直接從 App 詢問空檔，伺服器也可回傳附選項的 `clarify`。A 送 `answer`、該次 `jobId` 與 `optionId` 取得預覽。每個 POST 範例另帶一次操作的 `Idempotency-Key`。

```json
{
  "kind":"plan","base":{"planVersion":1,"memoryRevision":4},
  "request":{"kind":"revise","instruction":"請把大稻埕散步排進第二天下午",
    "context":{"date":"2026-11-21","window":{"start":"2026-11-21T13:15:00+08:00","end":"2026-11-21T17:30:00+08:00"},
      "selectedOption":{"summaryId":"sum2","pollId":"poll2","optionId":"dadaocheng"}}}
}
```

**情境 ②、③ 的共同起點。** A 用下方 JSON 模擬 `GET /api/v1/trips/taipei`，B–D 用同一份 `TripView` 建測資。每次測試都還原 v1。測試「先從 App 詢問」時清空 `summaries`，保留同一批來源與候選，確認 AI 仍能給出有依據的方向。範例座標僅供畫面測試，真實分享需可回查原文，交通時間用實際查詢結果。

<details>
<summary>展開可直接載入的 TripView 測資</summary>

```json
{
  "trip":{"id":"taipei","name":"Taipei Fall Trip","channelId":"ch1","channelName":"taipei-trip","timezone":"Asia/Taipei","firstDate":"2026-11-20","lastDate":"2026-11-22","creatorId":"mia","organizerId":"mia","applyPolicy":"anyone","details":{"cities":["Taipei City","New Taipei City"],"stay":"Ximending hotel","flights":null,"pace":["Relaxed","Less walking"]}},
  "members":[{"id":"mia","name":"Mia","role":"organizer"},{"id":"alex","name":"Alex","role":"member"},{"id":"ben","name":"Ben","role":"member"},{"id":"yuki","name":"Yuki","role":"member"}],
  "collection":"active","epoch":1,"scope":{"mode":"from_now"},
  "memory":{"revision":4,"preferences":[],
    "summaries":[{"id":"sum2","range":{"mode":"from_here","messageId":"ky1"},"firstAt":"2026-11-19T18:05:00+08:00","lastAt":"2026-11-19T18:06:00+08:00","messageCount":2,
      "notes":[{"id":"n1","state":"decided","text":"Lunch at Tamsui Old Street.","sourceIds":["ky1"]},{"id":"n2","state":"undecided","text":"Day 2 afternoon is open until 17:30.","sourceIds":["ky1","ky2"]}],
      "poll":{"id":"poll2","question":"How should we spend the afternoon?","options":[{"id":"wharf","label":"Fisherman's Wharf","voterIds":["ben"]},{"id":"dadaocheng","label":"Dadaocheng · Old-town stroll","voterIds":["mia","alex"]},{"id":"rest","label":"Keep time free","voterIds":[]}]}}],
    "sources":[
      {"id":"m0","origin":"discord","authorId":"mia","text":"How about this for Day 2 lunch?","url":null,"at":"2026-11-19T17:58:00+08:00","sharedPost":{"url":"https://www.instagram.com/taipei.eats/","platform":"Instagram Reel","author":"@taipei.eats","thumbnailUrl":null}},
      {"id":"m1","origin":"discord","authorId":"mia","text":"Tamsui Old Street on Day 2, Chiang Kai-shek Memorial Hall on Day 3.","url":null,"at":"2026-11-19T18:00:00+08:00"},
      {"id":"m2","origin":"discord","authorId":"ben","text":"Start at Taipei Main Station on Day 1. After lunch in Ximending on Day 3, Mia and Yuki visit Taipei 101 Observatory, Alex and Ben visit Longshan Temple. Meet at Taipei Main Station at 16:00.","url":null,"at":"2026-11-19T18:01:00+08:00"},
      {"id":"ky1","origin":"discord","authorId":"alex","text":"After lunch at Tamsui Old Street, we have 13:15–17:30 free. We could visit Bopiliao Historic Block and walk along Dihua Street in Dadaocheng.","url":null,"at":"2026-11-19T18:05:00+08:00"},
      {"id":"ky2","origin":"discord","authorId":"ben","text":"Or visit Fisherman's Wharf, or simply leave the afternoon free.","url":null,"at":"2026-11-19T18:06:00+08:00"}
    ],
    "candidates":[
      {"id":"memorial","label":"Chiang Kai-shek Memorial Hall","state":"resolved","place":{"id":"ChIJTamiuZ2pQjQRsmnfkkID6UM","name":"Chiang Kai-shek Memorial Hall","city":"Taipei City","address":"Zhongzheng District, Taipei City, Taiwan 100","coordinates":{"lat":25.035502,"lng":121.5201832}},"choices":[],"sourceIds":["m1"],"votes":[{"memberId":"mia","value":"check"},{"memberId":"alex","value":"check"},{"memberId":"ben","value":"heart"},{"memberId":"yuki","value":"check"}],"tags":["Sights"]},
      {"id":"lunch","label":"Ximending · Lunch","state":"resolved","place":{"id":"ChIJQXy1aAmpQjQR7UZhdHZCnLE","name":"Ay-Chung Flour-Rice Noodle","city":"Taipei City","address":"No. 8-1, Emei St, Wanhua District, Taipei City, Taiwan 108","coordinates":{"lat":25.0432921,"lng":121.5077098}},"choices":[],"sourceIds":["m2"],"votes":[{"memberId":"mia","value":"check"},{"memberId":"alex","value":"heart"},{"memberId":"ben","value":"check"},{"memberId":"yuki","value":"check"}],"tags":["Food"]},
      {"id":"station","label":"Taipei Main Station","state":"resolved","place":{"id":"ChIJcYy0Y3KpQjQRXiW_s2lGln8","name":"Taipei Main Station","city":"Taipei City","address":"Zhongzheng District, Taipei City, Taiwan 100","coordinates":{"lat":25.0474428,"lng":121.5170955}},"choices":[],"sourceIds":["m2"],"votes":[],"tags":["Transit"]},
      {"id":"taipei101","label":"Taipei 101 Observatory","state":"resolved","place":{"id":"ChIJSTLZ6barQjQRMdkCqrP3CNU","name":"Taipei 101 Observatory","city":"Taipei City","address":"Section 5, Xinyi Rd, Xinyi District, Taipei City, Taiwan 110","coordinates":{"lat":25.0336752,"lng":121.5648831}},"choices":[],"sourceIds":["m2"],"votes":[{"memberId":"mia","value":"heart"},{"memberId":"ben","value":"check"},{"memberId":"yuki","value":"heart"}],"tags":["Sights"]},
      {"id":"longshan","label":"Longshan Temple","state":"resolved","place":{"id":"ChIJCd7n16ipQjQRihzEWF4z6Pg","name":"Longshan Temple","city":"Taipei City","address":"No. 211, Guangzhou St, Wanhua District, Taipei City, Taiwan 108","coordinates":{"lat":25.0373106,"lng":121.4998654}},"choices":[],"sourceIds":["m2"],"votes":[{"memberId":"mia","value":"check"},{"memberId":"alex","value":"minus"},{"memberId":"ben","value":"check"}],"tags":["Sights"]},
      {"id":"tamsui","label":"Tamsui Old Street","state":"resolved","place":{"id":"ChIJkf3MYFilQjQRxSE-z1AbDKQ","name":"Tamsui Old Street","city":"New Taipei City","address":"Zhongzheng Rd, Tamsui District, New Taipei City, Taiwan 251","coordinates":{"lat":25.168927,"lng":121.4440921}},"choices":[],"sourceIds":["m0","m1","ky1"],"votes":[{"memberId":"mia","value":"heart"},{"memberId":"alex","value":"check"},{"memberId":"ben","value":"check"},{"memberId":"yuki","value":"check"}],"tags":["Food"],"description":"A riverside old street with fish ball soup, iron eggs, and A-gei."},
      {"id":"bopiliao","label":"Bopiliao Historic Block","state":"resolved","place":{"id":"ChIJ3bYX0KipQjQR6Q_UrbthM_8","name":"Bopiliao Historic Block","city":"Taipei City","address":"Kangding Rd, Wanhua District, Taipei City, Taiwan 108","coordinates":{"lat":25.036838,"lng":121.5021648}},"choices":[],"sourceIds":["ky1"],"votes":[],"tags":["Sights"]},
      {"id":"dihua","label":"Dihua Street","state":"resolved","place":{"id":"ChIJeXELiROpQjQR1REJMdOO8Xo","name":"Dihua Street","city":"Taipei City","address":"Section 1, Dihua St, Datong District, Taipei City, Taiwan 103","coordinates":{"lat":25.0551019,"lng":121.509983}},"choices":[],"sourceIds":["ky1"],"votes":[{"memberId":"mia","value":"check"},{"memberId":"alex","value":"check"},{"memberId":"ben","value":"heart"},{"memberId":"yuki","value":"check"}],"tags":["Sights"]},
      {"id":"wharf","label":"Fisherman's Wharf","state":"resolved","place":{"id":"ChIJY0IVMS6lQjQRoEDkhKz2QTI","name":"Fisherman's Wharf","city":"New Taipei City","address":"Guanhai Rd, Tamsui District, New Taipei City, Taiwan 251","coordinates":{"lat":25.1830092,"lng":121.4121084}},"choices":[],"sourceIds":["ky2"],"votes":[{"memberId":"mia","value":"heart"},{"memberId":"alex","value":"heart"},{"memberId":"ben","value":"check"}],"tags":["Sights"]}
    ]
  },
  "accepted":{"version":1,"confirmedBy":[],"itinerary":{"days":[
    {"date":"2026-11-20","departAt":"2026-11-20T10:00:00+08:00","stops":[{"id":"s1","candidateId":"station","start":"2026-11-20T10:00:00+08:00","end":"2026-11-20T10:15:00+08:00","sourceIds":["m2"]}],"legs":[],"split":null},
    {"date":"2026-11-21","departAt":"2026-11-21T12:00:00+08:00","stops":[{"id":"s2","candidateId":"tamsui","start":"2026-11-21T12:00:00+08:00","end":"2026-11-21T13:15:00+08:00","sourceIds":["m0","m1"]}],"legs":[],"split":null},
    {"date":"2026-11-22","departAt":"2026-11-22T08:30:00+08:00",
     "stops":[
       {"id":"sMemorial","candidateId":"memorial","start":"2026-11-22T09:30:00+08:00","end":"2026-11-22T11:30:00+08:00","sourceIds":["m1"]},
       {"id":"sLunch","candidateId":"lunch","start":"2026-11-22T12:15:00+08:00","end":"2026-11-22T12:45:00+08:00","sourceIds":["m2"]},
       {"id":"sMeet","candidateId":"station","start":"2026-11-22T16:00:00+08:00","end":"2026-11-22T16:15:00+08:00","sourceIds":["m2"]}
     ],
     "legs":[{"fromStopId":"sMemorial","toStopId":"sLunch","mode":"transit","minutes":null}],
     "split":{"afterStopId":"sLunch","meetingStopId":"sMeet","branches":[
       {"memberIds":["mia","yuki"],"stops":[{"id":"s101","candidateId":"taipei101","start":"2026-11-22T13:25:00+08:00","end":"2026-11-22T14:30:00+08:00","sourceIds":["m2"]}],"legs":[{"fromStopId":"sLunch","toStopId":"s101","mode":"transit","minutes":null},{"fromStopId":"s101","toStopId":"sMeet","mode":"transit","minutes":null}]},
       {"memberIds":["alex","ben"],"stops":[{"id":"sLongshan","candidateId":"longshan","start":"2026-11-22T13:00:00+08:00","end":"2026-11-22T14:00:00+08:00","sourceIds":["m2"]}],"legs":[{"fromStopId":"sLunch","toStopId":"sLongshan","mode":"transit","minutes":null},{"fromStopId":"sLongshan","toStopId":"sMeet","mode":"transit","minutes":null}]}
     ]}
    }
  ]}},
  "pending":[]
}
```

</details>

**用同一筆提案測版本。** 完整流程中，B 把 Mia 的修改請求記為新來源 `m3`，先回傳 `202 {"jobId":"j7"}`。背景工作由 D 經 OpenRouter 規劃模型產生下面的 `DraftResult`，驗證格式與 ID，驗算預覽的站點、交通與分組（流程 B）。本機預覽以種子資料直接提供 `p7`，也可用 `plan/manual` 送出同樣的 `retime_day` 與 `remove_stop` 取得等價提案；設定規劃模型後，同一句話可走 `plan/revise`。App 輪詢 `GET /api/v1/trips/taipei/jobs/j7` 得到 `proposalId=p7`，再讀 `GET /api/v1/trips/taipei/proposals/p7`。按 Apply 送 `{"kind":"decide","proposalId":"p7","action":"apply"}`，另一次 Confirm 送 `{"kind":"confirm","planVersion":2}`。

```json
{
  "kind":"patch","changes":[
    {"kind":"retime_day","date":"2026-11-22","departAt":"2026-11-22T11:00:00+08:00"},
    {"kind":"remove_stop","stopId":"sMemorial"}
  ],
  "sourceIds":["m3"],"warnings":[]
}
```

**重送與競爭。** 從同一份 v1 建兩個待審提案，用兩支手機分別套用。一次成功，另一支應收到 409 並顯示新版本。成功端因斷線以相同 key 重送，應讀回第一次的 v2。再從 v1 獨立測 Keep original，確認版本與分組都未變。暫停收集後才抵達的擷取結果會被捨棄（已實作：`pause` 取消進行中的工作，恢復時遞增 epoch，見 `memory.test.ts`）。

<a name="agent-dispatch"></a>

## 5. Agent 派工單

一個 Codex 對話負責調度。A、B、C、D 是產品模組，Q1 是跨模組驗收。這份表決定每張卡的哪一段交給哪種 agent；後面的卡片定義可寫入的路徑、接口和交付條件。路徑相對於 `milestone3/`，已存在的實作依據是本文與 `packages/contracts/src/index.ts`。

### 本機的模型與難度

依本機 `model-router` 和 2026/11/25 的 Codex 設定分派。表內是開發 Waymark 的模型；Waymark App 用來擷取景點與產生行程的模型改經 OpenRouter 呼叫，由環境變數 `WAYMARK_MODEL_EXTRACTION`、`WAYMARK_MODEL_PLANNING` 設定，C1、D1 驗證選定的模型。

| 難度 | 在此專案使用的 agent | 派給它的工作 |
|---|---|---|
| T0 · lite | `gpt-6.1-terra` · medium | 規則已給定、可逐項比對的單檔工作，例如從 §4 抽取一筆 JSON，或核對交件版號 |
| T1 · std | `gpt-6.2-sol` · xhigh | 依既有契約實作畫面、轉換供應商回應、重播已定義的測試案例 |
| T2 · deep | `gpt-6.2-astra` · xhigh | OAuth、頻道權限、簽署、SQLite 交易與遷移、跨端狀態、時段／分組約束及跨模組除錯 |
| T3 · 主對話 | 本機預設 `gpt-6.2-astra` · ultra | 裁決會改動多方契約的設計問題，例如 B1 與 D2 的交易邊界無法保證 Apply 只寫入一次。日常交接由同一個主對話處理 |

### 11 張卡怎麼分派

表中用箭頭表示同一張卡的交接次序。前一位要回報可重跑的測試和修改路徑，下一位才接管同一批檔案。

| 卡 | 分派 | 交接時要看到的結果 |
|---|---|---|
| A1 手機入口 | **T1** 四個分頁、測資 client → **T2** 登入、SecureStore、簽署與真機連結 | 未登入點 p7，授權後回 p7；取消能再試，無權時看到 403 |
| A2 地圖與記憶 | **T1** 依固定快照做 Map、Manage、Import log 與地點詳情 → **T2** 驗證補正後重試、跨頁加入行程及雙機同步 | 兩筆分享只有一個圖釘，仍可追兩個來源；加入指定日期須先預覽 |
| A3 AI Chat 與 Trip | **T1** 時間軸、分組與差異畫面 → **T2** 串接非同步提案、重試、409 與前景刷新 | 選大稻埕時票數與 v1 不動；按 Apply 才讀到 v2 |
| B0 工程與部署 | **T2** 擁有 workspace、持久化、遷移與部署。可獨立交 **T0** 按 §4 抽固定測資，交 **T1** 重跑乾淨安裝 | 服務重啟後仍讀到同版資料；重跑 migration 成功 |
| B1 身分與工作 | **T2** 主責 OAuth、頻道授權、工作佇列與去重。若需改 v1 契約才能完成交易，由 **T3** 裁決 | 一次性 code 只能使用一次；同 key 回原結果，無權不能讀取旅程 |
| B2 Discord | **T1** 用假的 TripPort 重播七種卡片 → **T2** 核對真實點擊者、授權範圍及事件重送 | 同一 interaction 重播一次只算一票，原卡能反映手機端的 Apply |
| C1 供應商 | **T1** 做轉錄／Places／模型回應的轉換及測試替身。涉及後端憑證或權限的真服務接線交 **T2** | 同名地點、無法讀取的媒體和未知營業時間都能區分；真實結果另列 |
| C2 記憶與匯入 | **T2** 處理來源去重、人工補正、重試與 epoch 競爭 | 暫停後舊工作晚到仍無法寫入；補正地點保有原來源 |
| D1 Planner 與交通 | **T2** 處理時段、分組、路線選項與有來源的模型輸出。已定格式的票價／轉乘轉換可交 **T1** | 改 Day 2 下午只影響指定時段；Day 3 兩組仍準時會合 |
| D2 版本審閱 | **T2** 負責提案生命週期、並行 Apply、逐人確認及同筆交易保存 | 兩人同時按 Apply 只產生一份 v2，重送仍回原結果；Mia 確認後為 1/4 |
| Q1 獨立驗收 | **T1** 依 §4 從外部入口重跑三情境；**T2** 用第二個視角重現權限、競爭與跨端異常；**T0** 核對交件版號 | 交給主對話可重現輸入、預期／實際結果與證據，並區分本機、真機、真服務 |

### 11 張卡的完成度（`6c98a8d`，11/29）

| 卡 | 已完成（「僅測試」只以重播或假服務驗證） | 剩餘 |
|---|---|---|
| A1 | 四分頁、API client（`src/platform/api.ts`）、離線示範與測試連線切換、連結解析（`destination.ts`）、Discord 登入（`auth.ts`、`native.ts`：PKCE、`expo-secure-store`、`expo-web-browser`）、登入前保存連結與 `?join=1`、capabilities 開關（`capabilities.ts`）、`app.config.ts` 的 associatedDomains 與 intent filter、`preview` 的 EAS 設定、`waymark` scheme（登入與連結僅測試） | 兩平台真機建置與簽署、真機登入與 app link 的驗證結果 |
| A2 | Map、Place details、Manage、Import log、日曆分享、投票、筆記、補地點（`resolve`）、`exclude`、Re-analyze、Invite，皆依 capabilities 開關 | 雙機同步實測、`add_place` 入口、真服務結果 |
| A3 | 時間軸、分組、差異、Edit、Apply／Keep original、Confirm、8 秒刷新、409 重載、連後端的 AI Chat（`plan`、`answer`、輪詢）、Transport 的路線與 `choose_route` | 有投票與無投票兩種後端起點的實測（需規劃模型）、真機畫面 |
| B0 | workspace、單一 SQLite 連線、交易與 migration runner（`db/index.ts`）、`fixtures/`、`.env.example`、`seed:demo`、`dev:server`、英文 README、`deploy/Dockerfile` 與 `deploy/README.md`、可設定的主機、連接埠與公開網址、`/.well-known/` 與安裝說明頁 | 公開 HTTPS 主機與持久磁碟（Dockerfile 已用 Podman 建置並執行）、填入 Apple Team ID 與簽章指紋 |
| B1 | 命令入口、`Idempotency-Key` 去重與衝突、成員檢查、`auth/`（Discord 登入、session，僅測試）、`trip/`（`POST /trips`、`join`、簽署日曆連結）、`jobs/`（佇列、重試、取消、重啟恢復、完成事件）、`http/`、`GET /capabilities` | `TripPort` 整體物件，`acceptedVersion` 納入契約 |
| B2 | 七種卡片、Save & finish 對話框、discord.js 閘道、按鈕 ID、點擊者身分與頻道權限重查、卡片綁定與對話框持久化、工作結束自動貼卡、Download .ics 簽署連結、重播去重、跨端重畫（皆僅測試） | 真實 Discord 伺服器驗證、邀請連結與 Message Content intent 實測 |
| C1 | OpenRouter adapter、`generateValidated`、中立用量與成本、`provider_attempts` 紀錄、Whisper 相容轉錄（網址可設定）、Google Places、Google Routes，皆僅以重播驗證；Anthropic adapter 保留 | 對實際服務各跑一次並記錄模型 ID、成功率、修復次數與每次成本；轉錄供應商決定；Routes 納入 `tripUsage` |
| C2 | `memory/`：epoch 與收集範圍、匯入（轉錄、擷取、定位、合併、`importState`）、`retry_import`、摘要與方向票、`edit_memory` 九種、`GET /places/search`（匯入與摘要僅重播）、依 Google 類別設定地點標籤 | 真實分享的正確率、誤辨與虛構地點數（目標 0） |
| D1 | `planner/`：draft、revise、answer、clarify、`INFEASIBLE`、`STALE_BASE`、`replacesProposalId`；`routes/`：路線選項、`choose_route`；`reorder`、`move_stop`、手動 `split_day`／`split`；營業時間與交通估計（僅重播）；規劃涵蓋整趟最長 90 天 | 真實模型與路線服務的驗收紀錄；規劃模型還不會產生新的手動變更種類 |
| D2 | 提案、套用、拒絕、逐人確認、競爭 Apply、歷史版本列表與讀取（`GET /versions`、`/versions/{n}`）、`restore_version`、手動修改的營業時間警告與逐站錯誤細節、日曆（`review/`） | 包成 `ReviewPort`、`acceptedVersion` 與 `versions` 納入契約 |
| Q1 | `tests/review-flow.test.ts`、`tests/app-live-paths.test.ts`、各模組測試與 11/25 的三張截圖（版面為 M2 重繪前） | `tests/integration/`、三情境的外部入口重跑、真機與真服務證據 |

**交給主對話的開工指令**（準備實作時使用）：

> 依 §5 模型表調度 Waymark，在本機 repo 開工。第一批派 B0 的 T2、A1 的 T1、C1 的 T1，三個 worker 各寫自己範圍。每次派工附上卡號、本次子任務、允許路徑、§4 測資與通過條件。主對話重跑驗收後，再依交接順序派下一個可開工的任務。

**調度與升級。** 主對話保留一席，最多三個 worker 同時操作。每份 T0、T1 派工指令附上 `If this turns out harder than expected, stop and reply only with ESCALATE: <reason>.`。接到 ESCALATE 或驗收失敗時，附失敗案例升一級重試一次；仍失敗由主對話接手。新發現涉及安全、登入、計費或刪除資料的工作直接交至少 T2。每次交接記錄實際使用的模型與推理強度、改動範圍、測試命令及結果。

### A 負責手機前端

#### A1　手機入口、登入、測試版

- **範圍。** 擁有 `apps/mobile/` 的 `App.tsx`、`index.ts`、`src/platform/`、`src/ui/` 與手機專案設定（目前沒有 `app/` 目錄，也未使用 expo-router，頁面切換在 `App.tsx` 內以分頁狀態處理）。建置 Expo 四分頁、共用 UI、API client、fixture／連線模式與 EAS preview。A2、A3 各自匯出畫面，A1 在此註冊。將 App ID、Android 套件名稱與簽章指紋交給 B0。
- **串接。** 系統瀏覽器開啟 `GET /auth/discord`，以 `POST /auth/mobile/exchange` 換取本人 session 並存 SecureStore。記住原本的旅程／提案，授權後先驗證成員再開 p7。401 提示重登，403 顯示權限問題，回前景重讀旅程。
- **交付 A2、A3、B0。** 一套可切換的 API client、一個 APK、一個登記 iPhone 可裝的 ad hoc 版本。兩支手機從行動網路測冷啟、背景返回、取消登入再重試與開啟指定提案。尚未取得簽署或網域時，分列已通過的本機步驟與待驗的真機步驟。

#### A2　Map、Manage、地點詳情與匯入紀錄

- **範圍。** 擁有 `apps/mobile/src/features/{map,memory,manage}/`。完成 #2、7、8、10 與共用地點卡 #15 的內容。以同一個 `candidateId` 串圖釘、來源、反應和備註。Manage 顯示成員與頻道，提供邀請與日曆分享。
- **串接。** 先對 `TripView` 與 A1 client 替身開發，再接 B1、C2。四種反應、筆記及補地點用 `edit_memory`，另行重試解析用 `retry_import`。選 Day 2 時送 `plan/manual` 的 `add_stop`，導到 A3 的提案預覽。從 Manage 帶登入憑證匯出指定版 `.ics`。
- **交付 A1、C2。** 兩筆淡水老街分享只畫一個圖釘，可開到兩筆來源。Ben 補 Riverside café 後仍看得到原分享；重試失敗的貼文有進度或失敗原因。用第二位成員核對反應同步。

#### A3　AI Chat、Trip、路線與提案

- **範圍。** 擁有 `apps/mobile/src/features/{chat,trip}/`，含 #1、3、5、6、9、17 與 #14、16 內容。實作左側時間軸、分組／會合、候選區、交通比較、來源與差異。地圖或 Discord 的指定提案連結都進同一份預覽。
- **串接。** `plan` 或 `answer` 取得 `jobId`，輪詢後用 `proposalId` 讀提案。分開處理 Discord 方向票、直接選擇 AI 的澄清選項，以及引用已存摘要選項；Edit 傳 `replacesProposalId`。按 Use、Apply、Keep original、Confirm 各走第 2 節對應操作。
- **交付 A1、D1、D2。** 用有投票／無投票兩種起點測大稻埕預覽。按 Keep original 保留 v1，按 Apply 才出現 v2 與 0/4；Mia 確認後為 1/4。過期提案收到 409 時重新載入，Day 3 仍顯示兩組在 16:00 會合。

### B 負責共用工程、API 與 Discord

#### B0　工作區、資料庫與可部署入口

- **範圍。** 擁有 M3 根目錄的 workspace 設定、共用 lockfile、英文 README、`.env.example`、`fixtures/`、`deploy/`、`apps/server/` 的專案設定與啟動入口、`apps/server/src/db/`。以 npm workspaces 建立手機、後端及 contracts 的匯入關係；各 agent 回報依賴需求給專案設定擁有者。
- **先交什麼。** 從第 4 節取出可匯入的 `TripView`、`Command`、`DraftResult` 測資，建立單一 SQLite 連線、交易與 migration runner。C2、D2 各交模組內 migration。提供測試專用 DB、重置示範資料與型別檢查入口，工作可重播且不覆寫使用者的旅程。
- **交付全組。** 英文 README 在乾淨 checkout 可重現 `npm ci`、`npm run check`、`npm test`、`npm run seed:demo`、`npm run dev:server`（由本卡建立）。相同 migration 跑兩次、服務重啟後，版本和來源仍一致。線上用同一啟動入口、固定 HTTPS 和持久磁碟；以 A1 的識別資料交付兩平台關聯檔及安裝引導頁。

#### B1　身分、HTTP、TripPort 與背景工作

- **範圍。** 擁有 `apps/server/src/{http,trip,jobs}/` 及本模組資料表。註冊第 2 節的登入、查詢和 commands。先以 C、D 的替身測 Fastify 的 HTTP 入口，之後由 B0 注入真實 ports。每筆請求從登入或 Discord 事件取 actor，檢查旅程及該頻道權限。
- **交易與交接。** 同步回 `TripView`，長任務回 202 `JobRef`。B1 保存來源原文、媒體參照、scope／epoch、job 狀態及操作結果，在 snapshot 組裝時向 C2 提供獲准來源。B1 與 D2 共用同一筆交易完成版本套用及去重。將已提交的卡片更新交給 B2，讓 App 與 Discord 共用狀態。
- **驗收給 A1、B2、Q1。** 測試登入取消、一次性 code 重用、無權旅程 403、重送同 key 讀回同一個 job／操作結果、同 key 改內容回 409。重啟後可查 job 與版本，暫停中晚到的擷取不能寫入；一次 App 請求能追到 App 的來源，Discord 請求能追到原訊息。

#### B2　Discord 七種卡片

- **範圍。** 擁有 `apps/server/src/discord/`。用假的 `TripPort` 先重播一則分享和一次點擊，再接 B1。完成 #18、11、22、12、19、20、21，並保存原卡識別資料供更新。Bot 元件上的旅程／提案 ID 用於查詢，操作者取自當次 Discord interaction。
- **已實作的按鈕識別。** 指令按鈕的 `custom_id` 為 `wm:review:{action}:{tripId}:{target}`，`target` 對 `apply`／`reject` 是提案 ID，對 `version`、`confirm`、`unconfirm`、`finish`、`save`、`cancel` 是接受版本號。ID 只用於查詢，操作者取自 interaction。#20 的按鈕：Apply（`apply`）、Keep original（`reject`）、Confirm version（`version`，套用後才出現）、連結按鈕 Open in app。#21：Confirm、Unconfirm、Save & finish（`finish`）、連結按鈕 Open in app 與 Download .ics。Save & finish 對話框（只有點擊者看得到）：Cancel（`cancel`）、Save & finish（`save`，送 `pause`）。`apply`／`reject`／`confirm`／`unconfirm`／`save` 以 interaction ID 作 `Idempotency-Key`。其餘五種卡片用 `wm:{card}:{action}:{tripId}:{target}`，`card` 為 `scope`、`place`、`clarify`、`summary`、`poll` 或 `generate`，動作列在 `discord/cards.ts` 的 `cardActions`；Modal 送出為 `wm:clarify:find` 與 `wm:generate:revise`。
- **交付 A1、Q1。** 在測試頻道讓兩位成員完成 From now on、分享、四種反應、摘要方向票、草案、澄清與修改。Open in app 打開同一提案；成員在手機套用後原卡也顯示 v2。Save & finish 先預覽保存內容，可取消；確認後新訊息不再匯入。以同一 interaction ID 重播時不重複計票。

### C 負責 AI 擷取與旅程記憶

#### C1　模型、轉錄、地點查詢

- **範圍。** 擁有 `apps/server/src/{model,places}/`，含轉錄 adapter。實作 `ModelPort.generate`（OpenRouter chat completions）、`TranscriptionPort.transcribe`、地點搜尋與營業時段查詢。C2 透過 MemoryPort 對外提供後兩項地點能力，D1 用 ModelPort 呼叫規劃模型。
- **OpenRouter。** 新增 OpenRouter adapter（`json_schema` 結構化輸出、`provider.require_parameters`），模型 ID 與金鑰由環境變數提供，adapter 不讀環境變數。提供 C2、D1 共用的「驗證、有界修復」包裝：驗證失敗最多再呼叫一次，仍失敗拋出 `UPSTREAM_UNAVAILABLE`。用量與成本改為與供應商無關的格式（輸入／輸出／快取 token、音訊秒數、`costUsd`），每次呼叫寫成一筆供每趟加總。`TRANSCRIPTIONS_URL` 改為可設定。
- **交付 C2、D1。** 交一份可重播的供應商回應及實際服務呼叫結果，列實際模型 ID、輸入來源、延遲與可得的成本資料。至少對所選的兩個便宜模型各跑一次，記錄結構化輸出的成功率、修復次數與每次呼叫成本。測營業時段已知、未知、確定未開；驗證同名地點、無法取用的媒體及供應商失敗都保留可判讀結果。金鑰由 B0 記其設定名稱，值只在後端使用。

#### C2　Memory、匯入、投票與補正

- **範圍。** 擁有 `apps/server/src/memory/`，含候選、來源關聯、摘要、成員反應及 revision 的 migration。用 C1 替身與 B1 提供的原文／epoch，實作 `ingest`、`snapshot`、`edit`、`summarize`。只處理獲准資料，寫入前以同一交易再次確認 epoch 與人工修正。
- **交付 A2、B2、D1。** 淡水老街只留一個候選、兩個可追溯來源。Riverside café 可從 Needs details 補地點；重試失敗來源只執行一個工作且不覆蓋人工答案。產生帶來源的 Decided／Undecided 摘要和方向票，驗證投票與版本一致。B1 提供的匯入狀態必須出現在 App 快照；回報測試中的去重、誤辨與虛構地點數。

### D 負責規劃、交通與版本

#### D1　Planner、路線與局部修改

- **範圍。** 擁有 `apps/server/src/{planner,routes}/`。讀 `GenerationInput`，使用 C1 的模型介面（OpenRouter 規劃模型）及 C2 的同版記憶。首案回 `drafted`，修改回 `patch`，缺資訊回 `clarify`。驗證模型輸出的欄位和來源 ID，檢查時窗、已知營業時間、分組與會合。
- **交付 A3、D2。** 分別以有摘要及無摘要的測資安排 Day 2 13:15–17:30。使用者選大稻埕後才產生可審預覽，保留窗外行程與票數。Day 3 的 patch 將出發改成 11:00、移除中正紀念堂、保留 16:00 會合。比較同路段的交通，未知票價回 null、無方案回空陣列；Use 的 optionId 綁版本、路段與出發時間。至少留一筆真實模型與路線服務的驗收紀錄。

#### D2　Review、版本與日曆

- **範圍。** 擁有 `apps/server/src/review/`、本模組 migration 與日曆匯出。先直接餵第 4 節的 `DraftResult`，使用 B0 的交易入口做 `propose`、`decide`、`setConfirmation`、`calendar`。A、B 均讀同一份伺服器預覽。
- **交付 B1、A3、Q1。** 兩人從 v1 開不同提案，一人 Apply 後只有一份 v2，另一人收到 409；成功者相同 key 重送仍讀回原結果。Reject 保留 v1；Apply 後 0/4，Mia Confirm 後 1/4。舊版本可匯出，移除的候選可追溯，前兩天與分組集合保持原值。另測「編輯舊提案」只在新提案成功保存時淘汰舊提案。

### Q1　跨模組驗收與交件

主對話整合各卡後，另派 Q1 重做驗收。Q1 擁有 `tests/integration/` 與 `evaluation/`，先依 §4 編寫預期結果，整合後走公開 HTTP、Discord 卡片與實機 UI。遇到差異，把可重現輸入交還原卡修正，再由 Q1 重跑。

| 要證明的事 | 獨立還原後的操作與交件證據 |
|---|---|
| 來源可追、錯誤可修 | 兩則分享同地點，兩支手機與卡片顯示同一候選；補正 Riverside、重試失敗匯入，再測暫停後回來的舊工作。記錄候選、來源、job 與 epoch |
| 人能決定 AI 建議 | 從已投票或尚無投票的狀態選大稻埕，先拒絕，再重跑並接受。記錄窗外行程、票數、接受版與提案的前後差異 |
| 跨端修改能保存 | 兩人競爭 Apply、重送、Confirm／Unconfirm、Save & finish，再關 App、重啟後端、匯出日曆。核對 v2、分組集合、確認名單與停止收集 |
| 別人能重現 | 每次記下 commit、build、裝置、輸入、預期、實際及限制。A 交英文實拍 MP4，B 交可乾淨安裝的 ZIP／英文 README，C、D 交英文 PDF。三者引用同一版 |

### 同一台機器的執行順序

| 階段 | 三個 worker 優先拿什麼 | 主對話重跑的驗收 |
|---|---|---|
| 起手 | **B0／T2** 工作區、共用 fixture、交易入口；**A1／T1** 四分頁與測資 client；**C1／T1** 單一供應商 adapter 與重播資料 | 以 §4 快照啟動手機畫面；確認 B0 能在新測試 DB 重跑 migration，才交給需要寫入的卡 |
| 後端狀態 | **B1／T2** 身分、工作與去重；**D2／T2** 版本交易；**C2／T2** 記憶與 epoch。先以替身隔離開發 | B1 和 D2 以同一筆交易驗證重送；B1 和 C2 驗證暫停後仍在途的工作不能落盤。B0 整合、持久磁碟與固定網域準備好後接真服務 |
| App 與 Discord 接線 | **A1／T2** 登入與簽署；**B2** 先 T1 卡片、再 T2 真實互動；**D1／T2** 規劃與路線。C1 的真服務／憑證接線在首個空槽由 T2 完成 | 驗證手機可直接回 p7；把真實訊息、來源 ID、模型產生的提案一路查回原卡 |
| 完成三情境 | **A2** 地圖與記憶；**A3** AI Chat 與 Trip；**Q1** 先以 T1 準備黑箱案例，整合時由獨立 T2 驗證跨端行為 | 逐一還原 §4，驗分享去重、大稻埕預覽與跨端核准。其餘空槽回修能重現的缺陷；交件前以同一版重跑 |

階段按依賴釋出工作，每個 worker 完成即可補位。為配合 11/26 實機安裝與 11/27 分享驗收，A1 的登入在 B1 登入入口可用時優先接手，A2 的唯讀地圖與 B2 的地點卡也可提早接測資。共用 lockfile、伺服器啟動入口由 B0 維護；手機路由與 manifest 由 A1 維護。各卡可在同一台機器用獨立 worktree。需要改 v1 契約時把失敗案例交給主對話，和受影響的卡一起更新型別、文件與測資。

**需要本人協助的部分。** 帳號擁有者提供測試頻道與服務權限、iOS 簽署和實機操作；agent 可先用替身開發、準備安裝包並重跑本機驗收。Q1 分別記錄本機測試、實機／真服務和受測者實際操作的結果。

### 給手機 agent 的選用工具

這些工具用在 A 的任務內。11/25 查閱時，三者都由 Expo 團隊發佈，來源 repo 約 4.2K stars。表中是技能目錄的累計安裝量。B、C、D 與 Q1 可直接使用專案契約、SQLite 與第 4 節的可重播情境。[Expo 官方 repo](https://github.com/expo/skills)

| 適用卡 | 用途與安裝量 | 選用時執行 |
|---|---|---|
| A1 | 四個分頁、巢狀提案路徑與深層連結，約 35.3K。專案目前未使用 expo-router，採用前須評估對現有 `App.tsx` 的改動。[expo-router](https://skills.sh/expo/skills/expo-router) | `npx skills add expo/skills --skill expo-router` |
| A2、A3 | iOS／Android 的原生介面元件，約 41.2K。[expo-native-ui](https://skills.sh/expo/skills/expo-native-ui) | `npx skills add expo/skills --skill expo-native-ui` |
| A1 發佈 | EAS 簽署與 build 設定，約 29.9K。這次走 APK 與 iOS ad hoc 的 internal distribution。[eas-app-stores](https://skills.sh/expo/skills/eas-app-stores) · [測試版發佈設定](https://docs.expo.dev/build/internal-distribution/) | `npx skills add expo/skills --skill eas-app-stores` |

## 6. 一週內接起來與交件

| 日期 | 當天要能在使用者或受測者裝置上重現什麼 |
|---|---|
| **11/25** | Codex 協調者按 A／B／C／D 模組跑通同一份 v1 測資。使用者確認團隊可用的 iOS 簽署帳號與測試機 UDID，提供 Discord 測試頻道、網域和持久磁碟權限；Codex 讓 C、D 各跑通一次實際模型或地圖服務，Q1 先寫預期結果 |
| **11/26** | Codex 完成 A 的 Android APK、已登記 iPhone 的 ad hoc 安裝連結。使用者在兩支真機以行動網路從 Discord 開啟指定旅程並記錄結果。尚未安裝時顯示安裝引導，安裝後再點原連結。B 在部署主機重啟服務後仍讀得到資料 |
| **11/27** | 跑情境①。Codex 串接 B 的收集範圍、C 的真實分享與地點補正、A 的 Map／Trip memory。使用者在兩部手機驗收來源、投票與重複分享，Q1 核對證據 |
| **11/28** | 跑情境②。從已授權摘要或 App 的 AI Chat 取得大稻埕方向提案。Codex 依 D 模組驗證指定時段與交通，使用者在 A 的實機畫面示範 Keep original 和 Apply 的不同結果 |
| **11/29** | 跑情境③。使用者安排兩位已同意參與測試的實際成員完成跨端修改、確認、Save & finish、重開及匯出日曆；他們參與測試而非分攤開發。Q1 核對 §4 的重試與 409 案例 |
| **11/30** | 使用者邀請沒看過設計且自願參與的朋友，先只讀英文 User Flows，再自行走上述 2–3 個情境。記下哪一步需要提示、完成時間、手機型號、測試版號與實際結果，交 Q1 核對 |
| **12/01–02** | 12/01 由 Codex 在乾淨環境按英文 README 本機啟動，使用者安排實際受測者用釋出的測試版走一遍並提供證據。Q1 獨立核對，協調者凍結同一版本完成錄影、報告及 ZIP，12/02 由使用者提交 |

**11/29 進度。** 上表的 11/25–11/28 目標，在程式上已大致到位：手機畫面、Discord 登入與深層連結、後端的登入、旅程、收集、記憶、規劃、路線、七種 Discord 卡片與閘道、部署設定都已寫好，並在 `npm test` 以重播資料與假服務驗證。仍沒有達成的是需要真服務與真機的部分：11/26 的簽署安裝與行動網路驗證只有 `eas.json` 與 `deploy/` 設定，建置與真機結果需使用者回報；11/27 的真實分享與地點補正、11/28 的大稻埕規劃，要在使用者提供 OpenRouter、Google 與 Discord 憑證後，用真服務跑過並記錄。剩餘工作的優先序：用真服務與真機跑通情境 ①–③、每趟成本實測、手動 `split`，最後才是 Manage 的進階操作。

**若整合落後。** 先保住「分享能追來源、AI 可預覽與拒絕、兩端同版且逐人確認」三段操作。畫板 4 的上方時間帶可留作 A/B 比較，Manage 的進階管理操作依前述範圍排在核心驗收後。排程變動由 Codex 協調者記下受影響的 M2 情境、目前可操作部分及替代展示，Q1 核對對應證據。展示真實服務的步驟與合成測資要在報告標明。

**評估與交件。** 全部繳交材料均以英文撰寫或錄製。使用者提供約三份經同意的聊天；Codex 依 C 模組及 M2 評估計畫標記地點、偏好與重複分享，記錄正確率及虛構地點數（目標 0）。D 依實測紀錄整理受測者是否能辨認待審／已套用、可否拒絕，以及是否理解停止收集。使用者目標邀請 3–5 組自願參與的朋友作為真正使用者／受測者，報告寫實際組數、任務、預期／實際結果與限制，不將他們計為開發人力。使用者提供真機操作與英文解說錄影，A 彙編為 2–4 分鐘英文 MP4，給評閱者看到真實模型呼叫與人在兩端的決定。B 整理可本機重跑的程式 ZIP、英文 README、`.env.example`、帳號及安裝步驟，C、D 彙整 6–8 頁英文 PDF。Codex 協調者整合以上產物及測試版安裝連結與線上後端，Q1 逐項獨立核對影片、報告、程式與版號，使用者完成最終提交。[M3 作業規格](https://docs.google.com/document/d/1f_e977FQVdIpVFO7rHM773MVLVu1sZUJekJLDzXhDFg/edit) · [M2 互動原型](https://claude.ai/artifact/75jXxDxX1EwALYK2eui1Xs)

## 附錄 · 可直接交給 AI 的 TypeScript 契約

日期用 YYYY-MM-DD。每天的 `departAt` 是團體出發的時間，第一個停留點的 `start` 是抵達後開始造訪的時間。站點與交通出發時間用帶 UTC offset 的 ISO 8601 字串。所有 ID 為字串。stop ID 跨版本保持穩定。重新排序時傳完整的同日主線 stop ID，分組時以共同站點 ID 指定分開與集合位置。資料未知使用 null。當 `accepted` 為 null，新的規劃請求傳 `base.planVersion=0`。每個範例中的 `{t}`、`{p}`、`{j}` 都使用前一步取得的 ID 代入。

<details>
<summary>展開完整型別與模組函式簽名</summary>

```ts
// Waymark v1. These declarations are shared by the mobile app, Discord adapter and server.
export type Id = string
export type Actor = { memberId: Id } // Created by the server from an authenticated session or Gateway event.
// Wave 3: `role` is filled in by the server on every member of a TripView (the organizer, or an ordinary member). `Me` and the people in
// `formerMembers` carry none.
export type MemberRole = 'organizer' | 'member'
export type Member = { id: Id; name: string; role?: MemberRole }
export type MobileAuthStart = { state: string; code_challenge: string; code_challenge_method: 'S256' }
export type MobileAuthReturn =
  | { state: string; code: string }
  | { state: string; error: 'access_denied' }
export type MobileExchange = { code: string; code_verifier: string }
export type MobileSession = { tokenType: 'Bearer'; accessToken: string; expiresAt: string }
// GET /api/v1/me. `expiresAt` is when the bearer session ends if it is not used again (it slides forward on use).
export type Me = Member & { expiresAt: string }
export type ReadScope =
  | { mode: 'from_now' | 'history' }
  | { mode: 'from_message'; messageId: Id }

// A summary selects raw messages inside the already authorized collection window.
export type SummaryRange =
  | { mode: 'from_reply' | 'from_here'; messageId: Id }
  | { mode: 'all_earlier' }
export type Reaction = 'heart' | 'check' | 'minus' | 'cross'
export type SavedSummary = {
  id: Id; range: SummaryRange; firstAt: string; lastAt: string; messageCount: number
  notes: { id: Id; state: 'decided' | 'undecided'; text: string; sourceIds: Id[] }[]
  poll: { id: Id; question: string; options: { id: Id; label: string; voterIds: Id[] }[] } | null
}
export type ImportState =
  | { status: 'queued' | 'running' | 'cancelled' | 'imported' | 'needs_details'; jobId: Id }
  | { status: 'failed'; jobId: Id; reason: string }
export type Source = {
  id: Id; authorId: Id; text: string; url: string | null; at: string
  origin?: 'app' | 'discord'
  importState?: ImportState
  sharedPost?: { url: string; platform: string; author: string | null; thumbnailUrl: string | null }
  // The Discord message was deleted: its text, link and media are gone, and it is left out of future summaries.
  deleted?: boolean
}
export type ScopedSource = {
  tripId: Id; epoch: number; source: Source
  media: { kind: 'link' | 'image' | 'video' | 'audio'; url: string }[]
}
export type Place = {
  id: Id; name: string; coordinates: { lat: number; lng: number } | null
  address?: string; city?: string
  // Wave 2: Google's own classification (`primaryType` and `types` of the Places result), kept so the server can derive a category tag.
  primaryType?: string; types?: string[]
}
export type Candidate = {
  id: Id; label: string; state: 'unresolved' | 'resolved' | 'excluded'
  place: Place | null; choices: Place[]; sourceIds: Id[]
  votes: { memberId: Id; value: Reaction }[]
  notes?: { memberId: Id; text: string }[]
  tags?: string[]; description?: string
}
export type Preference = {
  id: Id; memberId: Id; text: string; confirmed: boolean; sourceIds: Id[]
}
export type MemorySnapshot = {
  summaries: SavedSummary[]
  revision: number; candidates: Candidate[]; preferences: Preference[]; sources: Source[]
}
export type MemoryEdit =
  | { kind: 'resolve'; candidateId: Id; placeId: Id }
  | { kind: 'add_place'; label: string; url?: string; placeId?: Id }
  | { kind: 'exclude'; candidateId: Id }
  | { kind: 'restore'; candidateId: Id } // The inverse of exclude: the place is a candidate again (resolved if it has a place, otherwise unresolved).
  | { kind: 'preference'; preferenceId: Id; text: string; confirmed: boolean }
  | { kind: 'vote'; candidateId: Id; value: Reaction | null }
  | { kind: 'set_candidate_note'; candidateId: Id; text: string | null }
  | { kind: 'edit_note'; summaryId: Id; noteId: Id; text: string }
  | { kind: 'vote_option'; summaryId: Id; pollId: Id; optionId: Id | null }

export type Mode = 'walk' | 'rail' | 'bus' | 'taxi' | 'bike' | 'drive'
export type RouteOption = {
  id: Id; minutes: number | null; fare: { amount: number; currency: string } | null
  transfers: number | null; steps: { mode: Mode; label: string; minutes: number | null }[]
}
export type Stop = {
  id: Id; candidateId: Id; start: string; end: string; sourceIds: Id[]
}
export type Leg = {
  fromStopId: Id; toStopId: Id; mode: Mode | 'transit'; minutes: number | null; route?: RouteOption
}
export type Branch = { memberIds: Id[]; stops: Stop[]; legs: Leg[] }
export type Day = {
  date: string; departAt: string; stops: Stop[]; legs: Leg[]
  split: { afterStopId: Id; branches: [Branch, Branch]; meetingStopId: Id } | null
}
export type Itinerary = { days: Day[] }
// `confirmedBy` holds member IDs; with TripView.members the app shows who has confirmed and who has not.
export type AcceptedPlan = { version: number; itinerary: Itinerary; confirmedBy: Id[] }
// One row of GET /api/v1/trips/{t}/versions (newest first). `GET /trips/{t}/versions/{n}` returns the AcceptedPlan itself.
export type VersionSummary = {
  version: number
  // When the version became the accepted one, and by whom (the member who applied a change). Absent for versions stored before history was recorded.
  acceptedAt?: string; acceptedBy?: Id
  // What this version changed from the one before it, as shown on the proposal.
  differences: string[]
  confirmedBy: Id[]
  // True for the version that is accepted now.
  current: boolean
}
export type ManualChange =
  | { kind: 'add_stop'; date: string; candidateId: Id; start: string; end: string }
  | { kind: 'remove_stop'; stopId: Id }
  | { kind: 'retime'; stopId: Id; start: string; end: string }
  | { kind: 'retime_day'; date: string; departAt: string }
  | { kind: 'reorder'; date: string; stopIds: Id[] }
  // `split` is a full Day['split'] (the client supplies the stops, their IDs and the legs); `split: null` merges the day back into one group.
  // `split_day` is the form to prefer when making a split: the server creates the stops, IDs and legs.
  | { kind: 'split'; date: string; split: Day['split'] }
  | { kind: 'choose_route'; fromStopId: Id; toStopId: Id; optionId: Id }
  // Wave 2 additions.
  // Moves one whole-group stop to another day in a single proposal.
  | { kind: 'move_stop'; stopId: Id; toDate: string; start: string; end: string }
  // Splits a day into two groups after an existing whole-group stop. `meeting` is either the whole-group stop that already follows
  // `afterStopId`, or a new stop (a resolved candidate and its time) that is put right after it.
  | { kind: 'split_day'; date: string; afterStopId: Id; branches: SplitBranchDraft[]
    meeting: { stopId: Id } | { candidateId: Id; start: string; end: string } }
  // A new pending proposal whose itinerary is an earlier accepted version (see GET /trips/{t}/versions). It must be the only change of its request.
  | { kind: 'restore_version'; version: number }
// One group of a manual split: who goes, and where and when (resolved candidates only).
export type SplitBranchDraft = { memberIds: Id[]; stops: { candidateId: Id; start: string; end: string }[] }
export type PlanContext = {
  date: string
  window?: { start: string; end: string }
  selectedOption?: { summaryId: Id; pollId: Id; optionId: Id }
}
export type PlanRequest =
  | { kind: 'draft'; instruction?: string; context?: PlanContext }
  | { kind: 'revise'; instruction: string; context?: PlanContext }
  | { kind: 'manual'; changes: ManualChange[] }
export type Base = { planVersion: number; memoryRevision: number }
// Planner codes: HOURS_UNKNOWN and others. Manual changes add PLACE_CLOSED and OUTSIDE_HOURS (opening-hours checks, never a refusal).
// `stopId` is the row the warning belongs to; `date` is the trip day it is about.
export type Warning = { code: string; message: string; stopId?: Id; date?: string }
export type Proposal = {
  id: Id; base: Base; status: 'pending' | 'accepted' | 'rejected' | 'stale'
  preview: Itinerary; differences: string[]; warnings: Warning[]; sourceIds: Id[]
}
export type PlanningOption = { id: Id; label: string; sourceIds: Id[] }
export type Outcome =
  | { kind: 'proposal'; proposalId: Id }
  | { kind: 'clarify'; question: string; options?: PlanningOption[] }
  | { kind: 'memory'; revision: number }
  | { kind: 'summary'; summaryId: Id; sourceIds: Id[] }
// One thing wrong with a manual change, tied to the stop and day it is about. `stopId` is the stop at fault (the later one of two that
// clash, in which case `otherStopId` is the earlier). `code` is one of: OVERLAP, ENDS_BEFORE_START, OUTSIDE_DAY, DEPARTURE_OUTSIDE_DAY,
// PAST_MEETUP, TRAVEL_TIME, BAD_SPLIT, BAD_LEG, UNKNOWN_STOP, UNKNOWN_DAY, OUTSIDE_TRIP, UNRESOLVED_PLACE, PROTECTED_STOP, NOT_A_MEMBER,
// MEMBER_IN_BOTH_GROUPS, MEMBER_UNASSIGNED, TOO_FEW_GROUPS, ALREADY_SPLIT, NO_CHANGE.
export type StopIssue = { code: string; message: string; stopId?: Id; otherStopId?: Id; date?: string }
// `details.issues` is present on an INFEASIBLE refusal of a manual change (including a failed job's `error`): every problem found, not only the first.
export type ApiError = { error: { code: string; message: string; current?: Base; details?: { issues: StopIssue[] } } }
export type Job =
  | { id: Id; status: 'queued' | 'running' | 'cancelled' }
  | { id: Id; status: 'succeeded'; result: Outcome }
  | { id: Id; status: 'failed'; error: ApiError['error'] }
export type JobRef = { jobId: Id }

// Who may apply or dismiss a pending change. `anyone` (the default): every member. `organizer`: only the organizer, for `decide` of either kind.
export type ApplyPolicy = 'anyone' | 'organizer'
export type TripInfo = {
  id: Id; name: string; channelId: Id; timezone: string; firstDate: string; lastDate: string
  creatorId?: Id; channelName?: string
  details?: { cities: string[]; stay: string | null; flights: string | null; pace: string[] }
  // Filled in by GET /api/v1/trips (the list), so a trip picker needs no second request per trip.
  memberCount?: number
  // Wave 3. The organizer starts as the creator and moves with `transfer_organizer`. Always present in what the server sends.
  organizerId?: Id
  applyPolicy?: ApplyPolicy
  // True while the trip is archived: read-only, and its Discord channel is free for a new trip. Absent (or false) otherwise. The list puts archived trips last.
  archived?: boolean
  // The secret half of the invite link. Sent only inside a TripView to a member, never in the trip list or to anyone else.
  inviteToken?: string
}
export type TripView = {
  trip: TripInfo; members: Member[]; collection: 'inactive' | 'active' | 'paused'
  epoch: number; scope: ReadScope | null; memory: MemorySnapshot
  accepted: AcceptedPlan | null; pending: Proposal[]
  // Wave 3. People who left or were removed. Their votes, notes, messages and split groups still name them: look a member ID up in
  // `members` first and here second, and show a person found only here as a former member ("Ben (left)"). Absent when nobody has left.
  formerMembers?: Member[]
  // The id of the newest entry of the shared AI chat (GET /trips/{t}/chat), 0 for an empty chat. When it grows, fetch the new entries.
  chatRevision?: number
}
export type NewTrip = Omit<TripInfo, 'id' | 'creatorId' | 'channelName' | 'memberCount' | 'organizerId' | 'applyPolicy' | 'archived' | 'inviteToken'>
export type TripDetails = NonNullable<TripInfo['details']>
// What `update_trip` may change. Every field is optional but at least one is required. `details` merges: a key that is present replaces
// that detail (`stay: null` clears it), a key that is absent stays as it was.
// `applyPolicy` may be changed by the organizer only.
export type TripPatch = {
  name?: string; firstDate?: string; lastDate?: string; timezone?: string
  details?: Partial<TripDetails>
  applyPolicy?: ApplyPolicy
}
export type SyncCommand =
  | { kind: 'collect'; scope: ReadScope }
  | { kind: 'pause' }
  | { kind: 'edit_memory'; memoryRevision: number; edit: MemoryEdit }
  | { kind: 'decide'; proposalId: Id; action: 'apply' | 'reject' }
  | { kind: 'confirm' | 'unconfirm'; planVersion: number }
  | ({ kind: 'update_trip' } & TripPatch)
  // Wave 3. Organizer only unless noted. All answer with the updated TripView.
  | { kind: 'transfer_organizer'; memberId: Id }
  | { kind: 'remove_member'; memberId: Id }
  // Replaces the invite token: every link made before it stops working. The new token comes back in TripView.trip.inviteToken.
  | { kind: 'rotate_invite' }
  // Read-only from now on; the Discord channel is released. `unarchive_trip` takes it back if no other trip has it meanwhile (409 CHANNEL_ALREADY_BOUND otherwise).
  | { kind: 'archive_trip' } | { kind: 'unarchive_trip' }
// Commands after which the caller can no longer read the trip, so they answer with a TripExit instead of a TripView.
// `leave_trip`: any member. `delete_trip`: the organizer; `confirmName` must equal the trip's name exactly.
export type ExitCommand = { kind: 'leave_trip' } | { kind: 'delete_trip'; confirmName: string }
export type TripExit = { tripId: Id; exit: 'left' | 'deleted' }
export type AsyncCommand =
  | { kind: 'summarize'; range: SummaryRange }
  | { kind: 'retry_import'; sourceId: Id }
  | { kind: 'plan'; base: Base; request: PlanRequest; replacesProposalId?: Id }
  | { kind: 'answer'; jobId: Id; text: string; optionId?: never }
  | { kind: 'answer'; jobId: Id; optionId: Id; text?: never }
export type Command = SyncCommand | AsyncCommand | ExitCommand

// Session and event identity enter through B. Ports below run inside the shared server.
export interface TripPort {
  list(actor: Actor): Promise<TripInfo[]>
  forChannel(actor: Actor, channelId: Id): Promise<TripInfo | null>
  create(actor: Actor, input: NewTrip, key: Id): Promise<TripInfo>
  // `invite` is the trip's current invite token (TripView.trip.inviteToken, the `invite=` of a join link). A member who is already in needs none.
  join(actor: Actor, tripId: Id, key: Id, invite?: string): Promise<TripView>
  view(actor: Actor, tripId: Id): Promise<TripView>
  proposal(actor: Actor, tripId: Id, proposalId: Id): Promise<Proposal>
  searchPlaces(actor: Actor, tripId: Id, query: string): Promise<Place[]>
  routeOptions(actor: Actor, tripId: Id, version: number, fromStopId: Id, toStopId: Id, modes: Mode[]): Promise<RouteOption[]>
  job(actor: Actor, tripId: Id, jobId: Id): Promise<Job>
  calendar(actor: Actor, tripId: Id, version: number): Promise<string>
  onMessage(channelId: Id, source: Source, media: ScopedSource['media']): Promise<JobRef | null>
  run(actor: Actor, tripId: Id, cmd: SyncCommand, key: Id): Promise<TripView>
  run(actor: Actor, tripId: Id, cmd: ExitCommand, key: Id): Promise<TripExit>
  run(actor: Actor, tripId: Id, cmd: AsyncCommand, key: Id, discordSource?: Source): Promise<JobRef>
}
export type PlaceFacts = {
  placeId: Id; openingIntervals: { start: string; end: string }[] | null
}
export interface MemoryPort {
  ingest(input: ScopedSource): Promise<void>
  snapshot(tripId: Id): Promise<MemorySnapshot>
  edit(actor: Actor, tripId: Id, atRevision: number, edit: MemoryEdit): Promise<void>
  summarize(tripId: Id, range: SummaryRange, allowedSources: Source[]): Promise<Extract<Outcome, { kind: 'summary' }>>
  searchPlaces(tripId: Id, query: string): Promise<Place[]>
  facts(placeId: Id, date: string, timezone: string): Promise<PlaceFacts>
}
export interface TranscriptionPort {
  transcribe(input: { sourceId: Id; audio: Uint8Array }): Promise<{ text: string; sourceId: Id }>
}
export type GenerationInput = {
  trip: TripInfo; members: Member[]; memory: MemorySnapshot; accepted: AcceptedPlan | null
  request: PlanRequest; requestSourceId: Id; editing: Proposal | null
  answers: (Source & { selectedOption?: PlanningOption })[]
}
export type DraftResult =
  | { kind: 'drafted'; preview: Itinerary; sourceIds: Id[]; warnings: Warning[] }
  | { kind: 'patch'; changes: ManualChange[]; sourceIds: Id[]; warnings: Warning[] }
  | Extract<Outcome, { kind: 'clarify' }>
export interface PlannerPort {
  generate(input: GenerationInput): Promise<DraftResult>
}
export interface ReviewPort {
  accepted(tripId: Id): Promise<AcceptedPlan | null>
  pending(tripId: Id): Promise<Proposal[]>
  get(tripId: Id, proposalId: Id): Promise<Proposal>
  propose(tripId: Id, base: Base, draft: Exclude<DraftResult, {kind: 'clarify'}>, replacesProposalId?: Id): Promise<Proposal>
  decide(actor: Actor, tripId: Id, proposalId: Id, action: 'apply' | 'reject', key: Id): Promise<void>
  setConfirmation(actor: Actor, tripId: Id, version: number, confirmed: boolean, key: Id): Promise<void>
  calendar(tripId: Id, version: number): Promise<string>
}
export interface ModelPort {
  generate(input: {
    task: 'extract' | 'ground' | 'summarize' | 'draft' | 'revise'; instruction: string; text: string; images?: string[]
    jsonSchema: Record<string, unknown>
  }): Promise<unknown>
}
export interface RoutesPort {
  options(fromPlaceId: Id, toPlaceId: Id, departAt: string, modes: Mode[]): Promise<RouteOption[]>
}

// Additions for B1 (identity, trip lifecycle, jobs). Nothing above this line changed.
// A short-lived download URL for one accepted version, minted for one member (`{origin}/calendar/{tripId}.ics?...`).
export type CalendarLink = { url: string; expiresAt: string }
// Codes the server sends in ApiError['error'].code.
export type ApiErrorCode =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'INVALID_INPUT' | 'INFEASIBLE' | 'UNSUPPORTED_COMMAND' | 'INTERNAL'
  | 'STALE_BASE' | 'ALREADY_DECIDED' | 'KEY_REUSED' | 'IMPORT_NOT_RETRYABLE' | 'UPSTREAM_UNAVAILABLE'
  | 'CHANNEL_ALREADY_BOUND' | 'CHANNEL_CHECK_UNAVAILABLE' | 'AUTH_NOT_CONFIGURED' | 'MEDIA_UNAVAILABLE' | 'RATE_LIMITED'
  | 'TRIP_DAYS_IN_USE' | 'TRIP_DATES_CHANGED'
  // Wave 3. ORGANIZER_ONLY 403: an organizer-only action (or applying under the `organizer` policy) by someone else. TRIP_ARCHIVED 409: the trip is read-only.
  // INVITE_INVALID 403: join without the current invite token. ORGANIZER_MUST_TRANSFER 409: the organizer cannot leave or be removed while others
  // remain. LAST_MEMBER 409: the only member cannot leave (archive or delete instead).
  | 'ORGANIZER_ONLY' | 'TRIP_ARCHIVED' | 'INVITE_INVALID' | 'ORGANIZER_MUST_TRANSFER' | 'LAST_MEMBER'

// Wave 1 additions. GET /api/v1/channels/{channelId}: what the create-trip screen shows instead of a raw channel ID.
export type ChannelInfo = {
  channelId: Id
  // Discord's names, only when the server could look them up and this person can read the channel; otherwise null.
  name: string | null; guildName: string | null
  // Whether this person can read the channel. Null when the server cannot check (no bot token).
  canRead: boolean | null
  // True when `name` and `canRead` came from Discord. False means only the ID is known.
  resolved: boolean
  // The channel already has a trip. `tripId` is set only when this person is a member of it.
  hasTrip: boolean; tripId?: Id
  // Why the names are missing, in words for the person, when `resolved` is false.
  note?: string
}

// Wave 3. The shared AI chat of a trip: GET /api/v1/trips/{t}/chat?before=<id>&limit=50. One log per trip, the same for every member; the server
// writes it where `plan` and `answer` are handled. Entries are never changed after they are written. `id` is a decimal integer that grows with
// every entry of the trip (compare with Number(id)); `chatRevision` in TripView is the newest one. A turn is the entries that share a `jobId`.
export type ChatEntry = { id: Id; at: string } & (
  // A member's message to the AI. `answers` is the clarify job whose question it answers. `context` is the day and window it was about.
  | { kind: 'message'; memberId: Id; jobId: Id; text: string; context?: PlanContext; answers?: Id }
  // A member's pick: an option of a clarify question (`answers`) or of a saved poll (`context.selectedOption`).
  | { kind: 'pick'; memberId: Id; jobId: Id; optionId: Id; label: string; context?: PlanContext; answers?: Id }
  // The AI asks a question; with `options` it is an A/B/C choice. Answer with the `answer` command and this `jobId`.
  | { kind: 'clarify'; jobId: Id; question: string; options?: PlanningOption[] }
  // The AI's result: a pending change. Read it with GET /trips/{t}/proposals/{proposalId} (its status says whether it was applied or kept).
  | { kind: 'proposal'; jobId: Id; proposalId: Id }
  // The job's progress line. `working` is written when the request is accepted, with the steps the app shows; a job that ended without a result
  // writes `failed` or `cancelled` (with the error). A `working` entry with no later entry of the same jobId is still running.
  | { kind: 'status'; jobId: Id; state: 'working'; steps: string[] }
  | { kind: 'status'; jobId: Id; state: 'failed'; error: { code: string; message: string } }
  | { kind: 'status'; jobId: Id; state: 'cancelled' }
)
// Newest-last. Without `before` it is the newest `limit` entries; with `before` it is the `limit` entries just before that id. Both come in
// ascending order. `hasMore` says older entries exist; the next page is `before = entries[0].id`.
export type ChatPage = { entries: ChatEntry[]; hasMore: boolean; revision: number }
```

</details>
