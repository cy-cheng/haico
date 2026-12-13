// A new plan request (draft or revise typed in AI Chat, "Change it with AI", Ask AI) applies nothing, so when the trip moved on under it
// (409 STALE_BASE) it simply runs again on the latest trip. Decisions (Apply, Keep original, Confirm) never go through here. No React.
import type { Base, PlanRequest, TripView } from '@waymark/contracts'
import { RequestError } from '../../platform/api'

export const isStaleBase = (error: unknown): boolean => error instanceof RequestError && error.status === 409 && error.detail.code === 'STALE_BASE'

/** The version of the trip a plan request is made against. */
export const baseOf = (view: Pick<TripView, 'accepted' | 'memory'>): Base => ({ planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision })

/** Only a request in words is run again by itself: a manual edit names stops of the version the person was looking at. */
export const resendable = (request: PlanRequest): boolean => request.kind !== 'manual'

/** The proposal a request replaces stays only while it is still waiting on the latest trip; otherwise the request stands on its own. */
export const replacesOn = (view: { pending: readonly { id: string }[] }, id: string | undefined): string | undefined =>
  id && view.pending.some((proposal) => proposal.id === id) ? id : undefined

/**
 * Sends a plan request against `view`. If it fails with STALE_BASE, reloads the trip and sends it once more against the latest one. A second
 * failure (or any other failure) is left to the caller to show. `error` tells what the last `send` failed with.
 */
export async function sendOnLatest<V extends { pending: readonly { id: string }[] }>(args: {
  view: V; replaces?: string; request: PlanRequest
  send(view: V, replaces: string | undefined): Promise<boolean>
  error(): unknown
  reload(): Promise<V>
}): Promise<boolean> {
  const { view, replaces, request, send } = args
  if (await send(view, replaces)) return true
  if (!resendable(request) || !isStaleBase(args.error())) return false
  let latest: V
  try { latest = await args.reload() } catch { return false }
  return send(latest, replacesOn(latest, replaces))
}
