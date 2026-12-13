# Questionnaires and interview guide / 問卷與訪談大綱

Written as question lists to paste into Google Forms. Settings for all forms: **do not collect email addresses; do not require sign-in; no file upload.** Each form starts with a short-answer field "Participant code / 受試者編號" (P0 to P8), filled by the facilitator. Post-condition forms also have "Way / 方式" (第一種方式 / 第二種方式) filled by the facilitator; the facilitator maps it to W or B using `schedule.md`. Never show the labels W or B, or "Waymark" as a tool name in a form.

Wording note for the scales: the items say "this way of planning" (這個規劃方式), meaning everything the participant just used (the channel plus the tools).

---

## A. Background form / 背景問卷 (2 min)

Intro text on the form: 「這份問卷不會問姓名或帳號。 / This form does not ask for your name or account.」

| # | zh | en | Response format |
|---|---|---|---|
| A0 | 受試者編號 | Participant code | Short answer (facilitator fills) |
| A1 | 你的年齡區間 | Your age range | Single choice: 18–24 / 25–34 / 35–44 / 45 以上 (45+) / 不想回答 (prefer not to say) |
| A2 | 你多常規劃旅行（自己或和別人一起）？ | How often do you plan trips (alone or with others)? | Single choice: 一年少於 1 次 (less than once a year) / 一年 1–2 次 (1–2 times a year) / 一年 3–5 次 (3–5 times a year) / 一年 6 次以上 (6+ times a year) |
| A3 | 過去一年內，你有沒有在聊天群組裡和朋友或家人一起規劃過旅行？ | In the past year, did you plan a trip with friends or family in a group chat? | Single choice: 有 (yes) / 沒有 (no) |
| A4 | （若 A3 選「有」）大約幾趟？ | (If yes) About how many trips? | Single choice: 1 / 2–3 / 4 以上 (4+) |
| A5 | 你多常使用 AI 聊天機器人（如 ChatGPT、Claude、Gemini）？ | How often do you use AI chatbots (e.g. ChatGPT, Claude, Gemini)? | Single choice: 從來沒有 (never) / 每月少於 1 次 (less than monthly) / 每月數次 (a few times a month) / 每週數次 (a few times a week) / 每天 (daily) |
| A6 | 你對 Discord 的熟悉程度？ | How familiar are you with Discord? | Linear scale 1–5; 1 = 完全不熟 (not at all familiar), 5 = 非常熟 (very familiar) |
| A7 | 你是今年 HAICO 課程的修課同學嗎？ | Are you a member of this year's HAICO course? | Single choice: 是 (yes) / 否 (no) |
| A8 | 你之前有沒有看過或用過 Waymark（我們課堂上的報告或系統）？ | Have you seen or used Waymark before (our class presentation or system)? | Single choice: 有 (yes) / 沒有 (no). Ask only if the team agrees to reveal the name at this point; otherwise ask the facilitator verbally after the debrief and write it in the coding sheet. See note below. |

Note on A8: the name "Waymark" appears in the Discord bot and web app, so it is not secret to the participant during W. If the team prefers, drop A8 and ask in the debrief.

---

## B. Post-condition form / 每個條件之後的問卷 (4 min, used twice)

Intro text: 「請回答你剛剛使用的這個規劃方式的經驗。憑第一直覺回答，沒有對錯。 / Please answer about the way of planning you just used. Go with your first instinct; there are no right or wrong answers.」

Fields filled by the facilitator: Participant code; Way (第一種方式 / 第二種方式).

### B1. NASA-TLX, raw (6 items)

Prompt for all: 「請根據你剛剛做的兩個任務（整理行程和檢查修改）回答。 / Please answer about the two tasks you just did (planning the day and checking the revision).」

Response format: **linear scale 0–10** in Google Forms (11 points; multiplied by 10 at analysis to give the 0–100 raw TLX scale; Google Forms does not allow a 0–100 scale in steps of 5). Higher is more of the named thing; for Performance, **higher is worse** (as in the original). Raw TLX = the mean of the six items (lower is better).

