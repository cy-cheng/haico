// Waymark v1. These declarations are shared by the mobile app, Discord adapter and server.
export type Id = string
export type Actor = { memberId: Id } // Created by the server from an authenticated session or Gateway event.
// Wave 3: `role` is filled in by the server on every member of a TripView (the organizer, or an ordinary member). `Me` and the people in
// `formerMembers` carry none.
export type MemberRole = 'organizer' | 'member'
export type Member = { id: Id; name: string; role?: MemberRole }
export type MobileAuthStart = { state: string; code_challenge: string; code_challenge_method: 'S256' }
export type MobileAuthReturn =
  | { state: string; code: string }
  | { state: string; error: 'access_denied' }
export type MobileExchange = { code: string; code_verifier: string }
export type MobileSession = { tokenType: 'Bearer'; accessToken: string; expiresAt: string }
// GET /api/v1/me. `expiresAt` is when the bearer session ends if it is not used again (it slides forward on use).
export type Me = Member & { expiresAt: string }
export type ReadScope =
  | { mode: 'from_now' | 'history' }
  | { mode: 'from_message'; messageId: Id }

// A summary selects raw messages inside the already authorized collection window.
export type SummaryRange =
  | { mode: 'from_reply' | 'from_here'; messageId: Id }
  | { mode: 'all_earlier' }
export type Reaction = 'heart' | 'check' | 'minus' | 'cross'
export type SavedSummary = {
  id: Id; range: SummaryRange; firstAt: string; lastAt: string; messageCount: number
  notes: { id: Id; state: 'decided' | 'undecided'; text: string; sourceIds: Id[] }[]
  poll: { id: Id; question: string; options: { id: Id; label: string; voterIds: Id[] }[] } | null
}
export type ImportState =
  | { status: 'queued' | 'running' | 'cancelled' | 'imported' | 'needs_details'; jobId: Id }
  | { status: 'failed'; jobId: Id; reason: string }
export type Source = {
  id: Id; authorId: Id; text: string; url: string | null; at: string
  origin?: 'app' | 'discord'
  importState?: ImportState
  sharedPost?: { url: string; platform: string; author: string | null; thumbnailUrl: string | null }
  // The Discord message was deleted: its text, link and media are gone, and it is left out of future summaries.
  deleted?: boolean
}
export type ScopedSource = {
  tripId: Id; epoch: number; source: Source
  media: { kind: 'link' | 'image' | 'video' | 'audio'; url: string }[]
}
export type Place = {
  id: Id; name: string; coordinates: { lat: number; lng: number } | null
  address?: string; city?: string
  // Wave 2: Google's own classification (`primaryType` and `types` of the Places result), kept so the server can derive a category tag.
  primaryType?: string; types?: string[]
  // The resource name of Google's first photo of the place (`places/{id}/photos/{ref}`), when the search returned one. Not a URL.
  photo?: string
}
// Another branch of the same chain that the search found beside the picked place (at most 4 on a candidate). `distanceMeters` is the
// distance to the landmark the message named, when it named one. A switch to it is a memory edit and leaves a PlaceCorrection.
export type PlaceBranch = { id: Id; name: string; address?: string; distanceMeters?: number }
// A member's switch of the place a candidate points at (another branch, a more exact address). The candidate keeps its votes, sources
// and plan references, so the original message is still the candidate's source; this says who changed it, from what and when.
export type PlaceCorrection = { by: Id; at: string; from: PlaceBranch; to: PlaceBranch }
// Where a place sits: a city is a region the trip is about, never a stop; an area is a district to wander around; a place is one thing to visit.
export type PlaceLevel = 'city' | 'area' | 'place'
export type Candidate = {
  id: Id; label: string; state: 'unresolved' | 'resolved' | 'excluded'
  place: Place | null; choices: Place[]; sourceIds: Id[]
  votes: { memberId: Id; value: Reaction }[]
  notes?: { memberId: Id; text: string }[]
  tags?: string[]; description?: string
  // Absent means `place`. Set from the place's Google types whenever the place is resolved or changed; older data falls back to them.
  level?: PlaceLevel
  // A photo of the place, taken from Google Places when the place was saved. An https URL that needs no key.
  photoUrl?: string
  // Other branches of a chain found beside the picked place, nearest first (at most 4). Empty or absent when the place has no siblings.
  alternatives?: PlaceBranch[]
  // Every switch of this candidate's place, oldest first (the last 10 are kept).
  corrections?: PlaceCorrection[]
  // Present when Waymark suggested the place (the `suggest` command) rather than a member sharing it. The apps list these apart from the
  // group's own places until someone votes for one. `reason` is why it fits this trip, in the members' language; `links` are the web pages
  // the suggestion came from (at most 3). `by` is the member who asked.
  suggested?: { by: Id; at: string; reason: string; links: { url: string; title: string }[] }
}
export type Preference = {
  id: Id; memberId: Id; text: string; confirmed: boolean; sourceIds: Id[]
}
export type MemorySnapshot = {
  summaries: SavedSummary[]
  revision: number; candidates: Candidate[]; preferences: Preference[]; sources: Source[]
}
export type MemoryEdit =
  | { kind: 'resolve'; candidateId: Id; placeId: Id }
  | { kind: 'add_place'; label: string; url?: string; placeId?: Id }
  | { kind: 'switch_branch'; candidateId: Id; placeId: Id } // Another branch of the same chain, one of the candidate's `alternatives`.
  | { kind: 'exclude'; candidateId: Id }
  | { kind: 'restore'; candidateId: Id } // The inverse of exclude: the place is a candidate again (resolved if it has a place, otherwise unresolved).
  | { kind: 'preference'; preferenceId: Id; text: string; confirmed: boolean }
  | { kind: 'vote'; candidateId: Id; value: Reaction | null }
  | { kind: 'set_candidate_note'; candidateId: Id; text: string | null }
  | { kind: 'edit_note'; summaryId: Id; noteId: Id; text: string }
  | { kind: 'vote_option'; summaryId: Id; pollId: Id; optionId: Id | null }

