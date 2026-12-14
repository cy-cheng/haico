# 準備頻道

這裡的工具負責「每個人看到的都一樣」的部分：貼朋友的聊天、讓假帳號投票、在編輯頻道放出事先寫好的修改。設定檔在 [../scenarios/](../scenarios/)，當天流程在 [../protocol.md](../protocol.md)。

標【人工】的只能手動做，其他都是指令。

| 工具 | 做什麼 | 多久 |
|---|---|---|
| `post-chat.mjs` | Mia、Ben、Chloe 照順序貼那天的 14 則聊天（Waymark 的頻道會先打開收集） | 大約 30 秒 |
| `vote.mjs` | 只用在 Waymark 的頻道：假帳號在地點卡片上投票 | 1 到 3 分鐘（要等 Waymark 讀完聊天） |
| `edit-fixture.mjs` | 寫出 Waymark 編輯頻道用的事先寫好的回答，印出放上伺服器的指令 | 馬上 |
| `edit-setup.mjs` | 編輯頻道。Waymark：加地點、做出第 1 版（大家同意的行程）並套用。Discord＋Claude：Mia 貼出大家同意的行程 | Waymark 1 到 2 分鐘，Discord＋Claude 5 秒 |
| `edit-trigger.mjs` | 編輯頻道裡 Mia 提出兩個要求。Waymark：她 @Waymark，等事先寫好的修改卡片出來。Discord＋Claude：她再貼 Claude 的回覆 | Waymark 30 到 60 秒，Discord＋Claude 5 秒 |
| `dev/sim-bridge.mjs` | 只在排練用：讓上面的工具對 Discord 模擬器跑，不碰真的 Discord | |

- 每個工具都要 `--scenario <設定檔>` 和 `--env <假帳號設定檔>`；加 `--help` 看用法。
- `--way waymark` 或 `--way claude` 指定是哪一種方式的頻道。不寫的話，設定檔裡有 `WAYMARK_URL` 就當成 Waymark；`edit-trigger.mjs` 一定要寫。
- 要 Node 24 以上，不用裝套件。貼訊息透過 `milestone3/tools/discord-live/persona-cli.mjs`。token 和登入資訊不會印出來。

## 1. 第一次設定（只做一次）

1. 【人工】測試用的 Discord 伺服器，只拿來做這個。打開開發者模式才能複製 ID。
2. 【人工】三個假帳號 Mia、Ben、Chloe：各開一個 Discord 應用程式，照 `milestone3/tools/discord-live/README.md` 的「One-time human setup」第 2 步做：Bot 分頁按 Reset Token（存起來寫進設定檔），用 `https://discord.com/oauth2/authorize?client_id=<APPLICATION_ID>&scope=bot&permissions=68608` 邀進伺服器。名字要剛好是 Mia、Ben、Chloe。這些工具只貼訊息，不用開 Message Content intent。
3. 【人工】Alex 測試帳號：一般的 Discord 帳號（不是機器人），每個受試者都用它。它負責建 Waymark 的行程、登入網頁。只在測試的筆電上登入，用乾淨的瀏覽器設定檔。
4. 【人工】Waymark 機器人已經在伺服器裡；它的 user ID 寫進設定檔的 `WAYMARK_BOT_ID`。
5. 伺服器上的兩個開關（主機的 `/opt/waymark/.env`，改完 `docker compose up -d`）：

   ```
   WAYMARK_TEST_PERSONA_BOTS=<Mia 的 bot ID>,<Ben 的 bot ID>,<Chloe 的 bot ID>   # 假帳號的訊息算成群組成員說的
   WAYMARK_STUDY_FIXTURES=/data/study-fixtures                                   # 編輯頻道用的事先寫好的回答
   ```

   log 裡要看到 `WAYMARK_TEST_PERSONA_BOTS is on` 和 `WAYMARK_STUDY_FIXTURES is on (...)`。放回答的資料夾要讓容器裡的 node（uid 1000）寫得進去：

   ```
   ssh <user@server> 'sudo mkdir -p /opt/waymark/data/study-fixtures && sudo chown -R 1000:1000 /opt/waymark/data/study-fixtures'
   ```

   容器裡的 `/data` 就是主機的 `/opt/waymark/data`。全部做完要關掉，見第 6 節。
6. 假帳號的登入要在主機上做：`seed-personas.ts` 要寫進 `/opt/waymark/data/waymark.sqlite`，所以主機上要有這個 repo（`milestone3` 裡跑過 `npm ci`）和 Node 24。伺服器開著也可以跑。寫出來的登入檔用 `scp` 傳到跑工具的筆電，權限 600（裡面是能用的登入資訊）。
7. 【人工】claude.ai：我們的帳號登入在測試筆電上，Sonnet 5.5、開 high，用暫時對話。
8. 第一次用某個模板前，先對真的伺服器跑一次第 3 節，確認地點都找對（見 [../scenarios/README.md](../scenarios/README.md)「地點名字」）。最好在試跑前做完。

## 2. 假帳號設定檔

每個頻道一份。裡面有 token，放在 repo 外面，不要放進繳交的檔案。格式和 `milestone3/tools/discord-live/README.md` 一樣：

