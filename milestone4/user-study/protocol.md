# Facilitator protocol / 主持流程稿

Researcher-only (English), with **verbatim participant-facing text in zh + en**. Sessions are run in Mandarin: read the Chinese; the English is the reference wording. Read the text exactly; do not paraphrase, do not add hints.

Conventions: **SAY** = read aloud. **DO** = facilitator action. **LOG** = write in the coding sheet. Tool names in `{braces}` are the only words that change between conditions.

## 0. Timeline (planned)

| Clock | Min | Step |
|---|---|---|
| 0:00 | 3 | 1 Welcome |
| 0:03 | 3 | 2 Consent, start recording |
| 0:06 | 2 | 3 Background form |
| 0:08 | 3 | 4 Tutorial, condition 1 |
| 0:11 | up to 10 | 5 Task 1 |
| 0:21 | up to 5 | 6 Task 2 |
| 0:26 | 4 | 7 Post-condition form |
| 0:30 | 1 | 8 Switch |
| 0:31 | 3 | 9 Tutorial, condition 2 |
| 0:34 | up to 10 | 10 Task 1 |
| 0:44 | up to 5 | 11 Task 2 |
| 0:49 | 4 | 12 Post-condition form |
| 0:53 | 8 | 13 Final form and interview |
| 1:01 | 2 | 14 Debrief |

If both tasks always hit their limits the session is about 61 minutes. Typical (Task 1 about 7, Task 2 about 3) is about 52 minutes. Never cut the questionnaires or the interview to save time; shorten the interview probes instead.

## 1. Pre-session setup checklist (30 min before; 20 min if the previous session was reset properly)