export type Mode = 'walk' | 'rail' | 'bus' | 'taxi' | 'bike' | 'drive' | 'scooter'
// How the group gets between stops. Plans time every leg for it, and the Transport screen starts from it. Absent means `transit`.
// `scooter` is a motorbike or scooter (Google's two-wheeler routes, where Google has them).
export type TravelMode = 'transit' | 'drive' | 'walk' | 'bike' | 'scooter'
export type RouteOption = {
  id: Id; minutes: number | null; fare: { amount: number; currency: string } | null
  transfers: number | null; steps: { mode: Mode; label: string; minutes: number | null }[]
  // True when the times are an estimate. `basis` says why: 'typical_week' is Google's transit answer for the same weekday and time one to
  // eight days ahead (it plans no transit for the real departure); 'web' is a rough figure read from web pages, for places where Google
  // returns no transit at all (Japan). Absent for times computed for the departure itself.
  estimated?: true
  basis?: 'typical_week' | 'web'
  // The pages a 'web' estimate was read from (at most 3), taken from the search results and not from the model's text.
  sources?: { title: string; url: string }[]
}
export type Stop = {
  id: Id; candidateId: Id; start: string; end: string; sourceIds: Id[]
}
export type Leg = {
  fromStopId: Id; toStopId: Id; mode: Mode | 'transit'; minutes: number | null; route?: RouteOption
  // True when Waymark picked `route` itself (the fastest way in the trip's travel mode); absent when a member chose it. A new travel
  // mode picks again for Waymark's routes and keeps a member's when it still fits.
  auto?: true
}
export type Branch = { memberIds: Id[]; stops: Stop[]; legs: Leg[] }
export type Day = {
  date: string; departAt: string; stops: Stop[]; legs: Leg[]
  split: { afterStopId: Id; branches: [Branch, Branch]; meetingStopId: Id } | null
}
export type Itinerary = { days: Day[] }
// `confirmedBy` holds member IDs; with TripView.members the app shows who has confirmed and who has not.
export type AcceptedPlan = { version: number; itinerary: Itinerary; confirmedBy: Id[] }
// One row of GET /api/v1/trips/{t}/versions (newest first). `GET /trips/{t}/versions/{n}` returns the AcceptedPlan itself.
export type VersionSummary = {
  version: number
  // When the version became the accepted one, and by whom (the member who applied a change). Absent for versions stored before history was recorded.
  acceptedAt?: string; acceptedBy?: Id
  // What this version changed from the one before it, as shown on the proposal.
  differences: string[]
  confirmedBy: Id[]
  // True for the version that is accepted now.
  current: boolean
}
export type ManualChange =
  | { kind: 'add_stop'; date: string; candidateId: Id; start: string; end: string }
  | { kind: 'remove_stop'; stopId: Id }
  | { kind: 'retime'; stopId: Id; start: string; end: string }
  | { kind: 'retime_day'; date: string; departAt: string }
  | { kind: 'reorder'; date: string; stopIds: Id[] }
  // `split` is a full Day['split'] (the client supplies the stops, their IDs and the legs); `split: null` merges the day back into one group.
  // `split_day` is the form to prefer when making a split: the server creates the stops, IDs and legs.
  | { kind: 'split'; date: string; split: Day['split'] }
  | { kind: 'choose_route'; fromStopId: Id; toStopId: Id; optionId: Id }
  // Wave 2 additions.
  // Moves one whole-group stop to another day in a single proposal.
  | { kind: 'move_stop'; stopId: Id; toDate: string; start: string; end: string }
  // Splits a day into two groups after an existing whole-group stop. `meeting` is either the whole-group stop that already follows
  // `afterStopId`, or a new stop (a resolved candidate and its time) that is put right after it.
  | { kind: 'split_day'; date: string; afterStopId: Id; branches: SplitBranchDraft[]
    meeting: { stopId: Id } | { candidateId: Id; start: string; end: string } }
  // A new pending proposal whose itinerary is an earlier accepted version (see GET /trips/{t}/versions). It must be the only change of its request.
  | { kind: 'restore_version'; version: number }