```
DISCORD_CHANNEL_ID=<這個頻道的 ID>
PERSONA_MIA_TOKEN=<Mia 的 bot token>
PERSONA_BEN_TOKEN=<Ben 的 bot token>
PERSONA_CHLOE_TOKEN=<Chloe 的 bot token>
# 只有 Waymark 的頻道要下面四行（沒有 WAYMARK_URL 的設定檔，工具會當成 Discord＋Claude 的頻道）：
WAYMARK_URL=https://waymark.csie.org
WAYMARK_BOT_ID=<Waymark 機器人的 user ID>
PERSONAS_FILE=/絕對路徑/這個頻道/personas.json    # seed-personas.ts --out 寫出來的
WAYMARK_TRIP_ID=<tripId>
```

## 3. 每個人的四個頻道

照 [../schedule.md](../schedule.md) 看他的排法和模板：哪一天用 Waymark、哪一天用 Discord＋Claude。設定檔用他的模板那一天，例如台北、Waymark 排第一天，就是 `taipei-day1.json`。

頻道名稱用編號開頭，例如 `03-waymark-day1`、`03-waymark-edit`、`03-claude-day2`、`03-claude-edit`。前一天就可以全部準備好。

### Waymark 的兩個頻道

排那天的頻道和編輯頻道各有自己的頻道和行程，兩個都做 1 到 3：

1. 【人工】開頻道。成員：Alex、三個假帳號、Waymark 機器人。
2. 【人工】建行程：用 Alex 登入網頁（用 Discord 登入，Create trip，用 ID 選頻道）。名稱、日期、時區照設定檔的 `trip`，例如「台北初訪」、2027-05-15 到 2027-05-15、`Asia/Taipei`。只建那一天。連好之後 Waymark 會貼歡迎卡片。
3. 假帳號登入（在主機上，repo 裡；每個頻道各做一次）：

   ```
   cd milestone3
   node --import tsx tools/discord-live/seed-personas.ts --db /opt/waymark/data/waymark.sqlite --list-trips        # 找 tripId
   node --import tsx tools/discord-live/seed-personas.ts --db /opt/waymark/data/waymark.sqlite --trip <tripId> \
     --persona <Mia 的 bot ID>:Mia --persona <Ben 的 bot ID>:Ben --persona <Chloe 的 bot ID>:Chloe --out ~/study/<頻道名稱>/personas.json
   ```

   把那個檔案 `scp` 到筆電，放在這個頻道的設定檔旁邊，寫好設定檔（第 2 節）。

排那天的頻道（在 `milestone4/user-study/tools` 裡跑）：

```
node post-chat.mjs --scenario ../scenarios/taipei-day1.json --env <設定檔>     # 打開收集，再貼 14 則聊天
node vote.mjs      --scenario ../scenarios/taipei-day1.json --env <設定檔>     # 等地點卡片出來，再投票
```

看一眼頻道和網頁：聊天裡的 6 個地點都有卡片、投票都在、沒有多出來或沒找到的卡片（多的在網頁上刪掉）。他自己的要求那個地點這時候還沒有，第 4.1 步才由他加。

編輯頻道：

```
node edit-fixture.mjs --scenario ../scenarios/taipei-day1.json --out /tmp/study/<tripId>.json --trip <tripId> --host <user@server>
#   照它印出來的 scp、chown、rm .used 指令依序做
node edit-setup.mjs   --scenario ../scenarios/taipei-day1.json --env <編輯頻道的設定檔>
node edit-trigger.mjs --scenario ../scenarios/taipei-day1.json --env <編輯頻道的設定檔> --way waymark
```

- `edit-setup.mjs` 加入地點、請 Waymark 排第一版（事先寫好的第 1 個回答），確認跟大家同意的行程一模一樣才套用，不一樣就停下來、不套用。
- `edit-trigger.mjs` 讓 Mia @Waymark 提出兩個要求，等修改卡片出來，確認是事先寫好的那份（只改了晚餐）。之後主機上 `cat /opt/waymark/data/study-fixtures/<tripId>.used` 應該有 2 行。
- 第 4.4 步開始時修改卡片就要在頻道裡，所以準備時就跑完。卡片不要按。
- 事先寫好的回答用完之後，再請 Waymark 改就是真的模型在回答，所以受試者在第 4.4 步自己再問 Waymark 是可以的。

### Discord＋Claude 的兩個頻道

1. 【人工】開兩個頻道，Waymark 機器人不能看到：在頻道（或放它們的分類）把 Waymark 機器人的「檢視頻道」權限關掉。不用建行程。
2. 設定檔只要 `DISCORD_CHANNEL_ID` 和三個 `PERSONA_*_TOKEN`。
3. 跑：

   ```
   node post-chat.mjs    --scenario ../scenarios/taipei-day2.json --env <排那天的設定檔>
   node edit-setup.mjs   --scenario ../scenarios/taipei-day2.json --env <編輯頻道的設定檔>                # Mia 貼大家同意的行程，也會印出來
   node edit-trigger.mjs --scenario ../scenarios/taipei-day2.json --env <編輯頻道的設定檔> --way claude   # Mia 的要求，再貼 Claude 的回覆
   ```

