# Schedule and counterbalancing

Researcher-only. Conditions: **W** = Discord + Waymark (bot and web app). **B** = Discord without the bot + claude.ai (Sonnet 5.5, temporary chat) + shared note. Scenarios: **S-A** = Kyoto Day 2, **S-B** = Taipei Day 2.

## 1. The four sequences (2x2 Latin square)

| Seq | Condition order | 1st session half | 2nd session half |
|---|---|---|---|
| 1 | W first, W with S-A | W + S-A (Kyoto) | B + S-B (Taipei) |
| 2 | W first, W with S-B | W + S-B (Taipei) | B + S-A (Kyoto) |
| 3 | B first, W with S-A | B + S-B (Taipei) | W + S-A (Kyoto) |
| 4 | B first, W with S-B | B + S-A (Kyoto) | W + S-B (Taipei) |

Each sequence is used by 2 participants. Each day contains each sequence exactly once (so a day effect cannot line up with a sequence).

## 2. Assignment

| Code | Day | Seq | 1st: tool + scenario | 2nd: tool + scenario | Counted? |
|---|---|---|---|---|---|
| P0 | 12/14 morning | 1 | W + S-A | B + S-B | No (pilot) |
| P1 | 12/14 | 1 | W + S-A | B + S-B | Yes |
| P2 | 12/14 | 4 | B + S-A | W + S-B | Yes |
| P3 | 12/14 | 2 | W + S-B | B + S-A | Yes |
| P4 | 12/14 | 3 | B + S-B | W + S-A | Yes |
| P5 | 12/15 | 3 | B + S-B | W + S-A | Yes |
| P6 | 12/15 | 2 | W + S-B | B + S-A | Yes |
| P7 | 12/15 | 4 | B + S-A | W + S-B | Yes |
| P8 | 12/15 | 1 | W + S-A | B + S-B | Yes |

Check: seq 1 = P1, P8; seq 2 = P3, P6; seq 3 = P4, P5; seq 4 = P2, P7. W is first for 4 people and second for 4; W is with S-A for 4 and with S-B for 4.

Rules:
- Codes are assigned to slots in advance, not by who shows up. If a participant cancels, the next person takes the **same code and sequence**.
- If fewer than 8 people come, make sure no sequence ends at 0 (move a later participant into it) and write the final counts here. With 6 people two sequences have only 1 person; report this as a limitation.
- Tutorial scenario (the practice channel) is the same for both tools and is not S-A or S-B.

## 3. Time slots (80 min each: about 60 min session + 20 min reset and setup)

Session 12/14 is Monday, 12/15 is Tuesday. Pilot first thing on 12/14 morning with someone who is not a participant (data not counted).

| Day | Slot | Code | Seq | Facilitator | Note-taker | Room or link | Participant availability confirmed |
|---|---|---|---|---|---|---|---|
| 12/14 | 10:00 (pilot) | P0 | 1 | | | | |
| 12/14 | 13:00 | P1 | 1 | | | | |
| 12/14 | 14:20 | P2 | 4 | | | | |
| 12/14 | 15:40 | P3 | 2 | | | | |
| 12/14 | 17:00 | P4 | 3 | | | | |
| 12/15 | 13:00 | P5 | 3 | | | | |
| 12/15 | 14:20 | P6 | 2 | | | | |
| 12/15 | 15:40 | P7 | 4 | | | | |
| 12/15 | 17:00 | P8 | 1 | | | | |

Notes:
- Everyone on the team hosts at least 2 sessions (EVALUATION_PLAN section 4). One facilitator and one note-taker per session; swap roles in the second half of the day.
- Times are placeholders: adjust to the sign-ups. Keep the code-to-sequence mapping, not the clock times.
- Online sessions: the participant shares their screen and audio on a video call; the facilitator records locally. Online and in-person sessions use the same test accounts and the same script.
- Two sessions must not overlap if they share the same test accounts and channels. To run in parallel, duplicate the channels and test accounts first.
- 12/15 evening: finish the coding of times and detection (EVALUATION_PLAN section 4).