// One group of a manual split: who goes, and where and when (resolved candidates only).
export type SplitBranchDraft = { memberIds: Id[]; stops: { candidateId: Id; start: string; end: string }[] }
export type PlanContext = {
  date: string
  window?: { start: string; end: string }
  selectedOption?: { summaryId: Id; pollId: Id; optionId: Id }
}
export type PlanRequest =
  | { kind: 'draft'; instruction?: string; context?: PlanContext }
  | { kind: 'revise'; instruction: string; context?: PlanContext }
  | { kind: 'manual'; changes: ManualChange[] }
export type Base = { planVersion: number; memoryRevision: number }
// Planner codes: HOURS_UNKNOWN and others. Manual changes add PLACE_CLOSED and OUTSIDE_HOURS (opening-hours checks, never a refusal).
// `stopId` is the row the warning belongs to; `date` is the trip day it is about.
export type Warning = { code: string; message: string; stopId?: Id; date?: string }
export type Proposal = {
  id: Id; base: Base; status: 'pending' | 'accepted' | 'rejected' | 'stale'
  preview: Itinerary; differences: string[]; warnings: Warning[]; sourceIds: Id[]
  // The travel mode the trip switches to when this proposal is applied. Absent: the trip keeps its own.
  travel?: TravelMode
  // Plan B: when the plan had to trade something off (a wish it could not keep), the other way out. `instruction` is sent as a revise of
  // this proposal when a member picks it; `label` is the short button text, in the members' language.
  alternative?: { label: string; instruction: string }
}
export type PlanningOption = { id: Id; label: string; sourceIds: Id[] }
export type Outcome =
  // `applied`: the change was made straight away as the new accepted version (a member's own manual change: the group trusts its members,
  // so nobody has to apply it). Without it the proposal is waiting for someone to apply or keep the original.
  | { kind: 'proposal'; proposalId: Id; applied?: true }
  // The AI looked at the request and nothing has to change (the preview equals the accepted itinerary). No proposal is stored, so there is
  // nothing to apply or keep; `notes` are the model's own words on why, in the members' language (never empty).
  // `title` names an answer that is not about the plan (e.g. a new travel mode); without it the app shows "Nothing to change".
  | { kind: 'answer'; notes: string[]; title?: string }
  | { kind: 'clarify'; question: string; options?: PlanningOption[] }
  | { kind: 'memory'; revision: number }
  | { kind: 'summary'; summaryId: Id; sourceIds: Id[] }
  // Places Waymark found on the web and added to the shortlist as suggestions. `note` says what was looked for, or why nothing was added.
  | { kind: 'suggestions'; candidateIds: Id[]; note: string }
