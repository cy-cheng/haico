# 模擬受試者（AI）跑 user study

照 [HUMAN_SPEC.md](../../user-study/HUMAN_SPEC.md) 的流程，讓 AI subagent 扮演受試者，兩種方式各排一天。**結果是 AI 模擬，不是真人資料**，只用來先找問題、試流程。

## 環境

每位受試者一個 slot，可以同時跑：

- Waymark：本機的真伺服器（milestone3 現在的程式、全新資料庫），模型和 Google Places／Routes 都是真的呼叫（`milestone3/.env`）。
- Discord：模擬頻道（`milestone3/tools/discord-sim`），受試者只能以 Alex 發言；Mia、Ben、Chloe 的訊息由 `study.mjs`（測試者）照模板貼。
- 網頁（無頭瀏覽器，1280×800）：Waymark App（AI Chat 和 Discord 照原本的設計分開）；對照組是 Claude 對話頁和共用筆記。
- 對照組：同樣的模擬頻道但沒有 Waymark 機器人（`sim.ts --no-bot`）；Claude 是 `claude -p`，Sonnet 5.5、effort high，只開網路搜尋，不讀 CLAUDE.md 和記憶，每個人一個新對話（`chat-server.mjs`）。

連接埠：slot N 用 41N0（頻道）、42N0（Waymark API 和 App）、43N0（瀏覽器）、44N0（Claude 對話和筆記）。

## 檔案

| 檔案 | 作用 |
|---|---|
| `study` / `study.mjs` | 受試者唯一的操作指令，也是測試者：開環境、貼朋友聊天、出每一步的情境、計時、收分數和問卷、記錄每個動作 |
| `TOOLS.md` | 給受試者的操作說明（`study <編號> help`） |
| `participants/*.json` | 人物卡、旅遊設定、排法（哪一半用哪種方式排哪一天） |
| `scenarios/*.json` | 朋友的聊天、第 2 步的假討論、第 4 步 Mia 的修改（從 TEMPLATES.md 抄來；要求對照表和參考行程不放這裡） |
| `chat-server.mjs` | 對照組的 Claude 對話頁和共用筆記 |
| `build-record.mjs` | 把一次的紀錄整理成 `RECORD-actions.md` |
| `export.py` | 把對話和結果存成 Markdown：`python3 export.py p1 ../../user-study/results/S01` |
| `snapshot.mjs` | 把 Waymark 最後的樣子存成靜態網頁（真的 App 畫面，用 `milestone3/tools/discord-sim/view.ts` 唯讀重開那一次的資料庫）：`node snapshot.mjs p1 ../../user-study/results/S01/waymark-app` |

每次的輸出在 `runs/study/<編號>/`：`events.jsonl`（每個動作）、`state.json`（時間、分數、問卷）、`half1/`、`half2/`（頻道紀錄、資料庫、截圖、Claude 對話、筆記）、受試者寫的 `REPORT.md`、整理好的 `RECORD-actions.md`。整理後的結果寫在 `milestone4/user-study/results/S01.md` 這類檔案（S 開頭，標明是模擬）。

## 跑一位

```sh
# 第一次或 App 有改：輸出網頁版 App
cd milestone3/apps/mobile && EXPO_PUBLIC_WEB_SAME_ORIGIN=1 npx expo export --platform web --output-dir ../../../milestone4/agent-lab/.web
# 派一個 subagent（sonnet、effort medium），只給它編號和流程，要它先讀 `study <編號> help` 和 `study <編號> card`
# 跑完之後
node milestone4/agent-lab/study/build-record.mjs p1
```

重跑同一位之前先刪掉 `runs/study/<編號>/`。