4. 【人工】開兩份共用筆記，標題寫編號：一份空白（第 4.1 到 4.3 步用），一份貼上 `edit-setup.mjs` 印出來的行程（第 4.4 步用）。

Claude 回覆前面的那句是「我問了 Claude，它給我這個：」，要換的話用 `--intro`。

### 練習頻道（大家共用，做一次）

【人工】兩個頻道，一個有 Waymark（建一個行程，日期隨便），一個沒有。內容是台南半天：一家午餐、一家茶店，三則聊天。用 persona-cli 貼，例如：

```
cd milestone3/tools/discord-live
PERSONA_ENV=<練習頻道的設定檔> ./persona-cli.sh say mia "下午去台南，午餐想吃阿村牛肉湯"
PERSONA_ENV=<練習頻道的設定檔> ./persona-cli.sh say ben "吃完想去喝雙全紅茶"
PERSONA_ENV=<練習頻道的設定檔> ./persona-cli.sh say chloe "好，五點前要回到車站"
```

被受試者改亂了就重新開一個。

## 4. 出問題時

- `edit-setup.mjs` 說排行程失敗，或排出來的不是大家同意的行程：這個行程先不要用。到網頁上把待處理的修改拒絕，找出原因（伺服器上沒有回答檔或檔名不對；地點名字要加 `resolvedName`），用 `edit-fixture.mjs` 重寫、重新複製、刪掉 `.used`，再跑一次。如果第一版已經是真的模型排的，就開一個新的行程，用過的回答不會再用一次。
- `edit-trigger.mjs` 說沒有修改卡片出來：Waymark 可能反問問題，或直接用文字回答，沒有排行程。用 Mia 再說一次（`PERSONA_ENV=<設定檔> ./persona-cli.sh say mia "@Waymark ..."`）。如果已經排過一次，第 2 個回答就用掉了：看 `<tripId>.used`，必要時在回答檔最後再加一份同樣的修改，重新複製。
- 伺服器 log：`Study fixture: trip <id> used canned answer N of M.` 是用掉了第幾個回答；`Study fixture FAILED for trip <id>: ...` 是回答套不上去，那次排行程會失敗，不會改用真的模型。

## 5. 排練（不用真的 Discord）

模擬器（`milestone3/tools/discord-sim`）只假裝 Discord；讀訊息、排行程、Google 地點和交通都是真的（會花一點錢，要有 `milestone3/.env`）。每個指令開一個終端機：

```
cd milestone3
mkdir -p /tmp/study-sim/fixtures
WAYMARK_STUDY_FIXTURES=/tmp/study-sim/fixtures node --env-file=.env --import tsx tools/discord-sim/sim.ts --port 4100 --api-port 4200 \
  --out /tmp/study-sim --cast mia:Mia,alex:Alex,ben:Ben,chloe:Chloe --trip-name "台北初訪" --timezone Asia/Taipei \
  --first-date 2027-05-15 --last-date 2027-05-15 --channel-name taipei-edit --cities Taipei
cd ../milestone4/user-study/tools
node dev/sim-bridge.mjs --sim http://127.0.0.1:4100 --out /tmp/study-sim/bridge          # 寫出 /tmp/study-sim/bridge/env.personas 和 personas.json
node edit-fixture.mjs --scenario ../scenarios/taipei-day1.json --out /tmp/study-sim/fixtures/<tripId>.json --trip <tripId>    # tripId 模擬器會印出來
node edit-setup.mjs   --scenario ../scenarios/taipei-day1.json --env /tmp/study-sim/bridge/env.personas
node edit-trigger.mjs --scenario ../scenarios/taipei-day1.json --env /tmp/study-sim/bridge/env.personas --way waymark
cd ../../../milestone3/tools/discord-sim && ./sim-cli.sh channel      # 看修改卡片（Apply / Keep original）
```

排那天的頻道（`post-chat.mjs`、`vote.mjs`）用第二個模擬器（port 4101、4201，bridge 用 `--port 4301`）。

## 6. 做完之後

每個人做完：

1. 先存下要的東西（錄影、最後的行程、摘要）。
2. 【人工】Waymark 的兩個頻道：行程在網頁上封存（或留著），頻道刪掉或隱藏。行程不能重設，下一個人用新的頻道和行程。伺服器上這兩個行程的 `<tripId>.json`、`<tripId>.used` 可以刪。
3. 【人工】Discord＋Claude 的兩個頻道刪掉或隱藏；共用筆記存成文字後刪掉；Claude 的暫時對話關掉。
4. 筆電上的 Discord 和網頁登出 Alex，清掉瀏覽器設定檔。
5. 假帳號的登入 7 天沒用會過期（最多 30 天），重複用的頻道隔太久要再跑一次 `seed-personas.ts`。

全部做完：

- 主機 `/opt/waymark/.env` 拿掉 `WAYMARK_STUDY_FIXTURES` 和 `WAYMARK_TEST_PERSONA_BOTS`，`docker compose up -d`。
- 刪掉 `/opt/waymark/data/study-fixtures`、所有假帳號設定檔和登入檔。