// One thing wrong with a manual change, tied to the stop and day it is about. `stopId` is the stop at fault (the later one of two that
// clash, in which case `otherStopId` is the earlier). `code` is one of: OVERLAP, ENDS_BEFORE_START, OUTSIDE_DAY, DEPARTURE_OUTSIDE_DAY,
// PAST_MEETUP, TRAVEL_TIME, BAD_SPLIT, BAD_LEG, UNKNOWN_STOP, UNKNOWN_DAY, OUTSIDE_TRIP, UNRESOLVED_PLACE, PROTECTED_STOP, NOT_A_MEMBER,
// MEMBER_IN_BOTH_GROUPS, MEMBER_UNASSIGNED, TOO_FEW_GROUPS, ALREADY_SPLIT, NO_CHANGE.
export type StopIssue = { code: string; message: string; stopId?: Id; otherStopId?: Id; date?: string }
// `details.issues` is present on an INFEASIBLE refusal of a manual change (including a failed job's `error`): every problem found, not only the first.
export type ApiError = { error: { code: string; message: string; current?: Base; details?: { issues: StopIssue[] } } }
export type Job =
  | { id: Id; status: 'queued' | 'running' | 'cancelled' }
  | { id: Id; status: 'succeeded'; result: Outcome }
  | { id: Id; status: 'failed'; error: ApiError['error'] }
export type JobRef = { jobId: Id }

// Who may apply or dismiss a pending change. `anyone` (the default): every member. `organizer`: only the organizer, for `decide` of either kind.
export type ApplyPolicy = 'anyone' | 'organizer'
export type TripPoint = { label: string; time: string | null }
export type NightStay = { date: string; stay: string }
export type TripInfo = {
  id: Id; name: string; channelId: Id; timezone: string; firstDate: string; lastDate: string
  creatorId?: Id; channelName?: string
  // `stay` is the default place to sleep. `nights` overrides it for single nights (the night that starts on `date`). `start` is where the group
  // leaves from on the first day and `end` is where it splits up on the last day; `time` is "HH:MM" (leave at / be there by), or null.
  details?: {
    cities: string[]; stay: string | null; flights: string | null; pace: string[]; transport?: TravelMode
    nights?: NightStay[]; start?: TripPoint | null; end?: TripPoint | null
  }
  // Filled in by GET /api/v1/trips (the list), so a trip picker needs no second request per trip.
  memberCount?: number
  // Wave 3. The organizer starts as the creator and moves with `transfer_organizer`. Always present in what the server sends.
  organizerId?: Id
  applyPolicy?: ApplyPolicy
  // True while the trip is archived: read-only, and its Discord channel is free for a new trip. Absent (or false) otherwise. The list puts archived trips last.
  archived?: boolean
  // The secret half of the invite link. Sent only inside a TripView to a member, never in the trip list or to anyone else.
  inviteToken?: string
}
export type TripView = {
  trip: TripInfo; members: Member[]; collection: 'inactive' | 'active' | 'paused'
  epoch: number; scope: ReadScope | null; memory: MemorySnapshot
  accepted: AcceptedPlan | null; pending: Proposal[]
  // Wave 3. People who left or were removed. Their votes, notes, messages and split groups still name them: look a member ID up in
  // `members` first and here second, and show a person found only here as a former member ("Ben (left)"). Absent when nobody has left.
  formerMembers?: Member[]
  // The id of the newest entry of the shared AI chat (GET /trips/{t}/chat), 0 for an empty chat. When it grows, fetch the new entries.
  chatRevision?: number
}
export type NewTrip = Omit<TripInfo, 'id' | 'creatorId' | 'channelName' | 'memberCount' | 'organizerId' | 'applyPolicy' | 'archived' | 'inviteToken'>
export type TripDetails = NonNullable<TripInfo['details']>