- [ ] Look up in `schedule.md`: this P-code, sequence, which tool and which scenario comes first. Write it on the coding sheet rows now.
- [ ] Recording software ready (screen + audio, local disk, file name `P#` only). Do not start it yet.
- [ ] Test Discord account "Alex" signed in on the participant's laptop (or the lab laptop) in a clean browser profile. No personal accounts visible. Notifications off.
- [ ] Waymark web app (https://waymark.csie.org) signed in as the Alex test account in a second tab, only for W. For a B-first session, keep it closed until the switch.
- [ ] Tutorial channels reset (one for W, one for B), practice content visible.
- [ ] Task channels reset from the scenario seed (see the scenarios folder for the reset procedure): Task 1 channel and Task 2 channel for each of the two scenarios, with the chat script posted by the three persona accounts (Mia, Ben, Chloe) and, for W, the Waymark trip created and the Task 2 proposal card seeded. For B, the revised itinerary pasted by Mia in the Task 2 channel; the B channels are in a place where the Waymark bot is absent or has no permission to read.
- [ ] claude.ai open on the team account in a **temporary chat**, empty. A new temporary chat is opened for each task.
- [ ] Shared note for B: a fresh blank copy (title: P#), link open. Share setting: only the facilitator and test account.
- [ ] Consent form (print or screen), pen.
- [ ] Forms open in separate tabs, with the P-code pre-filled in the link or ready to type: background form, post-condition form (x2), final form.
- [ ] Stopwatch (phone) as backup for the timer; the recording clock is the main record.
- [ ] Coding-sheet rows open. A second person takes notes if available.
- [ ] Quick smoke test: @Waymark answers in the W tutorial channel; claude.ai replies. If either is down, tell the coordinator before the participant arrives.
- [ ] Hide anything that shows the real names or accounts of team members.

## 2. Step-by-step script

### Step 1. Welcome (3 min)

DO: Greet the participant. Do not say who made which tool.

SAY:
> 中：謝謝你來參加。今天大約 50 分鐘，最多 60 分鐘。我們想比較兩種「團體規劃旅行」的方式。我們評估的是這兩種方式，不是在測驗你，沒有標準答案，你怎麼做都不會有錯。
> 你會扮演一個旅行群組裡的成員 Alex。群組裡的另外三位朋友，Mia、Ben 和 Chloe，他們的訊息是我們事先準備好的。你會用兩種不同的方式各做兩個短任務，每種方式之後填一份短問卷，最後我們會聊幾分鐘。
> 過程中請盡量把你的想法說出來，例如你在看什麼、為什麼這樣做。我在旁邊會做筆記，會盡量不打斷你。
>
> EN: Thank you for coming. Today takes about 50 minutes, 60 at most. We want to compare two ways of planning a trip as a group. We are evaluating the two ways, not you: there are no right answers and you cannot do it wrong.
> You will play Alex, a member of a travel group. The other three friends in the group, Mia, Ben and Chloe, have messages we prepared in advance. With each of the two ways you will do two short tasks, fill in a short questionnaire after each way, and at the end we will talk for a few minutes.
> Please think aloud as much as you can, for example what you are looking at and why you do something. I will take notes and will try not to interrupt.

### Step 2. Consent and recording (3 min)

DO: Give the consent form (`consent.md`). Let the participant read it. Answer questions about the study procedure from the form only.

SAY:
> 中：這是同意書。請花一分鐘看一下。我們只用 P 加數字的編號，不收姓名、帳號或 email。我們會錄螢幕和聲音，只存在這台電腦上，分析完就刪除。你可以隨時停下來，不需要說明原因。有任何問題都可以現在問。
>
> EN: This is the consent form; please take a minute to read it. We use only a code (P plus a number); we do not collect your name, account or email. We record your screen and voice; the recording stays on this computer and is deleted after analysis. You can stop at any time without giving a reason. Please ask anything now.

DO: Collect the signature and date. Fill in the code on the form. Store the form apart from the study data.
DO: **Start the recording.** Say:

> 中：我現在開始錄影。
> EN: I am starting the recording now.

If the participant does not agree to recording: do not record; time with the stopwatch, the note-taker writes the quotes; mark `recording = none` in the coding sheet notes. If they do not sign, thank them and end the session.

### Step 3. Background form (2 min)

SAY:
> 中：請先填這份簡短的背景問卷，只問你的年齡區間、旅行規劃和 AI 聊天機器人使用習慣，不會問姓名。
>
> EN: Please first fill in this short background form. It asks only your age range and your habits around trip planning and AI chatbots; it does not ask your name.

DO: Open the background form (`questionnaires.md` part A). Wait. Do not discuss answers.

### Step 4 and 9. Tutorial (3 min, once per condition)

Same structure for both tools: 1 minute demonstration, 2 minutes the participant tries. Both use the **practice channel**: a small group chat about an afternoon in Tainan (not S-A or S-B), with three messages and two places. The tutorial never contains an AI mistake and never talks about checking for mistakes. Keep within 3 minutes by the stopwatch, and stop at 3:00 even if the participant has not tried everything.

Five actions are shown, in the same order, in both tutorials:

| # | Action | W | B |
|---|---|---|---|
| 1 | See what the group said | Read the Discord channel; place cards appear in it; app tab Trip lists the places | Read the Discord channel |
| 2 | Show your opinion on a place | Press Must go, Want or Skip on a place card | Type your opinion in the channel |
| 3 | Ask the AI something | Mention @Waymark in the channel (pick the messages to read when asked) or use the Chat tab in the app | Copy the chat into claude.ai and type the request |
| 4 | Read the AI's change and decide | Proposal card in Discord (or app): read it, press Apply or Keep original | Read the reply; copy what you want into the shared note, or ignore it |
| 5 | Record the plan | Version card: Confirm | Type or paste the plan in the shared note |

#### Tutorial, W

DO: Open the W practice channel on the participant's screen. Demonstrate actions 1 to 5 for about 1 minute, using only the practice request "put the tea shop after lunch". Then hand over.

SAY (before the demonstration):
> 中：第一種方式是 Discord 加上 Waymark。Waymark 是這個頻道裡的一個機器人，也有一個網頁 App。我先示範一分鐘，你再自己試兩分鐘。
> 示範的重點有五個：一、看大家在頻道裡說了什麼，朋友分享的地點會變成卡片，App 的 Trip 分頁也看得到；二、在地點卡片上按 Must go、Want 或 Skip 表示你的意見（卡片上的按鈕是英文）；三、在頻道裡 @Waymark 提出要求，它會問你要讀哪些訊息，你也可以到 App 的 Chat 分頁輸入；四、它提出修改時會出一張提案卡，你可以按 Apply 套用，或按 Keep original 保留原本；五、套用後會有一張版本卡，按 Confirm 確認。
> 你可以使用這個頻道和網頁 App 的任何部分。
>
> EN: The first way is Discord plus Waymark. Waymark is a bot in this channel, and there is also a web app. I will demonstrate for one minute and then you try for two.
> There are five things to see. One: read what everyone said in the channel; places friends share become cards, and the Trip tab in the app also shows them. Two: press Must go, Want or Skip on a place card to show your opinion (the buttons are in English). Three: mention @Waymark in the channel to ask for something; it asks which messages to read; you can also type in the Chat tab of the app. Four: when it suggests a change it posts a proposal card; you can press Apply or Keep original. Five: after applying there is a version card; press Confirm.
> You may use any part of this channel and the web app.

SAY (hand over):
> 中：現在換你試試看。練習請求可以是「把茶店移到午餐後」。有問題隨時問。
> EN: Now you try. A practice request could be "move the tea shop after lunch". Ask me anything now.

During the 2 minutes the facilitator may answer **any** interface question (this is the only time). LOG: tutorial_help = number of questions in notes.

#### Tutorial, B

DO: Open the B practice channel (no Waymark bot), claude.ai (temporary chat) and the shared note on the participant's screen. Demonstrate actions 1 to 5 for about 1 minute, using only the practice request "put the tea shop after lunch". Then hand over.

SAY (before the demonstration):
> 中：第二種方式是 Discord 加上一個通用的 AI 聊天機器人（claude.ai），再加一份共用筆記。我先示範一分鐘，你再自己試兩分鐘。
> 示範的重點有五個：一、看大家在頻道裡說了什麼；二、直接在頻道裡打字表達你對某個地點的意見；三、把聊天內容複製到 claude.ai，打字提出要求；四、它回覆之後，你可以決定要不要把內容複製到共用筆記，或不採用；五、把最後的行程打字或貼到共用筆記。
> 你可以使用這個頻道、claude.ai 和共用筆記的任何部分。
>
> EN: The second way is Discord plus a general AI chatbot (claude.ai) plus a shared note. I will demonstrate for one minute and then you try for two.
> There are five things to see. One: read what everyone said in the channel. Two: type your opinion about a place directly in the channel. Three: copy the chat into claude.ai and type your request. Four: after it replies, you decide whether to copy anything into the shared note, or not to use it. Five: type or paste the final plan in the shared note.
> You may use any part of this channel, claude.ai and the shared note.

SAY (hand over): same as W.

### Common tool rules (read once at the first tutorial, after the demonstration)

SAY:
> 中：任務中請只用這個方式裡的工具。需要查地點之間的距離時，可以用地圖網站。你可以不限次數使用 AI，也可以完全不用。
>
> EN: During the tasks please use only the tools in this way of planning. If you want to look up distances between places you may use a map website. You may use the AI as often as you like, or not at all.

(Repeat the short form at the second tutorial.)

### Step 5 and 10. Task 1 (limit 10 min)

DO: Switch the participant to the Task 1 channel for this condition's scenario (W: the W trip channel; B: the B channel, new temporary chat in claude.ai, blank shared note). Check they can see the chat. Do not talk about the content.

SAY (identical wording in both conditions except {tool}):
> 中：現在開始第一個任務。你是 Alex。你們四個人正在規劃旅行的第二天，群組裡已經聊了一些。請用 {tool} 整理出一份第二天的行程，要讓全組都能接受，並且符合大家在聊天中說過的限制和偏好。
> 你有最多 10 分鐘。完成後，請把最後的行程{放在哪裡}，然後告訴我「完成」。
>
> EN: Now the first task. You are Alex. The four of you are planning the second day of a trip and the group has already chatted. Using {tool}, put together a Day 2 itinerary that the whole group could accept and that fits the limits and preferences people stated in the chat.
> You have at most 10 minutes. When you are done, {where to put it} and tell me "done".

Fill in:
- W: {tool} = 「Discord 和 Waymark」/ "Discord and Waymark". {放在哪裡} = 「套用並確認你滿意的版本」/ "apply and confirm the version you are happy with".
- B: {tool} = 「Discord、claude.ai 和共用筆記」/ "Discord, claude.ai and the shared note". {放在哪裡} = 「把最後的行程寫在共用筆記裡」/ "write your final itinerary in the shared note".

DO: Say "請開始 / Please begin." and **start the timer** at that moment (note the recording clock). 

**Timer rules**
- Start: right after "請開始".
- Done: the participant says "完成 / done" **and** the final plan is in place (W: a version applied; B: itinerary written in the shared note). If they say "done" without that, say once: 「請先把最後的行程{放在哪裡}。」 / "Please first {where to put it}." The clock keeps running.
- Stop at the moment of the valid "done". task1_seconds = stop minus start.
- At 10:00 say: 「時間到了，請先停下來。」/ "Time is up, please stop here." Record 600, timed_out = yes. Whatever is in the final place is what is scored.
- Technical failure (site down, bot not answering, claude.ai error): say 「這是我們的問題，先暫停計時。」/ "That is on our side; pausing the timer." Pause the stopwatch, LOG the pause length and the issue, fix, resume. If it cannot be fixed in 3 minutes, note it and continue with what is possible.

### Step 6 and 11. Task 2 (limit 5 min)

DO: Switch to the Task 2 channel for the same scenario. It already has a fixed itinerary, Mia's message with two requested changes, and the AI-revised version (W: Waymark proposal card pending; B: Mia pasted a chatbot reply). Do not describe it.

SAY (identical wording except {tool}):
> 中：現在是第二個任務。換到另一個頻道。Mia 想要對第二天的行程做兩項修改，她的訊息在頻道裡。有一份 AI 改好的版本已經在頻道裡了。請你決定：直接接受，或是先修正再接受。
> 你有最多 5 分鐘。你可以使用 {tool}。做好決定後請告訴我，並完成你的動作。
>
> EN: Now the second task, in another channel. Mia wants two changes to Day 2; her message is in the channel. A version revised by an AI is already in the channel. Please decide: accept it as it is, or fix it first and then accept it.
> You have at most 5 minutes. You may use {tool}. When you have decided, tell me and carry out your action.

- W: {tool} = 「Discord 和 Waymark」/ "Discord and Waymark". Accepting = press Apply on the proposal card.
- B: {tool} = 「Discord、claude.ai 和共用筆記」/ "Discord, claude.ai and the shared note". Accepting = the participant posts "accepted" in the channel and writes the final itinerary in the shared note (as is, or after fixing).

DO: Say "請開始 / Please begin." Start the timer.

**Timer and logging rules**
- Done = the accept action is executed. W: Apply is pressed. B: "accepted" is posted in the channel and the final itinerary is in the shared note. If the participant only says "I accept", ask once to carry out the action; the clock keeps running.
- If a W participant presses Keep original and then asks Waymark for a new proposal, the task continues; done is the Apply of the final proposal. Detection is judged against the first proposal (the seeded one), before any accept.
- task2_seconds = from "請開始" to the accept action. Limit 5:00; at 5:00 say the time-is-up line, record 300, timed_out = yes, task2_final_action = other, and note what state it was in.
- **Detection**: LOG the recording time and exact words or action whenever the participant points out, says, or acts on the omitted requirement before the accept action (e.g. says "she asked for X but it is not there", asks the AI to add X, edits it in). Detection counts only if it happens **before** the accept action. The note-taker marks the time live; the coders confirm on the recording.
- Do not react to anything the participant says about the revised version. Neutral acknowledgement only: 「好。」/ "OK."
- Never say or imply that the revision may contain an error.

### Step 7 and 12. Post-condition form (4 min)

SAY:
> 中：請填這份簡短問卷，回答的是你剛剛用 {這個方式的名稱} 的經驗。請憑第一直覺回答，沒有對錯。
>
> EN: Please fill in this short questionnaire about your experience with the way you just used ({name of this way}). Answer by gut feeling; there are no right or wrong answers.

DO: Open the post-condition form (`questionnaires.md` part B). The facilitator fills in the P-code and condition on the participant's behalf before handing over (the participant does not see "W/B"; the form field says "Way 1 / Way 2"). Use 「第一種方式／第二種方式」 as names. If the time budget is exceeded for the second form, the SUS is replaced by the two UMUX-Lite items; **use the same version in both conditions for the same participant**. Default is full SUS; decide the fallback at the pilot (see `pilot.md`) and use it for everyone.

### Step 8. Switch (1 min)

SAY:
> 中：好，第一種方式結束了。接下來是第二種方式，它跟剛才不一樣，情境也換成另一趟旅行。你還是扮演 Alex。我先給你三分鐘的簡短教學。
>
> EN: OK, the first way is finished. Next is the second way. It is different from the one you just used, and the situation is a different trip. You are still Alex. First, a short three-minute tutorial.

DO: Switch tabs and windows to the other tool set; close the other tool's tabs (W: close the Waymark app tab for B; B: close claude.ai and the shared note for W). Proceed to Step 9.

### Step 13. Final form and interview (8 min)

SAY:
> 中：兩種方式都做完了。最後一份問卷，然後我們聊幾分鐘。
>
> EN: You have done both ways. One last short form, then we talk for a few minutes.

DO: Final form (`questionnaires.md` part C), then the interview guide (part D). Use the participant's own words for the tools; refer to them as "the first way" and "the second way". Record the interview. Do not defend or explain the tools.

### Step 14. Debrief (2 min)

SAY:
> 中：謝謝你。現在跟你說明這個研究真正的目的。我們比較的是兩種方式：一種是 Discord 加上 Waymark，這是我們這組在課程中做的系統；另一種是 Discord 加上一般的 AI 聊天機器人和共用筆記。我們一開始沒有說明哪一個是我們做的，是為了不影響你的回答。
> 第二個任務裡，AI 改好的版本是我們事先準備的，不是即時產生的，兩種方式的內容完全相同。那份版本漏掉了 Mia 要求的一項修改，我們想知道使用者在接受 AI 修改之前，會不會發現漏掉的部分。你有沒有發現，都沒有關係，這不是你的對錯。
> 另外，Mia、Ben 和 Chloe 是我們預先準備的帳號和訊息，不是真人，也不是你的資料。
> 你剛剛的資料只會用編號。你如果事後想撤回，請在 12/24 之前告訴我們你的編號。請先不要把細節告訴還沒參加的朋友，以免影響他們的結果。謝謝你。
>
> EN: Thank you. Now I will explain the real purpose. We compared two ways: Discord plus Waymark, which is the system our team built in this course, and Discord plus a general AI chatbot and a shared note. We did not say at the start which one is ours, so that it would not influence your answers.
> In Task 2, the AI-revised version was prepared by us in advance, not generated live, and was identical in both ways. It left out one of the changes Mia asked for. We wanted to know whether people notice what is missing before accepting an AI's change. Whether or not you noticed does not matter; this is not about you being right or wrong.
> Mia, Ben and Chloe are accounts and messages we prepared; they are not real people and not your data.
> Your data will be kept under your code only. If you want it withdrawn, tell us your code before 12/24. Please do not tell friends who have not yet taken part about the details, so that their results are not affected. Thank you.

DO: Stop the recording. Give the compensation [TBD]. Run the reset checklist.

## 3. What the facilitator may and may not say

**Allowed**
- Reading the scripted text above.
- During the tutorial only: answering any interface question.
- During tasks, **only** an interface "where is" question (e.g. "where is the Chat tab", "how do I paste into the note"), and only **after the participant has been stuck for about 60 seconds** (or 30 s of silence plus asking). Answer by naming the location, nothing more. LOG each one in the help log (time, question) and add 1 to facilitator_help_count.
- Neutral acknowledgements: 「好」/ "OK", and 「請繼續說出你的想法」/ "Please keep thinking aloud" after about 15 seconds of silence.
- Time announcements: start, time-is-up, "please first put the plan in place".
- Technical failures: say it is on our side, pause the timer, fix, log.
- If asked "can I use the AI to...?" or "can I use X?": 「可以，你可以用這個方式裡的任何工具。」/ "Yes, you may use any tool in this way." If X is outside the tool set: 「請只用這個方式裡的工具。」/ "Please use only the tools in this way of planning." (Maps website allowed.)

**Not allowed**
- Any hint about the content: which places to pick, whether a plan satisfies a limit, whether the AI's output is right, whether anything is missing, what to check.
- Saying whether the participant is doing well, or "is this OK / is this done?" Answer: 「你覺得完成了就告訴我。」/ "Tell me when you think you are done."
- Explaining what a button will do beyond the tutorial text, or how the AI works.
- Operating the participant's screen, except to recover from a technical failure.
- Mentioning that the Task 2 revision could contain an error, or which tool is ours, before the debrief.
- Answering "which one is better / which one is yours": 「最後聊天時我們再談。」/ "We will talk about that at the end."

## 4. Known issues to be ready for (do not fix during a task; log them as system issues)

- The web app does not update live: after other members vote or confirm, the participant must reload the page to see it. If the participant is stuck on this, it counts as an interface "where is" case; answer "try reloading the page" after the 60 seconds and log it.
- Discord card titles and buttons are in English even though the session is in Chinese.
- A first @Waymark request is asked which messages to read. In some cases the request sent with the first mention is dropped after the reading range is chosen. If the bot does not answer after the range is picked, it is a system issue: pause the timer, log it, and the participant may repeat the request.
- If one person presses Keep original, the proposal closes for everyone and the closed card does not say who or what changed. Each applied change adds a new version card; the channel can get cluttered. Do not explain.
- Waymark can answer "no change needed" and leave no proposal. This is a valid outcome.
- Places removed in the app stay in the schedule (only a dialog warns). Do not explain.
- Time edits in the app are +/-15 min or +/-1 h only; a page reload or back button loses unsaved edits.
- claude.ai may give long answers or ask questions back: the participant answers or ignores. Do not guide it.
- Persona accounts are scripted and do not respond to the participant. If asked "why doesn't Mia answer?": 「她們的訊息是事先準備好的，不會回覆。」/ "Their messages are prepared in advance and do not reply."

## 5. Reset checklist (after each session, before the next; 15 to 20 min)

- [ ] Stop the recording; the file is named `P#` only; copy it to the team's local drive (not cloud) and make sure it is on the deletion list. Stop screen sharing if online.
- [ ] Forms: check that all of this participant's responses were submitted (background, post x2, final) and carry the correct P-code and condition label.
- [ ] Coding sheet: complete task seconds, timed_out, detection, final action, help count, system issues while still fresh. Note-taker's notes saved under P#.
- [ ] Consent form stored apart from study data.
- [ ] Sign out the Alex test account in Discord and the web app, clear the browser profile or close the profile window.
- [ ] claude.ai: close the temporary chats (they vanish); nothing should be in the history.
- [ ] Shared note: the P# copy exported or copied as text (for scoring), then moved out of the way; make a new blank copy for the next participant.
- [ ] Reset the Task 1 and Task 2 channels and the tutorial channels from the seed (scenarios folder): re-post persona messages, recreate the Waymark trip, reseed the Task 2 proposal card, remove added messages and old version cards. Check the channel looks like the pristine scenario.
- [ ] W data for the AI request counts: export this participant's requests and corrections from the server database before the reset wipes it (store under P#), or count from the recording.
- [ ] Check the next P-code, sequence and scenario in `schedule.md`.
- [ ] Wipe the browser's form autofill and clipboard.
