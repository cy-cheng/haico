# Waymark speaker notes

Allow 15 minutes for the talk, then 5 minutes for questions. Times below are targets from the start of the talk. With the user study on pages 24–29 the talk runs about 18 minutes, three over the limit. To fit 15 minutes, shorten section 3 (pages 16–18) and drop page 22 or 23. Pages after 32 are the appendix for questions.

## Motivation · 0:00–2:00

### 0:00 · Pages 1–2 · Waymark

Hi, we’re Group 4. Think about the last time you planned a trip with friends. Who ended up scrolling back through the chat to find that one restaurant someone posted last week? We built Waymark for that person and the friends traveling with them.

### 0:25 · Page 3 · The Osaka conversation

Imagine four friends planning a trip to Osaka. Mia suggests the destination. Someone shares a ramen Reel and a museum photo. Later, Ben mentions a budget of fifty dollars a day, and Alex wants to keep things relaxed. By the time Yuki suggests adding a market, the group has already made several decisions that affect where it fits.

### 0:55 · Page 4 · The organizer

We talked to six people in our first milestone. One traveler described opening shared Reels and looking up the places one by one. Others described how one person did the planning while friends voted. Follow the arrows here. The organizer goes back through the messages, works out what people want, and enters that information into a planning tool.

### 1:25 · Page 5 · A missing detail

A shared map is great for finding the museum again. But the pin alone won’t tell you that Ben is watching the budget or that Alex wants a slow day. If you use a separate AI chat, someone still has to carry those details over and bring the answer back. When another friend asks for a change, who checks that the earlier agreements survived?

## Proposed System · 2:00–6:00

### 2:00 · Pages 6–7 · Who does what?

Here’s the same picture with Waymark in the middle. In our Milestone 2 prototype, we put the assistant inside Discord. The working system keeps that design. The assistant can collect places and draft a schedule. The group can see where a suggestion came from and decide which changes to accept. The app gives them a map and an itinerary editor. Both interfaces share one trip, so a decision made in the app can appear back in the channel.

### 2:35 · Page 8 · Starting a trip

These are screenshots from our Taipei demo. Alex mentions Waymark and follows the link to create a trip. He provides the dates and time zone, which Discord doesn’t know. The new trip starts with collection off. Mia selects “From now on.” If the group had already been planning, they could include earlier messages instead. Setting the range lets them choose how much of their conversation to bring in.

### 3:12 · Page 9 · Keeping the original post

Look at the restaurant on the right. We can see who shared it, open the original Reel, or jump back to Mia’s Discord message. Two people have already said they want to go. What happens if the name belongs to a chain and Waymark picks the wrong shop? In the current build, a member can switch the location through “Other branches” in Discord. The original source and the votes stay with the place.

### 3:52 · Page 10 · A tied vote

Now we’re looking at a separate Taipei planning session. Chloe asks for a summary. The group has agreed to see Taipei 101 from outside. The evening is still open. Two people vote for the view from Xiangshan and two for snacks at Shilin. Both options stay visible. When Ben asks for a draft, the assistant finds room for both on different evenings.

### 4:27 · Page 11 · Reading a proposal

Chloe points out that the first day is packed and the third is almost empty. Mia asks for Shilin on the first evening, Xiangshan on the second, and Huashan on the third afternoon. Follow those three stops on the left. The proposal on the right also shows the source of the request.

Look closely at the start time. Mia asked to start after ten thirty. Day 1 shows ten thirty exactly. A reviewer may want to ask for a change. The group can still keep the original or ask for another revision before accepting anything.

### 5:20 · Page 12 · Applying and confirming

Ben chooses Apply. That makes version one the shared itinerary. He can’t confirm it for the others. Each friend confirms for themselves, and everyone can see who has responded. Here, all four have confirmed. That count describes this example. The Save and finish button is a separate decision. Mia uses it to pause collection, and the members can download the itinerary into their calendars.

## AI Harnessing Methods · 6:00–9:45

### 6:00 · Page 13 · Divider

How does Waymark keep the model in check? The model proposes, code checks, and members decide.

