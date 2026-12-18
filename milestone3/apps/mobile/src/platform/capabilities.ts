import { allCapabilities, noCapabilities, type Capabilities } from './api'

export { allCapabilities, noCapabilities, parseCapabilities, type Capabilities } from './api'

/** The screens' switches. Each one says whether a control is offered; a screen that gets `false` hides or disables it. */
export type Features = {
  /** AI Chat, Ask AI, "Change it with AI": plan draft, revise and answer. */
  planning: boolean
  /** Transport options and choosing a route. */
  routes: boolean
  /** Re-analyze a failed import. */
  reanalyze: boolean
  /** Search for a place to add or match to a candidate. */
  placeLookup: boolean
  /** The Invite link in Manage. */
  invite: boolean
  /** Suggest places: Waymark searches the web and adds places to the shortlist as suggestions. Off in the offline demo, which has no search. */
  suggestions: boolean
}

export function featuresFor(input: {
  /** `null` while unknown. */ capabilities: Capabilities | null
  /** The offline demo keeps everything on. */ offline: boolean
  /** An https address other people can open, or null. See `publicServerUrl`. */ publicUrl: string | null
  /** Whether the signed-in person is a member of the open trip. */ member: boolean
}): Features {
  const { capabilities, offline, publicUrl, member } = input
  const caps = offline ? allCapabilities : capabilities ?? noCapabilities
  return {
    planning: caps.planner,
    routes: caps.routes,
    reanalyze: caps.imports,
    placeLookup: caps.placeSearch,
    invite: !offline && !!publicUrl && member,
    suggestions: !offline && caps.suggestions,
  }
}