// Where the group sleeps, starts and ends each day. These are the only runtime values in this file: pure helpers the server and the app share.
// The stay of the night that starts on `date`: its own entry, else the default stay.
export function stayOn(details: Pick<TripDetails, 'stay' | 'nights'> | undefined, date: string): string | null {
  return details?.nights?.find(night => night.date === date)?.stay || details?.stay || null
}
// Where a day starts: Day 1 is the trip's start (else the stay of that night); any other day is the stay of the night before.
// `dates` are the trip's dates in order.
export function dayStartPoint(details: TripDetails | undefined, dates: readonly string[], date: string): TripPoint | null {
  const index = dates.indexOf(date)
  if (index < 0) return null
  if (index === 0 && details?.start?.label) return details.start
  const stay = stayOn(details, index === 0 ? date : dates[index - 1]!)
  return stay ? { label: stay, time: null } : null
}
// Where a day ends: the last day is the trip's end (nothing when it is not set); any other day is the stay of that night.
export function dayEndPoint(details: TripDetails | undefined, dates: readonly string[], date: string): TripPoint | null {
  const index = dates.indexOf(date)
  if (index < 0) return null
  if (index === dates.length - 1) return details?.end?.label ? details.end : null
  const stay = stayOn(details, date)
  return stay ? { label: stay, time: null } : null
}
// Every date from `first` to `last`, at most 91 of them.
export function tripDays(first: string, last: string): string[] {
  const dates: string[] = []
  for (let time = Date.parse(first + 'T00:00:00Z'); time <= Date.parse(last + 'T00:00:00Z') && dates.length < 91; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10))
  }
  return dates
}
// What `update_trip` may change. Every field is optional but at least one is required. `details` merges: a key that is present replaces
// that detail (`stay: null` clears it), a key that is absent stays as it was.
// `applyPolicy` may be changed by the organizer only.
export type TripPatch = {
  name?: string; firstDate?: string; lastDate?: string; timezone?: string
  details?: Partial<TripDetails>
  applyPolicy?: ApplyPolicy
}
export type SyncCommand =
  | { kind: 'collect'; scope: ReadScope }
  | { kind: 'pause' }
  | { kind: 'edit_memory'; memoryRevision: number; edit: MemoryEdit }
  | { kind: 'decide'; proposalId: Id; action: 'apply' | 'reject' }
  | { kind: 'confirm' | 'unconfirm'; planVersion: number }
  | ({ kind: 'update_trip' } & TripPatch)
  // Wave 3. Organizer only unless noted. All answer with the updated TripView.
  | { kind: 'transfer_organizer'; memberId: Id }
  | { kind: 'remove_member'; memberId: Id }
  // Replaces the invite token: every link made before it stops working. The new token comes back in TripView.trip.inviteToken.
  | { kind: 'rotate_invite' }
  // Read-only from now on; the Discord channel is released. `unarchive_trip` takes it back if no other trip has it meanwhile (409 CHANNEL_ALREADY_BOUND otherwise).
  | { kind: 'archive_trip' } | { kind: 'unarchive_trip' }
// Commands after which the caller can no longer read the trip, so they answer with a TripExit instead of a TripView.
// `leave_trip`: any member. `delete_trip`: the organizer; `confirmName` must equal the trip's name exactly.
export type ExitCommand = { kind: 'leave_trip' } | { kind: 'delete_trip'; confirmName: string }
export type TripExit = { tripId: Id; exit: 'left' | 'deleted' }
export type AsyncCommand =
  | { kind: 'summarize'; range: SummaryRange }
  | { kind: 'retry_import'; sourceId: Id }
  | { kind: 'plan'; base: Base; request: PlanRequest; replacesProposalId?: Id }
  | { kind: 'answer'; jobId: Id; text: string; optionId?: never }
  | { kind: 'answer'; jobId: Id; optionId: Id; text?: never }
  // Ask Waymark to find places on the web that fit the trip and add them to the shortlist, marked as suggestions. `text` says what to look
  // for ("a lunch near Jiufen", "推薦宜蘭景點"); `date` is the day the places are for, when there is one.
  // `fromDiscord` is set only by the bot (the HTTP API refuses it): a failure is then reported in the channel, otherwise only in the app.
  | { kind: 'suggest'; text?: string; date?: string; fromDiscord?: true }
  // How the group gets between stops, for the whole trip at once: the trip's `details.transport` changes, and every leg of the accepted
  // itinerary and of the pending proposals is shown in that mode and timed again. A route a member chose for another mode is dropped.
  // Stops do not move, so the version and its confirmations stay. The answer (an `answer` Outcome) says how many legs were timed.
  | { kind: 'set_travel'; travel: TravelMode }
export type Command = SyncCommand | AsyncCommand | ExitCommand

