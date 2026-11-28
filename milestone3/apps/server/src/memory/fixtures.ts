import { openRouterFixtureModels, openRouterReply, replayOpenRouter, type ReplayStep } from '../model/fixtures.js'

// Synthetic OpenRouter answers for the memory pipeline. Replay only: they are not live results or cost measurements.
const returned = openRouterFixtureModels.extraction

export const extraction = (sourceId: string, label: string, city: string | null = null): ReplayStep =>
  replayOpenRouter(openRouterReply(returned, { mentions: [{ label, city, sourceIds: [sourceId] }] }))

export const noMentions = (): ReplayStep => replayOpenRouter(openRouterReply(returned, { mentions: [] }))

export const groundPick = (placeId: string | null): ReplayStep => replayOpenRouter(openRouterReply(returned, { placeId }))

export const summaryReply = (output: unknown): ReplayStep => replayOpenRouter(openRouterReply(returned, output))
