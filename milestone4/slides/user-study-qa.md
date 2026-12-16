# User study：可能被問的問題和要懂的上課內容

給上台的人準備 Q&A 用。投影片頁碼是現在的版本：user study 主頁在第 24–31 頁，備用頁在第 62–69 頁。回答用英文寫，可以照著講。

## 先想清楚的三件事

1. 目前有 2 筆真人場次（R01、R02）和 4 筆 AI 模擬場次（S01–S04）。作業要求至少 6 位真人。簡報上的合併平均是描述性結果。
2. 每筆有效紀錄等權重。逐步評分是 Waymark 6 筆、Discord＋Claude 5 筆，兩邊的工具問卷各 5 筆。R02 只提供 Waymark 逐步評分，結果題問的是滿意度。第 67 頁有模擬流程，第 68 頁是逐場次分數。
3. R01 兩種方式排的是不同的旅行（京都、台北），用的是舊版。工具和旅行混在一起（confound），R01 的差距不能全算在工具上。

## 可能被問的問題

### 設計和統計

**Q1. You only have two participants. The brief asks for six.**
We completed two human sessions and four simulated sessions. The pooled means describe those six sessions. The human recruitment target is eight, with two people per planned order.

**Q2. Which test would you use, and why not now?**
For a follow-up with complete human pairs, we would use a Wilcoxon signed-rank test on each person's mean rating. R01 is the only human session with ratings for both tools, so this deck reports descriptive means.

**Q3. Why not a t-test on the Likert ratings?**
Likert ratings are ordinal: the gap from 4 to 5 need not equal the gap from 2 to 3. That calls for a rank-based test. Time is a ratio variable, so a paired t-test or repeated-measures ANOVA works for it, possibly on log time.

**Q4. What are the independent and dependent variables?**
The independent variable is the tool, with two conditions: Waymark, and Discord plus Claude. The dependent variables are ease and “as expected” per step, time, the six questionnaire items, how many of the 8 requirements the plan meets, and whether the person noticed an AI mistake. Controlled: the friends' chat, the tasks, the time limits, the channel and the model family. Possible confounds: which day of the trip, order, and in R01's session, the trip itself.

**Q5. How did you handle order effects?**
The study is within-subjects. The second session benefits from knowing the trip, so we cross tool order with which day each tool plans. That gives four orders (p. 62). With 2 × 2 this is full counterbalancing, so we don't need a Latin square.

**Q6. Isn't the baseline weak?**
No, it's the strongest version of what people do today. It runs in the same Discord channel and uses claude.ai with the same model family. It even has extended thinking, which Waymark's planner does not. If anything, that favors the baseline.

**Q7. Your friends know you built Waymark. Won't they be kind to it?**
Yes, that's demand bias. At the start we tell them that saying what is hard helps us most. Their complaints show they did criticize it: R02 said “the version control is really bad.” We still list it as a threat (p. 69).

**Q8. R01 planned different trips with each tool. Is the comparison fair?**
Not fully. R01's session used an older protocol, so tool and trip are confounded. Since then, everyone plans the same trip with both tools, a different day each.

**Q9. Did think-aloud slow people down?**
Think-aloud may affect task time. We report elapsed time within the study sessions. The timing average uses R01 and the four simulated sessions.

### 結果怎麼解讀

**Q10. Is Waymark's plan actually better, or just easier to make?**
The pooled ease ratings averaged 5.46 for Waymark and 4.50 for Discord plus Claude. The plan checklist was recorded for four simulated sessions, where the mean was 8.00 versus 7.75 out of 8.

**Q11. R01 applied an edit that was only half done. Doesn't that show Waymark's review fails?**
R01 applied an edit that moved dinner and left the shrine in the plan. The record shows the edit was applied. It does not establish whether R01 noticed the omission. Section 5 proposes showing each request beside its status before Apply.

**Q12. Both wanted the AI to speak up on its own. Why doesn't it?**
Waymark acts only when tagged or when someone presses a button. That's a low level of automation, chosen because a group chat is shared space. People also complained about message flooding, so speaking up unasked could make that worse. Following the lecture's three questions (how sure is it, what does a mistake cost, is asking worth it), it could speak up only when it is confident and the moment matters, such as after a vote ties.

**Q13. Why doesn't it recommend places?**
The planner may only use places the group shared, by ID. That rule is how we prevent invented places, and the technical evaluation shows it works. Recommendations would have to come in as candidates with a source, such as Google Places, that the group votes on. That way they never go straight into the plan.

**Q14. Isn't confirming every version too much work?**
Version resets or excessive confirmations came up in five of the six sessions. Per-person confirmation gives each member a say. We could collect confirmations in one message and collapse old versions (p. 65).

**Q15. Do users trust it too much, or too little?**
Both happen. R01 said, “I'd still look those places up myself. I don't particularly trust AI.” That's healthy for facts like opening hours. But R01 trusted the edit card too much. That's why we want the interface to show omissions, not just changes.

**Q16. How did the participants' involvement level (1–5) affect results?**
We can't tell yet. R01 usually sits at 3 and wants 4; R02 is 4.5. The design pairs a “decide myself” person with a “hand it to the AI” person in each order, but two people can't show that.

### 每個任務（第 26–29 頁）

**Q22. Why not let the AI recommend places? Chat AIs do.**
The rule "use only places members shared" is our guard against invented places, and the technical evaluation shows it works. Recommendations should come in as AI-suggestion cards from Google that the group votes on. Only after the vote may the planner use them, so a suggestion never goes into the plan unseen.

**Q23. Why did a driving trip get bus legs?**
The trip has no travel-mode setting. The travel check asks Google only for rail, bus and walking, and an edit can't change a leg's mode. Travel mode and lodging should be trip settings that every leg and every day start from.

