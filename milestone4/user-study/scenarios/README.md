# 設定檔

三個模板，每個兩天，共六份：`taipei-day1.json`、`taipei-day2.json`、`penghu-day1.json`、`penghu-day2.json`、`yilan-day1.json`、`yilan-day2.json`。內容和 [TEMPLATES.md](../TEMPLATES.md) 一樣，這裡是給 [tools/](../tools/) 讀的格式。改了 TEMPLATES.md 要一起改這裡，反過來也是。

聊天是繁體中文；`en` 是給報告用的英文翻譯。

## 檔案裡有什麼

- `id`、`template`（模板名稱）、`day`（第一天／第二天）、`city`。
- `trip`：Waymark 行程的名稱、時區和日期。Waymark 的行程只建這一天，`firstDate`、`lastDate` 都等於 `date`。`stay`、`pace`、`transport` 抄自設定卡。
- `members`：`mia`、`ben`、`chloe` 是假帳號，`alex` 是受試者。
- `chat`：第 4.1 到 4.3 步用。
  - `messages`：朋友的 14 則聊天；`n` 是順序，`from` 是誰說的。post-chat.mjs 照順序貼。
  - `places`：聊天裡的 6 個地點，加上設定卡上他自己的要求那個地點。`key` 是檔案裡用的代號；`query` 是聊天裡的寫法；`googleName` 是預期在 Google 上的名字；`mentionedIn` 是哪幾則訊息提到；`role` 標出「不該排」和「自己的要求」那兩個。
  - `screenshotPlace`：貼文截圖的地點，只寫了類型和區域，做截圖時挑一間 Google Maps 找得到的。
  - `requirements`：8 個要求，和 TEMPLATES.md 的表一樣；`source` 是哪幾則訊息說的（自己的要求寫「設定卡」）；`check` 是怎麼算做到；`rule` 是同一條規則寫成資料。
  - `referencePlan`：參考行程，8 個要求全部做到。
  - `votes`：假帳號在地點卡片上的投票，vote.mjs 用，照每個朋友在聊天裡說的投。不投他自己的要求那個地點，因為那個到第 4.1 步才會加進來。
- `edit`：第 4.4 步用。
  - `baseItinerary`：大家同意的行程，就是參考行程。
  - `request`：Mia 的兩個要求（改晚餐、拿掉一站）。
  - `omitted`、`omissionNote`：AI 故意沒做的那一項（拿掉一站）。
  - `waymarkProposal`：Waymark 的修改卡片。`changes` 只有改晚餐一項，`resultItinerary` 是改完的行程。
  - `claudeReply`：Discord＋Claude 那邊 Mia 貼的 Claude 回覆，`resultItinerary` 和 Waymark 那邊一樣。

## 改了之後要檢查

```
cd ../tools
node edit-fixture.mjs --scenario ../scenarios/taipei-day1.json --out /tmp/check.json
```

它把 `changes` 套到 `baseItinerary` 上，看結果是不是 `resultItinerary`；Claude 回覆的行程不一樣也會警告。兩種方式看到的修改要一模一樣。

## 地點名字

Waymark 用 Google 的資料幫地點命名，不一定和 `googleName` 一樣。工具會比對 `googleName`、括號裡的中文名和 `query`，比對不上就停下來，印出該加的 `resolvedName`。所以試跑前要對真的伺服器跑一次 edit-setup.mjs（[tools/SETUP.md](../tools/SETUP.md) 第 3 節），確認每個地點都找對：

- 找到的名字不一樣、但地點是對的：在那個地點加 `"resolvedName": "Google 上的名字"`；也可以加 `"aliases": ["別的寫法"]`，只用來比對。
- 找到的地點不對：換 `query`，或換一個好找的地點（TEMPLATES.md 一起改）。

比較需要看一下的：沒有英文名的店（礦工食堂、樂山溫泉拉麵、渡小月），和龜山島（聊天裡寫的是賞鯨，Google 找到的是島）。

## 用自己的旅行

複製最接近的模板那兩份，照 TEMPLATES.md 的格式改：每天 14 則聊天（Mia 5 則、Ben 5 則、Chloe 4 則）、6 個地點、8 個要求、參考行程、Mia 要拿掉的那一站。朋友的名字一律換成 Mia、Ben、Chloe。改完跑上面的檢查，再對真的伺服器試跑一次。

自己的旅行的檔案不要放進 git，用完就刪。
