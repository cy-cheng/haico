# Agent lab：讓沒有背景的 subagent 實際操作 Waymark

用途：在找真人受試者之前，先讓「完全不知道 Waymark 怎麼做的」AI 測試員扮演一群朋友，實際用 Discord 和 App 完成任務，
找出卡住、誤解和錯誤的地方。**這不是使用者研究資料**（M4 規格 §F 禁止用 AI 取代受試者），只當作前導測試與除錯。

## 組成
| 檔案 | 作用 |
|---|---|
| `lab` | `lab <slot> up/down/status/discord/app`。每個 slot（1–5）是一套獨立環境：真的 Waymark 伺服器（真模型、真 Google Places/Routes、全新 SQLite）＋模擬 Discord（`milestone3/tools/discord-sim`）＋無頭瀏覽器裡的網頁 App |
| `browser.mjs` | 常駐的 Playwright 瀏覽器，每位成員一個手機尺寸頁面；回傳無障礙樹、頁面錯誤、API 4xx/5xx |
| `app-cli.mjs` | 給測試員的 App 指令：`open/look/click/type/scroll/key/shot` |
| `TOOLS.md` | 測試員唯一的說明書：只講怎麼操作，不講系統怎麼做 |
| `missions/*.md` | 任務：A 從零到確認行程（英文）、B 修改已確認的行程（中文）、C 主要用 App |
| `runs/slotN/` | 每次執行的產出：`REPORT.md`、`transcript.json`、`app-actions.log`、截圖、`sim.log` |

連接埠：slot N 用 41N0（聊天控制）、42N0（API 與 App）、43N0（瀏覽器）。

## 使用
```sh
# 第一次或 App 有改動時：輸出網頁版 App
cd milestone3/apps/mobile && EXPO_PUBLIC_WEB_SAME_ORIGIN=1 npx expo export --platform web --output-dir ../../../milestone4/agent-lab/.web
# 派一位測試員（Claude Code subagent）：只給它 TOOLS.md 和一份 mission，並要求不讀原始碼
```
需要 `milestone3/.env` 裡的 OpenRouter 與 Google 金鑰；每次執行都會產生真實 API 費用。Playwright 自帶的 Chromium 版本不符時，
`browser.mjs` 會改用系統的 `google-chrome-stable`（無頭，不開視窗），也可用 `LAB_CHROME` 指定。
