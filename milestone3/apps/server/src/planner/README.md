# Planner

The plan jobs (`plan.draft`, `plan.revise`, `answer`) in `handlers.ts`: collect facts, render the input (`prompt.ts`), call the planning model
through `generateValidated` (one repair at most), check the answer (`validate.ts`, `check.ts`), estimate travel and store a proposal.

## Study fixtures (study use only)

For the controlled user study the "AI revision" has to be the same for every participant. `WAYMARK_STUDY_FIXTURES=<directory>` (off when unset;
in the container `/data/study-fixtures`) lets the **planning** model call of a trip return canned answers. Everything else stays real:
the interpreter and extraction calls, `collectFacts`, validation and repair, proposal storage, the Discord cards and travel estimates.
Do not set it on a server that real users plan on.

- Hook: `execute()` in `handlers.ts` wraps `services.model` with `withStudyFixture` (`study-fixtures.ts`) for the one `generateValidated` call, because
  the trip ID, the candidates and the itinerary the plan starts from are all known there. Only the planning tasks (`draft`, `revise`) are touched.
- File: `<directory>/<tripId>.json` is `{"answers": [ ... ]}`. An answer is written in names, so it can be written before the trip exists:

  ```json
  { "answers": [
    { "kind": "drafted", "days": [
      { "day": 2, "departAt": "09:00", "stops": [ { "place": "Fushimi Inari Taisha", "start": "09:30", "end": "11:00" } ] } ] },
    { "kind": "patch", "warnings": [], "changes": [
      { "kind": "add_stop", "day": 2, "place": "Nishiki Market", "start": "13:00", "end": "14:00" },
      { "kind": "remove_stop", "day": 2, "place": "Kinkaku-ji" },
      { "kind": "retime", "day": 2, "place": "Fushimi Inari Taisha", "start": "09:00", "end": "10:30" },
      { "kind": "retime_day", "day": 2, "departAt": "08:30" },
      { "kind": "reorder", "day": 2, "places": ["Nishiki Market", "Fushimi Inari Taisha"] } ] } ] }
  ```

  A day is `"date": "YYYY-MM-DD"` or `"day": N` (Day 1 = the trip's first date). Times are trip-local `"HH:MM"` (or a full ISO instant); the trip's UTC
  offset is added as in a real answer. `place` is matched, case-insensitively, against the label or Google name of the trip's **resolved**
  candidates (exact first, then a name contained in exactly one candidate). A stop (`remove_stop`, `retime`, `reorder`) is the one that holds that
  place on that date in the itinerary the plan starts from. A drafted answer that names only some days gets the others as empty days (`fillDepartAt`,
  default `09:00`) when there is no itinerary yet. Optional on an answer: `warnings: [{code, message}]`, `sourceIds`.
- Use: each answer once, in order. The answer is taken on the job's first planning call and recorded in `<directory>/<tripId>.used` (one line each,
  fsynced), so a restart does not replay it; delete that file to start the trip's file again. A repair call in the same job gets the same answer.
  When every answer is used, the real model answers again (one log line says so).
- Failure: a name that cannot be resolved, or a broken file, fails the job (`INTERNAL`, "The study fixture could not be applied: ...") with a log line
  naming the trip and the reason. It consumes nothing and never falls back to the real model.
- Log: one line at start when on, one line per answer used (`Study fixture: trip <id> used canned answer N of M.`).
- Tests: `study-fixtures.test.ts`. The user study no longer uses this: its sessions are run by hand on the live server. The tooling that wrote
  these files was `milestone4/user-study/tools/`, removed after commit `ed21d37` (see git history).