**Q24. The summary called one person's idea a decision. Isn't that a hallucination?**
It's closer to over-asserting consensus. The facts are right, but the status is wrong. The model infers agreement from the wording; we'd mark a point "decided" only after an explicit yes or a vote.

**Q25. If people want it to speak up, why not just let it?**
Because a group chat is shared space, and both participants already complained about message flooding. The middle ground is to ask, not act: offer a summary with one button when the discussion goes quiet.

### 模擬受試者

**Q17. Did you use AI to simulate users?**
Yes. Sonnet agents played four personas on a local Waymark that used the real APIs. Their scores have the same weight as the human sessions in the descriptive means. The design slide identifies the source of each group of records, and page 67 describes the simulated setup.

**Q18. How did the simulated workflow differ? (p. 67)**
The logging workflows differ. The agents could inspect text quickly and noticed the extra edits in their runs. R01 described the work of switching between windows and applied a partial edit. Those observations are useful when interpreting the pooled scores.

### 跟其他部分的關係

**Q19. How does the user study relate to the technical evaluation?**
The technical evaluation tests the context, the model and the checks, layers 1 to 3, without people. The user study tests layer 4: whether people can check and decide. The half-done edit appears in both. The checks guard the rules, not whether every request was met.

**Q20. The technical evaluation found explanations that contradict the plan. Did users see that?**
Not in the two human sessions. It's a faithfulness problem: the explanation doesn't match what the system did. Users may not notice it, which is exactly why we want to check it in code. In the agent pilot, one agent did notice a case: the explanation said 20 minutes by scooter, while the travel check beside it said 40 minutes by bus. The agent said that made it trust the plan less (p. 28).

**Q21. Ethics?**
We get consent before recording and use codes, not names. Recordings stay on our machines and are deleted after transcription. People can withdraw until 12/24.

## 一定要懂的上課內容

### L3 Evaluation（user study 設計和統計）

- **IV、DV、controlled、confounding**：見 Q4。R01 的旅行就是 confounding variable。
- **Within-subject 和 between-subject**：within 每人用兩種，個人差異互相抵銷，人可以少一點，但有順序效應（練習、疲勞）。
- **Counterbalancing**：用不同順序抵銷順序效應。條件多時用 balanced Latin square（N 個順序）；我們是 2×2 全部排完。
- **資料型態**：nominal、ordinal、interval、ratio。老師紅標：**Likert 是 ordinal**。時間是 ratio。
- **Null hypothesis、p-value**：p 是「如果 H0 為真，看到這麼極端資料的機率」，不是「H0 為真的機率」。
- **ANOVA、t-test**：兩組時 F = t²。Within 用 repeated-measures ANOVA，兩組時就是 paired t-test。課上沒教 Wilcoxon，但它是 paired t-test 的無母數版本，技術評估那邊也用了。
- **Qualitative methods**：think-aloud、interview。每個問題彙整有提到或觀察到的場次，並留存原始紀錄。

### L10 Human–Agent Interaction（第 26–30 頁）

- **四種角色**：tool、assistant、delegate、collaborator。Waymark 偏 assistant，提案要人核准；R01 想交給 AI 的是整理意見，交通和吃什麼想自己決定。
- **Levels of automation 1–10**：四個階段（收集、分析、決定、執行）可以各自設定。Waymark 在分析階段高，決定和執行階段低（要人 Apply）。
- **Mixed initiative**：wait、ask 還是 act。要不要問看三件事：多有把握、錯了代價多大、問一次值不值得。對應「希望 AI 自己出來講話」。
- **人怎麼保持控制**：before 是 plan for approval（Apply 和 Keep original），while 是 checkpoint、progress、interrupt（R02 要「我正在思考」），after 是 undo（版本）。
- **六種失敗**：hallucination、wrong actions、reward hacking、bias、prompt injection、over-reliance。Waymark 擋 hallucination（只用 ID）和 prompt injection（聊天內容當資料，不當指令）；over-reliance 是 R01 套用只改一半的修改。
- **Automation bias、calibrated trust**：信任要跟 AI 實際可靠度相符。R01「還是會自己查」是校準過的信任；R01 對檢查 AI 打 6 分，也套用了少改一項的提案，紀錄沒有確認是否有注意到漏改。
- **Cognitive forcing functions**：decide first、wait、on demand，讓人先想再接受。第五節提的「每個要求旁邊顯示做到沒」就是這類設計。
- **Guidelines**：show confidence、make it easy to check、make people think first。
- **評估七步**：可檢驗的 claim、metric、task（realistic、varied、held out、written down first）、強 baseline、ablation、重複跑並報告 spread、誰來評分（LLM as judge 有偏見）、報告失敗。User study 的 baseline 是「Discord＋Claude」，算強 baseline。

### L11 Transparency（解釋）

- **好的解釋要 useful 也要 faithful**：useful 是人看得懂、用得上；faithful 是跟系統實際做的一致。
- 技術評估發現「說明和行程不一致」，這是 faithful 的問題；要不要 useful 得靠真人測（real people、real task），這就是 user study 的角色。
- 出處連結（摘要附原訊息、地點附原貼文）是讓人能檢查的 documentation。

### 怎麼做到的（第 26–29 頁的 What worked，第 66 頁的原因），用到的其他講

- **L6 Harnessing**：prompt template、把聊天當成引用的資料、structured output（JSON schema：修改、提問或拒絕）。
- **L8 AI-native systems**：從 SQLite 旅行記憶取資料（retrieval，不用 embedding）；Google Places 和 Routes 由程式呼叫，不是模型。
- **L9 Agentic**：程式檢查行程，失敗就把錯誤送回去修一次（reflection），還是不行就不發布。
