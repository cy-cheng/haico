# 操作說明（受試者看的）

你是今天來試用的受試者。所有操作都用這一個指令（下面寫成 `study`）：

```
milestone4/agent-lab/study/study <你的編號> <指令> ...
```

例如你的編號是 p1，就是 `milestone4/agent-lab/study/study p1 channel`。

**規則**：只能用這個指令操作。不要讀任何原始碼或這個資料夾裡的其他檔案，不要用 curl 或直接呼叫任何網址。像真的使用者一樣，從畫面和 AI 的回覆學怎麼用。

## 流程控制（測試者的部分）

```
study p1 card                 # 看你的人物和設定卡（隨時可以再看）
study p1 begin                # 開始第一種方式（測試者幫你準備好環境、貼好朋友的聊天）
study p1 task 1 start         # 開始某一步，會告訴你這一步的情境；開始計時
study p1 task 1 done 5 4 "差在哪、為什麼這樣打"   # 做完這一步，打兩個 1–7 分：好不好做、結果跟你想的一不一樣
study p1 survey               # 看短問卷題目；回答：study p1 survey 3 5 6 4 5 5 "一兩句整體感想"
study p1 switch               # 換第二種方式
study p1 finish               # 全部做完
study p1 status               # 現在在哪一步
```

## 邊做邊講（一定要做，寫角色說出口的話）

每一個會改變東西的動作（在群組發言、按按鈕、填表單、在網頁上點、打字、開網頁）**之前**先記：

```
study p1 before "<這個角色會說出口的一句話，像邊做邊講>" "<我要做什麼>" "<我預期會得到什麼>"
```

做完、看到結果**之後**記：

```
study p1 after "<實際得到什麼：AI 回了什麼、畫面出現什麼>" "<跟預期的落差；沒有就寫「沒有」>"
```

- 一組 before／after 中間可以有好幾個動作（例如打字＋按送出）。看畫面、看頻道、等待不用記。
- 沒有 before 就不能動手；before 之後要先寫 after 才能再寫下一個 before。
- **AI 的輸出要寫清楚**：它說了什麼、做了什麼、哪裡對、哪裡錯、漏了什麼、多了什麼、有沒有照你說的做、你信不信它。

## 群組聊天（Discord，你是 Alex）

```
study p1 channel [--last 15]            # 看群組（訊息編號、機器人的卡片和 [按鈕]、只有你看得到的私訊）
study p1 say "訊息"                       # 以 Alex 發言；"@Waymark" 會標到機器人
study p1 say "訊息" --reply <訊息編號>      # 回覆某則訊息
study p1 press <訊息編號> "<按鈕文字>"       # 按卡片上的按鈕（也可以用 emoji 或 /正規表示式/）
study p1 submit <訊息編號> 欄位=內容 ...     # 送出按鈕打開的表單
study p1 settle                          # 等機器人做完事（AI 可能要 10–60 秒）
```

## 網頁

這一半能用哪些網頁，`begin`／`switch` 時會告訴你：`waymark`（Waymark App）或 `claude`（Claude 對話）＋ `notes`（共用筆記）。

```
study p1 web open <網頁>                    # 打開
study p1 web look <網頁> [text]             # 看畫面（無障礙樹；加 text 是純文字）
study p1 web click <網頁> "<按鈕或文字>" [--nth N]   # 點："Apply"、"button: Apply"、"tab: Map"、"text: Day 1"、"/正規表示式/"
study p1 web type <網頁> "<欄位名稱或提示字>" "<內容>" [--enter]   # 在欄位裡打字（會取代原本的內容）
study p1 web scroll <網頁> [600]            # 捲動（負數往上）
study p1 web key <網頁> Enter
study p1 web wait <網頁> [秒數] [--until "文字"] [--gone "文字"]   # 等 AI 回覆，例如 --gone "Claude is thinking"
study p1 web shot <網頁>                    # 截圖；再用 Read 打開印出來的 PNG 看
```

- Claude 對話：在 "Message Claude" 欄位打字加 `--enter` 送出；回覆要等，用 `web wait claude 120 --gone "Claude is thinking"`。回覆很長的時候用 `web look claude text` 看，換行和表格比較清楚。
- 共用筆記：在 "Shared notes" 欄位打字會自動存檔；`web type` 會取代整份內容，所以要改的話，先 `web look notes text` 看原本的內容，再把整份改好的內容打進去。
- 畫面看不懂、排版或地圖很重要的時候就截圖來看。

## 卡住的時候

像真的人一樣先試最直覺的做法。一件事試了三種合理的方法還不行，就記下來（before／after 寫清楚），然後往下做。測試者不會給提示。
