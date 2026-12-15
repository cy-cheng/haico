# Waymark speaker notes

Allow 10 minutes for the material here, 5 minutes for the team's evaluation slides, then 5 minutes for questions. Times below are targets from the start of the talk. Pages refer to the version with only the section divider for Evaluation Results.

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

## AI Harnessing Methods · 6:00–9:00

### 6:00 · Page 13 · The 16:00 meetup

In the Taipei Fall Trip demo, Ben has arranged a four o’clock meetup at Taipei Main Station. Mia wants to change the morning. Who can actually change the plan?

### 6:15 · Page 14 · Follow the edit request

Start at the top left. Mia can ask through Discord or the app. The server reads the shared trip, Sonnet proposes edits, and the server checks them. Follow the blue arrows on the right. Keep original leaves version one in place. Only an authorized member can apply a current proposal and create version two.

### 6:43 · Page 15 · Context

Where did the server get the meetup time? Look at Ben’s message. Claude Haiku extracts places from the chat range the group selected. The server keeps the source messages alongside the places and votes. It fetches opening hours from Google Places. We use context engineering to pass along confirmed preferences, the accepted itinerary and Mia’s request. We quote chat text separately from the planning rules.

### 7:15 · Page 16 · Planning

Mia asks to leave at eleven and skip Chiang Kai-shek Memorial Hall. After lunch, Mia and Yuki visit Taipei 101. Alex and Ben go to Longshan Temple. Everyone meets at four.

Sonnet returns a JSON patch with just two operations. Change the departure time and remove the memorial. The split and meetup stay intact. The schema also allows a question or an explanation if the request can’t be met.

### 7:50 · Page 17 · Verification

What if the patch follows the schema but pushes the meetup to five? The server tests the edits on a preview. It checks IDs, opening hours, overlaps and which stops the request allows us to change. Moving the meetup is outside that scope. The server sends the error back for one retry. If that fails, nobody sees an invalid proposal.

After validation, Google Routes can flag a tight connection. The reviewer decides whether that warning matters.

### 8:28 · Page 18 · Review

One last check happens when a member clicks Apply. This proposal uses plan version one and memory revision four. Suppose someone corrects the branch of a restaurant while the proposal is on screen. The plan still says version one, but the memory revision is now five. Waymark closes the old proposal. Both numbers have to match before the server can save version two.

## Evaluation Results · 9:00–14:00

Page 19 is the handoff to the team. The five minutes here are reserved.

## Limitations & Future Work · 14:00–15:00

### 14:00 · Section 5 and the proposed review screen

Think back to Mia’s two requests. Suppose the assistant removes the memorial but leaves the departure at eight thirty. The resulting day might be perfectly feasible. A list of changes shows the removal, so the reviewer has to remember to look for what’s missing.

The checklist on the left is our proposed next step. We’d show each request alongside its status before anyone accepts the change. We also want to move beyond fixed travel times and scripted conversations. Following friends on a real trip would let us see how they renegotiate the plan when a train runs late.

### 14:53 · Questions

Thank you. The QR code opens Waymark. Choose “Try the offline demo” to explore the same Day 3 example.

## Optional video route

The PDF works on its own. To show the recording instead, replace the narration for pages 9–12 with the following sequence. The muted clip runs for 77 seconds, from 2:14 to 3:31 of the submitted Milestone 3 recording. It includes accelerated interactions. The app and Discord sequences show different Taipei sessions.

| Talk clock | Cue |
| --- | --- |
| 3:12–3:30 | On page 9, point out Mia’s Reel and the link back to Discord. |
| 3:30–4:47 | Play the clip. At 0:08, point to the tea shop choices. At 0:34, introduce the other trip and the vote. At 0:55, point to Mia’s request. At 1:05, distinguish Apply from individual confirmations. |
| 4:47–5:20 | Return to page 11. Compare the requested start time with the first morning. |
| 5:20–6:00 | Use page 12 and resume the regular script. |