// Session and event identity enter through B. Ports below run inside the shared server.
export interface TripPort {
  list(actor: Actor): Promise<TripInfo[]>
  forChannel(actor: Actor, channelId: Id): Promise<TripInfo | null>
  create(actor: Actor, input: NewTrip, key: Id): Promise<TripInfo>
  // `invite` is the trip's current invite token (TripView.trip.inviteToken, the `invite=` of a join link). A member who is already in needs none.
  join(actor: Actor, tripId: Id, key: Id, invite?: string): Promise<TripView>
  view(actor: Actor, tripId: Id): Promise<TripView>
  proposal(actor: Actor, tripId: Id, proposalId: Id): Promise<Proposal>
  searchPlaces(actor: Actor, tripId: Id, query: string): Promise<Place[]>
  routeOptions(actor: Actor, tripId: Id, version: number, fromStopId: Id, toStopId: Id, modes: Mode[]): Promise<RouteOption[]>
  job(actor: Actor, tripId: Id, jobId: Id): Promise<Job>
  calendar(actor: Actor, tripId: Id, version: number): Promise<string>
  onMessage(channelId: Id, source: Source, media: ScopedSource['media']): Promise<JobRef | null>
  run(actor: Actor, tripId: Id, cmd: SyncCommand, key: Id): Promise<TripView>
  run(actor: Actor, tripId: Id, cmd: ExitCommand, key: Id): Promise<TripExit>
  run(actor: Actor, tripId: Id, cmd: AsyncCommand, key: Id, discordSource?: Source): Promise<JobRef>
}
export type PlaceFacts = {
  placeId: Id; openingIntervals: { start: string; end: string }[] | null
  // True when the intervals come from the usual weekly hours because Google's dated hours do not reach the date (holidays may differ).
  regularHours?: true
}
export interface MemoryPort {
  ingest(input: ScopedSource): Promise<void>
  snapshot(tripId: Id): Promise<MemorySnapshot>
  edit(actor: Actor, tripId: Id, atRevision: number, edit: MemoryEdit): Promise<void>
  summarize(tripId: Id, range: SummaryRange, allowedSources: Source[]): Promise<Extract<Outcome, { kind: 'summary' }>>
  searchPlaces(tripId: Id, query: string): Promise<Place[]>
  facts(placeId: Id, date: string, timezone: string): Promise<PlaceFacts>
}
export interface TranscriptionPort {
  transcribe(input: { sourceId: Id; audio: Uint8Array }): Promise<{ text: string; sourceId: Id }>
}
export type GenerationInput = {
  trip: TripInfo; members: Member[]; memory: MemorySnapshot; accepted: AcceptedPlan | null
  request: PlanRequest; requestSourceId: Id; editing: Proposal | null
  answers: (Source & { selectedOption?: PlanningOption })[]
}
export type DraftResult =
  | { kind: 'drafted'; preview: Itinerary; sourceIds: Id[]; warnings: Warning[] }
  | { kind: 'patch'; changes: ManualChange[]; sourceIds: Id[]; warnings: Warning[] }
  | Extract<Outcome, { kind: 'clarify' }>
export interface PlannerPort {
  generate(input: GenerationInput): Promise<DraftResult>
}
export interface ReviewPort {
  accepted(tripId: Id): Promise<AcceptedPlan | null>
  pending(tripId: Id): Promise<Proposal[]>
  get(tripId: Id, proposalId: Id): Promise<Proposal>
  propose(tripId: Id, base: Base, draft: Exclude<DraftResult, {kind: 'clarify'}>, replacesProposalId?: Id): Promise<Proposal>
  decide(actor: Actor, tripId: Id, proposalId: Id, action: 'apply' | 'reject', key: Id): Promise<void>
  setConfirmation(actor: Actor, tripId: Id, version: number, confirmed: boolean, key: Id): Promise<void>
  calendar(tripId: Id, version: number): Promise<string>
}
export interface ModelPort {
  generate(input: {
    task: 'extract' | 'ground' | 'summarize' | 'draft' | 'revise' | 'interpret' | 'travel' | 'suggest'; instruction: string; text: string; images?: string[]
    jsonSchema: Record<string, unknown>
    // Lets the model search the web. The answer is then `{ answer, citations }` (the parsed JSON and the pages it used) instead of the bare JSON.
    web?: boolean
  }): Promise<unknown>
}
export interface RoutesPort {
  options(fromPlaceId: Id, toPlaceId: Id, departAt: string, modes: Mode[]): Promise<RouteOption[]>
}