| # | zh | en | Anchors (0 / 10) |
|---|---|---|---|
| T1 Mental demand | 這些任務需要多少腦力（思考、決定、記憶、搜尋）？ | How much mental activity (thinking, deciding, remembering, looking) was required? | 非常低 Very low / 非常高 Very high |
| T2 Physical demand | 這些任務需要多少體力活動（點擊、打字、切換視窗）？ | How much physical activity (clicking, typing, switching windows) was required? | 非常低 Very low / 非常高 Very high |
| T3 Temporal demand | 你感受到多少時間壓力？ | How hurried or rushed was the pace of the tasks? | 非常低 Very low / 非常高 Very high |
| T4 Performance | 你覺得自己完成要求的程度有多成功？ | How successful were you in accomplishing what you were asked to do? | 完美 Perfect (0) / 失敗 Failure (10) |
| T5 Effort | 為了達到你的表現，你有多辛苦？ | How hard did you have to work to accomplish your level of performance? | 非常低 Very low / 非常高 Very high |
| T6 Frustration | 你有多不安、沮喪、被激怒或有壓力？ | How insecure, discouraged, irritated, stressed and annoyed were you? | 非常低 Very low / 非常高 Very high |

### B2. SUS (10 items)

Response format for all: **linear scale 1–5**; 1 = 非常不同意 Strongly disagree, 5 = 非常同意 Strongly agree. Standard wording; "system" is replaced by "this way of planning" (an accepted adaptation). **Keep the alternating positive (odd) and negative (even) items exactly as listed; do not reword or reorder them.**

| # | zh | en |
|---|---|---|
| S1 | 我想我會願意經常使用這個規劃方式。 | I think that I would like to use this way of planning frequently. |
| S2 | 我覺得這個規劃方式過於複雜。 | I found this way of planning unnecessarily complex. |
| S3 | 我覺得這個規劃方式很容易使用。 | I thought this way of planning was easy to use. |
| S4 | 我想我需要技術人員的協助才能使用這個規劃方式。 | I think that I would need the support of a technical person to be able to use this way of planning. |
| S5 | 我覺得這個規劃方式的各項功能整合得很好。 | I found the various functions in this way of planning were well integrated. |
| S6 | 我覺得這個規劃方式有太多不一致的地方。 | I thought there was too much inconsistency in this way of planning. |
| S7 | 我想大多數人能很快學會使用這個規劃方式。 | I would imagine that most people would learn to use this way of planning very quickly. |
| S8 | 我覺得這個規劃方式用起來很笨重、很不順手。 | I found this way of planning very cumbersome to use. |
| S9 | 我使用這個規劃方式時很有信心。 | I felt very confident using this way of planning. |
| S10 | 我需要先學很多東西，才能開始使用這個規劃方式。 | I needed to learn a lot of things before I could get going with this way of planning. |

SUS scoring (all 10 items answered): odd items score = response − 1; even items score = 5 − response; SUS = (sum of the 10 scores) × 2.5, range 0 to 100. Do not average across the two conditions; each condition has its own score.

### B3. UMUX-Lite (2 items) **fallback only**

Use these two items **instead of** B2 if the pilot shows the post-condition form takes more than 4 minutes. Decide at the pilot, and use the same instrument for everybody. Response format: linear scale 1–7; 1 = 非常不同意 Strongly disagree, 7 = 非常同意 Strongly agree.

| # | zh | en |
|---|---|---|
| U1 | 這個規劃方式的功能符合我的需求。 | This way of planning's capabilities meet my requirements. |
| U2 | 這個規劃方式很容易使用。 | This way of planning is easy to use. |

Scoring: the mean of U1 and U2, rescaled to 0–100 as ((U1 + U2 − 2) / 12) × 100. (Report that this is an approximation of SUS and do not mix it with SUS scores.)

### B4. Custom items (3 items, 7-point)

Response format: linear scale 1–7; 1 = 非常不同意 Strongly disagree, 7 = 非常同意 Strongly agree. Single items are ordinal: analyse with Wilcoxon.

| # | Construct | zh | en |
|---|---|---|---|
| C1 | Sense of control | 我覺得最後的行程是由我掌控的。 | I felt in control of what ended up in the final itinerary. |
| C2 | Could check the AI | 我能夠檢查 AI 有沒有照要求做。 | I was able to check whether the AI did what was asked. |
| C3 | Trust (group views) | 我相信最後的行程反映了大家在聊天中的意見。 | I trust that the final itinerary reflects everyone's views in the chat. |

