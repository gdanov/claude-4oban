import type { ModelUsage } from 'claude-code'

import type { Progress } from './milestone'

/** What the plugin knows about the session's conversation and how the work in it goes. */
export type Track = {
  /** The tokens the last request carried; absent until the first one after the start or a compaction. */
  readonly size?: number | undefined
  /** The tokens the conversation gained since the last milestone, and in the stage before it. */
  readonly grown: number
  readonly last: number
  /** The requests to the model since the session began. */
  readonly requests: number
  readonly model: string
  /** Whether something changed since the last milestone, or a list of tasks was begun. */
  readonly hasWorked: boolean
  /** Whether the last test run failed. */
  readonly isFailing: boolean
  /** The tasks on the agent's list that are not done. */
  readonly open: ReadonlyArray<string>
  /** Whether each checked turn since the last compaction broke a rule, oldest first. */
  readonly turns: ReadonlyArray<boolean>
}

export const NEW_TRACK: Track = { grown: 0, last: 0, requests: 0, model: '', hasWorked: false, isFailing: false, open: [], turns: [] }

/** The tokens a request carried. */
const carried = (usage: ModelUsage): number => usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens

/** The track after a request to the model. What the first one of a conversation carries is no growth. */
export const requested = (track: Track, usage: ModelUsage & { readonly model: string }): Track => {
  const size = carried(usage)
  return { ...track, size, model: usage.model, requests: track.requests + 1, grown: track.grown + Math.max(0, size - (track.size ?? size)) }
}

/** The track after a call that ran. Tests that go on in the background say nothing yet. */
export const progressed = (track: Track, { tests, open, isBegun }: Progress, isWork: boolean): Track => ({
  ...track,
  open,
  hasWorked: track.hasWorked || isWork || isBegun,
  isFailing: tests === 'failed' || (track.isFailing && tests !== 'passed'),
})

/** The track once a milestone ended a stage of the work. */
export const staged = (track: Track): Track => ({ ...track, last: track.grown, grown: 0, hasWorked: false })

export const checkedTurn = (track: Track, isBroken: boolean): Track => ({ ...track, turns: [...track.turns, isBroken] })

export const compacted = (track: Track): Track => ({ ...track, size: undefined, turns: [] })

const isCounted = (entry: unknown): entry is { readonly action: unknown; readonly requests: number; readonly isBroken?: unknown } =>
  typeof entry === 'object' && entry !== null && 'event' in entry && entry.event === 'session' && 'action' in entry && 'requests' in entry && typeof entry.requests === 'number'

/** The track as far as the session's log tells it. */
export const trackIn = (entries: ReadonlyArray<unknown>): Track =>
  entries
    .filter(isCounted)
    .reduce((track, { action, requests, isBroken }) => ({ ...(action === 'compacted' ? compacted(track) : action === 'turn' ? checkedTurn(track, isBroken === true) : track), requests }), NEW_TRACK)

/** What the last compaction came to, in tokens: the conversation after it, the part of that no cache held, and the summary. */
export type Compaction = { readonly after: number; readonly fresh: number; readonly summary: number }

/** What the first request after a compaction tells about it. */
export const measured = (usage: ModelUsage, summary: number): Compaction => ({ after: carried(usage), fresh: usage.input_tokens + usage.cache_creation_input_tokens, summary })

export const compactionIn = (stored: unknown): Compaction | undefined =>
  typeof stored === 'object' && stored !== null && 'after' in stored && 'fresh' in stored && 'summary' in stored &&
  typeof stored.after === 'number' && typeof stored.fresh === 'number' && typeof stored.summary === 'number'
    ? { after: stored.after, fresh: stored.fresh, summary: stored.summary }
    : undefined

/**
 * What a token costs, as a multiple of a plain input token: read from the
 * cache, by model, written to it, and answered. Nothing the plugin can read has
 * these prices, so they stand here; a model that is missing gets no estimate.
 */
const READ: Readonly<Record<string, number>> = {
  'claude-fable-5-2': 0.025,
  'claude-fable-5-1': 0.025,
  'claude-mythos-5-2': 0.025,
  'claude-mythos-5-1': 0.025,
  'claude-opus-5-6': 0.05,
  'claude-opus-5-5': 0.05,
  'claude-sonnet-5-6': 0.05,
  'claude-sonnet-5-5': 0.05,
  'claude-fable-5': 0.1,
  'claude-opus-5': 0.1,
  'claude-sonnet-5': 0.1,
  'claude-haiku-5-5': 0.1,
}
const WRITTEN = { '5m': 1.25, '1h': 2 }
const ANSWERED = 5

/** How long the cache keeps what is written to it. */
export type Ttl = keyof typeof WRITTEN

const MODEL = /claude-[a-z]+-\d+(?:-\d{1,2})?(?!\d)/

/**
 * After how many requests a compaction has earned back what it costs: one
 * reading of the whole conversation, the summary, and writing the new start to
 * the cache. Absent when that cannot be known or the conversation would not
 * get smaller.
 */
export const breakEven = (size: number, model: string, ttl: Ttl, known: Compaction | undefined): number | undefined => {
  const read = READ[MODEL.exec(model)?.[0] ?? '']
  return read === undefined || known === undefined || size <= known.after
    ? undefined
    : Math.ceil((read * size + ANSWERED * known.summary + WRITTEN[ttl] * known.fresh) / (read * (size - known.after)))
}

/** Whether the last two checked turns broke a rule while most of those before them were clean. */
const isSlipping = (turns: ReadonlyArray<boolean>): boolean => {
  const before = turns.slice(0, -2)
  return before.length > 0 && turns.slice(-2).every(isBroken => isBroken) && before.filter(isBroken => !isBroken).length > before.length / 2
}

/** What speaks for compacting at a milestone. */
export type Advice = {
  readonly size: number
  /** The tokens left before the engine compacts by itself, and what the last stage took; given when the next one may not fit. */
  readonly room?: { readonly left: number; readonly last: number }
  /** Given when the session has already made as many requests as it takes to earn a compaction back. */
  readonly breakEven?: number
  /** Whether the agent has begun to break rules. */
  readonly isSlipping: boolean
}

/** What speaks for compacting once a stage is over; undefined when nothing does or it would make nothing smaller. */
export const adviceOn = (track: Track, size: number, limit: number, ttl: Ttl, known: Compaction | undefined): Advice | undefined => {
  const left = Math.max(0, limit - size)
  const requests = breakEven(size, track.model, ttl, known)
  const advice: Advice = {
    size,
    ...(left < track.last ? { room: { left, last: track.last } } : {}),
    ...(requests !== undefined && requests <= track.requests ? { breakEven: requests } : {}),
    isSlipping: isSlipping(track.turns),
  }
  const isWorthIt = advice.room !== undefined || advice.breakEven !== undefined || advice.isSlipping
  return isWorthIt && size > (known?.after ?? 0) ? advice : undefined
}