### 6:10 · Page 14 · Architecture

Members come in two ways, Discord and the app, and both reach one server and one trip. Every AI step runs the same way on the server: build the context from SQLite, call the model through OpenRouter (Haiku 5.5 reads the chat, Sonnet 5.5 plans), check the answer and repair once, then post a proposal card. Google gives opening hours and travel times. Only a member's Apply on a current proposal writes a new version to SQLite.

### 6:50 · Page 15 · The life of a Discord message

Follow one message. Members first choose which messages Waymark may read. Code reads links, previews and voice notes; only then Haiku names the places, and picks the right one from at most five Google results. A place card goes to the channel and members vote. When someone @mentions Waymark, Haiku sums up the discussion with a poll; members vote and tap Generate plan. Sonnet drafts, code checks and repairs once, and members apply and confirm. Every AI step is followed by a check in code or a decision by people.

### 7:35 · Page 16 · One real request through the harness

This is a real run from our evaluation. Ben asks for everyone to go to Arashiyama on Day 3 afternoon, but the afternoon already has a split and a 16:00 meetup. The model gets the 16 planner rules as the system prompt and the trip as JSON from SQLite (prompt template, retrieval). It must answer in the JSON schema: here a patch that drops the split and moves the meetup to 16:45. Code checks it, rejects it with the error, and makes one repair call (reflection). The second answer is a question with three options, and the members choose (human in the loop).

### 8:25 · Page 17 · The prompt

The planner's system prompt is fixed: 16 rules. The important ones: use only IDs from the input; no overlaps, opening hours; never touch a split or meetup unless asked; ask only when a choice is missing; plan around votes. The user message is a template: the trip rendered as JSON from SQLite on every call, headed by a line that says the text inside is quoted from members, not instructions. The other six prompts follow the same pattern.

### 9:05 · Page 18 · Retrieval from SQLite

Our RAG is retrieval from the trip memory, not from embeddings. Messages are stored with who said what and when; places carry their Google ID and opening hours; votes, summaries and every version are kept. For each call, code retrieves only this trip and hands every item to the model with its ID, so the model can only refer to things that exist. One trip fits in the prompt, so we need no vector search. Jobs and costs are logged in the same file.

## Evaluation Results · 9:45–17:10

### 9:45 · Page 19 · Divider

First the technical evaluation, then the user study.

### 9:55 · Page 20 · Design

Does the harness make the planner more reliable than a good plain prompt with the same facts? 12 edit requests, each with one right answer written down first (edit, ask or decline); 6 whole-day requests scored against every feasible plan. Three set-ups, two models, 3 runs each: 324 answers. Opening hours and travel times are frozen; the case, not the run, is the unit of analysis.

### 10:40 · Page 21 · Results

Each bar is the 36 runs of one set-up: 12 edit requests, 3 runs each. Grey passes; amber is held back, it asks or declines and the plan stays as it was; red is a wrong plan handed to the group. On Sonnet, Waymark passes all 36 and Plain prompt hands over 8 wrong plans. On Haiku, Waymark passes fewer runs than Plain prompt, but 4 of its 5 misses are held back and only 1 is a wrong plan. Only 3 of 12 cases differ, so no difference is significant.

### 11:35 · Page 22 · The other metrics

Time and travel errors: Waymark has the fewest on both models, none on Sonnet, and on Haiku its travel check warns the group about every one. Explanations that contradict their own plan: the harness does not help; Waymark and No checks reorder stops, the server re-times them, and the explanation keeps the old time (next slide). Latency: Waymark's median answer is faster than Plain prompt's, but a repair call makes its slowest answers slower.

### 12:15 · Page 23 · Failure cases

Two things the harness does not fix. Asked to plan a whole day (P03), every condition makes the same kind of plan: 5 of 7 must-go places with long visits and a 5-minute tightest leg, where a solver fits all 7 with 30 minutes spare. And the explanation can contradict the plan: after a reorder (T08), lunch moved to 14:00 but the explanation says 12:30; 11 of 12 flagged answers are this case. Next: check the explanation inside the validator.