Optional last question (open, short answer): 「還有什麼想補充的嗎？ / Anything else you want to add?」(not required).

---

## C. Final form / 最後問卷 (1 min)

| # | zh | en | Response format |
|---|---|---|---|
| F0 | 受試者編號 | Participant code | Short answer (facilitator fills) |
| F1 | 如果你要和朋友規劃下一趟旅行，你比較想用哪一種方式？ | If you were planning your next trip with friends, which way would you rather use? | Single choice: 第一種方式 (the first way) / 第二種方式 (the second way) / 沒有偏好 (no preference) |
| F2 | 為什麼？ | Why? | Paragraph (required) |
| F3 | 還有什麼想告訴我們的嗎？ | Anything else you would like to tell us? | Paragraph (optional) |

Facilitator maps "first/second way" to W or B from `schedule.md`. Before F1, remind the participant of what the two ways were, using neutral descriptions: 「Discord 加頻道裡的機器人和網頁 App」 / "Discord with the bot in the channel and the web app", and 「Discord 加 claude.ai 和共用筆記」 / "Discord with claude.ai and the shared note". Do not say which one is ours.

---

## D. Interview guide / 訪談大綱 (about 8 min, recorded)

Semi-structured, in Mandarin; zh is the question, en is the reference. Ask 1 to 2 probes per question only if the answer is thin; skip probes if time is short. Do not defend either tool; do not reveal which one is ours before the end of the interview (the debrief follows). Keep to about 1 minute per question; the "must ask" set if time is short is Q1, Q4, Q5, Q7.

| # | zh | en | Probes (zh / en) |
|---|---|---|---|
| Q1 | 整體來說，兩種方式做起來有什麼不一樣？ | Overall, what was different about doing the tasks in the two ways? | 哪一個比較順？哪裡卡住？ / Which was smoother? Where did you get stuck? |
| Q2 | 整理第二天行程的時候（任務一），你怎麼確定大家的限制和偏好都照顧到了？ | In Task 1, how did you make sure everyone's limits and preferences were covered? | 你有回頭看聊天記錄嗎？有沒有漏掉的？ / Did you go back to the chat? Did anything get missed? |
| Q3 | 你怎麼使用 AI？哪些事交給它，哪些事自己做？ | How did you use the AI? What did you give to it and what did you do yourself? | 它的答案你直接用，還是會改？ / Did you use its answers directly or change them? |
| Q4 | 在第二個任務，AI 改好的版本，你是怎麼決定要不要接受的？ | In Task 2, how did you decide whether to accept the AI's revised version? | 你看了哪些地方？你怎麼知道它有沒有照 Mia 的要求改？有沒有哪裡想再確認但不容易？ / What did you look at? How did you know whether it followed Mia's requests? Was there anything you wanted to confirm but found hard? |
| Q5 | 在兩種方式中，哪一個比較能讓你看到 AI 改了什麼？ | In which way could you better see what the AI had changed? | 有沒有一個地方讓你覺得「我看得出來它改了什麼」？ / Was there a moment where you thought "I can see what it changed"? |
| Q6 | 你覺得最後的行程有多少是你做的決定，有多少是 AI 做的？ | How much of the final itinerary was your decision and how much the AI's? | 哪個方式讓你覺得比較掌控？為什麼？ / Which way made you feel more in control, and why? |
| Q7 | 你覺得最後的行程有反映朋友們的意見嗎？你怎麼知道？ | Do you think the final itinerary reflected your friends' views? How do you know? | 有沒有看到誰同意或不同意？投票或標記有幫助嗎？ / Could you see who agreed or disagreed? Did votes or markers help? |
| Q8 | 你會相信哪一個方式做出來的行程，會直接拿去出遊？為什麼？ | Which way's itinerary would you trust enough to actually travel with? Why? | 還缺什麼才會讓你更放心？ / What would be needed to feel more sure? |

Closing question: 「還有什麼想說的嗎？ / Anything else?」

Themes to listen for (for affinity coding; do not ask about these directly): checking AI changes, control and agency, group agreement and visibility of others' views, trust, learning cost, interface problems.
