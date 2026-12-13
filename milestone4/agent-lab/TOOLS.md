# Agent lab: how to use the group chat and the Waymark app

You are testing **Waymark**, a travel-planning helper for groups of friends. It has two parts:

- a **bot called Waymark** that lives in the friends' Discord channel, and
- the **Waymark app** (phone app; here its web version in a phone-sized browser).

You know nothing else about it. Learn it the way a new user would: from what the bot says and what the app shows. **Do not read any
source code or files outside this folder, and do not call any HTTP API directly (no curl).** Use only the two commands below. The
Discord channel is simulated but behaves like Discord: messages, bot messages with buttons, dialogs and private replies.

Your slot number N is given in your mission. Every command starts with `/home/rainple/hai/haico/milestone4/agent-lab/lab N`.
Below, `lab N` means that full path.

## Start and stop
```
lab N up        # fresh trip, empty channel, four members (Mia organizes; Alex, Ben, Yuki). Takes ~20 s.
lab N status
lab N down      # when you are finished
```

## The group chat (you can speak as any member: mia, alex, ben, yuki)
```
lab N discord say mia "Who's up for Taipei in April?"
lab N discord say ben "@Waymark can you help us?"          # "@Waymark" mentions the bot
lab N discord say alex "Raohe night market!" --reply <messageId>
lab N discord channel                  # read the whole channel, with message ids, bot cards, [buttons] and private replies
lab N discord channel --last 10 --as ben
lab N discord press ben <messageId> "Add place"             # press a button: its label, its emoji, or /regex/
lab N discord submit ben <messageId> --field query="..."    # fill and send a dialog that a button opened
lab N discord settle                   # wait until the bot has finished working (AI steps can take 10–60 s)
lab N discord help
```
After a member speaks or presses a button, the command prints what the bot did. If the bot is still working, run `settle`, then
`channel`.

## The app (one phone screen per member)
```
lab N app open alex                    # open the app signed in as Alex; prints the screen
lab N app look alex                    # the screen as an accessibility tree (buttons, tabs, text fields, text)
lab N app look alex text               # the screen as plain text
lab N app click alex "Apply"           # click by visible name; or "button: Apply", "tab: Map", "text: Day 3", "/regex/"
lab N app click alex "Day 3" --nth 1   # when several things match
lab N app type alex "Message AI" "Plan a relaxed day 2" --enter   # type into a field found by its label or placeholder
lab N app scroll alex 600              # scroll down (negative = up)
lab N app key alex Escape
lab N app back alex | reload alex     # browser back/reload (back from the first screen leaves the app)
lab N app shot alex                    # screenshot; then use the Read tool on the printed PNG path to SEE the screen
```
Every app command prints the screen afterwards and any **errors** the page or server reported. Take a screenshot whenever layout,
colours or a map matter, or the tree is unclear; look at it with the Read tool.

Files you produce go in `/home/rainple/hai/haico/milestone4/agent-lab/runs/slotN/` (screenshots are saved there automatically).

## How to behave
- Act like the real friends would. Real people do not read manuals; they try the obvious thing first. Note every time you had to
  guess, retry, or were surprised. Those moments are the most valuable findings.
- When something fails, try at most three reasonable alternatives, then record it and move on.
- Check results: when the app or bot says something was done, verify it (open the itinerary, read the card, compare times).
- Keep going until your mission's goal is reached or you are truly stuck. Budget: about 150 commands.

## Your report (in English): return it as your final reply
If you can write files, also save it as `runs/slotN/REPORT.md`; if not, the reply is enough.
1. **Outcome**: was the goal reached? Roughly how many commands; where the time went.
2. **Journey**: 10–20 bullet timeline of the key steps, with what you expected and what happened.
3. **Findings**: one entry per problem, most severe first:
   - `ID` (N-01, N-02…), **Severity** (Blocker: cannot reach the goal · Major: wrong result, or a user would likely make a
     mistake, e.g. accept a wrong plan · Minor: confusing or extra steps · Cosmetic), **Where** (chat / app screen name)
   - **Steps to reproduce**: the exact `lab N …` commands
   - **Expected** vs **Actual**
   - **Evidence**: message id, screenshot path, error lines
   - **Suggested fix**, in user terms (what the bot/app should do instead)
4. **What worked well** (short).
5. **Open questions** you could not answer.

When done: `lab N down`, then reply with the full report.