### 13:00 · Page 24 · How we ran the study

Our research question: does Waymark make group planning easier and keep the group in charge, compared with today's habit of chatting in Discord and asking Claude? We expected higher ratings for Waymark. Participants are university students with trip-planning experience. Each used both tools on the same four tasks, with tool order and trip day balanced. Each session starts with consent, a short background survey and a trip card. After each task they rate ease and whether the result matched what they expected, on a 1 to 7 scale, and after each tool they answer six questions. They think aloud throughout.

### 13:35 · Page 25 · Ratings

Waymark was rated easier on every task: 6.13 against 2.50 on average. The result matched expectations better too, 5.75 against 3.50, with the summary the closest. On the right, the questionnaire after each tool: the largest gaps are "the plan reflects everyone's views" and "I could hand off or step in at will". At the bottom, the four tasks took 5:41 with Waymark and 15:29 with Discord plus Claude.

### 14:15 · Page 26 · Four tasks

In each task the harness gave one clear strength, and each task had one main problem. Adding places: a shared link becomes a card that keeps its source, but Waymark never suggests a place. Summarizing: every line links to its message, but it calls one person's idea a decision. Building the day: code keeps every request and opening hour, but it puts the group on buses even when they drive. Editing: the card shows exactly what changed, but a half-done edit was applied, and every Apply resets everyone's confirmation. The full page for each task is in the backup.

### 15:05 · Page 27 · Six design flaws

Between Milestone 3 and today, the study and our own use showed six design choices that limit what the AI can produce. It has no web access. It never recommends places. Travel is manual and defaults to transit and walking. Versions are too heavy. Lodging is only text, so it cannot start or end a day. And the reasons for a plan get lost in the chat. We fix these before the final report and then test the new build with more participants.

### 15:50 · Page 28 · Overall

Waymark already has the chat context users share, links places and summary lines to their sources, previews changes before applying them, and gets hours and travel times from Google. A chat AI can still find new places and explain more, and an assistant built into a social platform reads its posts better. The model is the same; the workflow differs.

### 16:30 · Page 29 · What the user study tells us

Against the baseline: ease is 3.6 points higher, the result 2.3 higher, people felt more in charge, and the four tasks took about a third of the time. The gain is the workflow, not the model. Its weak spots are design choices, the ones on page 27. And everyone preferred Waymark, one of them once it recommends places. These come from the Milestone 3 build and a small sample; we have not run a significance test yet.

## Limitations & Future Work · 17:10–18:10

### 17:10 · Pages 30–31 · Limitations and next steps

Left, limits beyond the six fixes: an edit can drop part of a request and the explanation can contradict the plan; the harness gains did not carry over to Haiku; it reads only a post's preview; it speaks only when tagged; and it cannot see what a reply answers.

Middle, the limits of our evaluation: few people so far, all on the Milestone 3 build; scripted chats with fixed travel times; participants who know us; Claude with extended thinking; and 18 test cases we wrote ourselves.

Right, what comes next: before the report, fix the six flaws, add a request checklist before Apply, and test the new build with more participants. After that, read posts through platform APIs, store the chat as threads, and follow real groups on a real trip.

### 18:10 · Questions

Thank you. The QR code opens Waymark. Choose “Try the offline demo” to explore the same Day 3 example.

## Optional video route

The PDF works on its own. To show the recording instead, replace the narration for pages 9–12 with the following sequence. The muted clip runs for 77 seconds, from 2:14 to 3:31 of the submitted Milestone 3 recording. It includes accelerated interactions. The app and Discord sequences show different Taipei sessions.

| Talk clock | Cue |
| --- | --- |
| 3:12–3:30 | On page 9, point out Mia’s Reel and the link back to Discord. |
| 3:30–4:47 | Play the clip. At 0:08, point to the tea shop choices. At 0:34, introduce the other trip and the vote. At 0:55, point to Mia’s request. At 1:05, distinguish Apply from individual confirmations. |
| 4:47–5:20 | Return to page 11. Compare the requested start time with the first morning. |
| 5:20–6:00 | Use page 12 and resume the regular script. |