// Additions for B1 (identity, trip lifecycle, jobs). Nothing above this line changed.
// A short-lived download URL for one accepted version, minted for one member (`{origin}/calendar/{tripId}.ics?...`).
export type CalendarLink = { url: string; expiresAt: string }
// Codes the server sends in ApiError['error'].code.
export type ApiErrorCode =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'INVALID_INPUT' | 'INFEASIBLE' | 'UNSUPPORTED_COMMAND' | 'INTERNAL'
  | 'STALE_BASE' | 'ALREADY_DECIDED' | 'KEY_REUSED' | 'IMPORT_NOT_RETRYABLE' | 'UPSTREAM_UNAVAILABLE'
  | 'CHANNEL_ALREADY_BOUND' | 'CHANNEL_CHECK_UNAVAILABLE' | 'AUTH_NOT_CONFIGURED' | 'MEDIA_UNAVAILABLE' | 'RATE_LIMITED'
  | 'TRIP_DAYS_IN_USE' | 'TRIP_DATES_CHANGED'
  // Wave 3. ORGANIZER_ONLY 403: an organizer-only action (or applying under the `organizer` policy) by someone else. TRIP_ARCHIVED 409: the trip is read-only.
  // INVITE_INVALID 403: join without the current invite token. ORGANIZER_MUST_TRANSFER 409: the organizer cannot leave or be removed while others
  // remain. LAST_MEMBER 409: the only member cannot leave (archive or delete instead).
  | 'ORGANIZER_ONLY' | 'TRIP_ARCHIVED' | 'INVITE_INVALID' | 'ORGANIZER_MUST_TRANSFER' | 'LAST_MEMBER'

// Wave 1 additions. GET /api/v1/channels/{channelId}: what the create-trip screen shows instead of a raw channel ID.
export type ChannelInfo = {
  channelId: Id
  // Discord's names, only when the server could look them up and this person can read the channel; otherwise null.
  name: string | null; guildName: string | null
  // Whether this person can read the channel. Null when the server cannot check (no bot token).
  canRead: boolean | null
  // True when `name` and `canRead` came from Discord. False means only the ID is known.
  resolved: boolean
  // The channel already has a trip. `tripId` is set only when this person is a member of it.
  hasTrip: boolean; tripId?: Id
  // Why the names are missing, in words for the person, when `resolved` is false.
  note?: string
}

// Wave 3. The shared AI chat of a trip: GET /api/v1/trips/{t}/chat?before=<id>&limit=50. One log per trip, the same for every member; the server
// writes it where `plan` and `answer` are handled. Entries are never changed after they are written. `id` is a decimal integer that grows with
// every entry of the trip (compare with Number(id)); `chatRevision` in TripView is the newest one. A turn is the entries that share a `jobId`.
export type ChatEntry = { id: Id; at: string } & (
  // A member's message to the AI. `answers` is the clarify job whose question it answers. `context` is the day and window it was about.
  | { kind: 'message'; memberId: Id; jobId: Id; text: string; context?: PlanContext; answers?: Id }
  // A member's pick: an option of a clarify question (`answers`) or of a saved poll (`context.selectedOption`).
  | { kind: 'pick'; memberId: Id; jobId: Id; optionId: Id; label: string; context?: PlanContext; answers?: Id }
  // The AI asks a question; with `options` it is an A/B/C choice. Answer with the `answer` command and this `jobId`.
  | { kind: 'clarify'; jobId: Id; question: string; options?: PlanningOption[] }
  // The AI's result: a pending change. Read it with GET /trips/{t}/proposals/{proposalId} (its status says whether it was applied or kept).
  | { kind: 'proposal'; jobId: Id; proposalId: Id }
  // The AI's result when nothing has to change: only its note, no proposal (the `answer` Outcome of the job). Shown as "Nothing to change".
  | { kind: 'answer'; jobId: Id; notes: string[]; title?: string }
  // The result of a `suggest` job: the places it added (shortlist candidates with `suggested`) and its note.
  | { kind: 'suggestions'; jobId: Id; candidateIds: Id[]; note: string }
  // The job's progress line. `working` is written when the request is accepted, with the steps the app shows; a job that ended without a result
  // writes `failed` or `cancelled` (with the error). A `working` entry with no later entry of the same jobId is still running.
  | { kind: 'status'; jobId: Id; state: 'working'; steps: string[] }
  | { kind: 'status'; jobId: Id; state: 'failed'; error: { code: string; message: string } }
  | { kind: 'status'; jobId: Id; state: 'cancelled' }
)
// Newest-last. Without `before` it is the newest `limit` entries; with `before` it is the `limit` entries just before that id. Both come in
// ascending order. `hasMore` says older entries exist; the next page is `before = entries[0].id`.
export type ChatPage = { entries: ChatEntry[]; hasMore: boolean; revision: number }
