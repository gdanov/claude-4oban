import type { EngineInterface, ModelUsage, SessionCompacted } from 'claude-code'

import { markOf } from './acts'
import { changeOf, filesIn } from './changes'
import { areFree } from './free'
import { whereabouts, type Work } from './inspect'
import { type Done, progressOf, type StageCall } from './milestone'
import { off } from './off'
import { errorText, isAbort, logged, record } from './record'
import { type Advice, adviceOn, checkedTurn, compacted, type Compaction, compactionIn, measured, NEW_TRACK, progressed, requested, staged, type Track, trackIn } from './room'
import { isWorking } from './running'
import { adviceText, COMPACT_SPEC, keepText, resumeText } from './texts'
import { declared } from './tool'

/** What the agent asked for with the compact tool. */
type Handover = {
  readonly keep: string
  readonly next: string | undefined
  /** Whether the turn it was asked in is over. */
  readonly isDue: boolean
  /** Whether the conversation was compacted since, by the engine or the user. */
  readonly isCompacted: boolean
}

let track: Track = NEW_TRACK
/** The last compaction the plugin saw, in this session or an earlier one. */
let known: Compaction | undefined
/** The tokens of the summary that has just taken the conversation's place, until the first request after it. */
let summary: number | undefined
let handover: Handover | undefined
/** How many messages the user has sent. */
let heard = 0
let isReady = false

const STORED = 'compaction'

/** The tokens the conversation takes up; undefined until the first request tells. */
export const sizeNow = (): number | undefined => track.size

/** Declares the compact tool where somebody can see the session go on by itself. */
export async function offerCompaction($: EngineInterface, isInteractive: boolean): Promise<void> {
  isReady = isInteractive && (await declared($, { name: 'compact', ...COMPACT_SPEC, title: 'Compact', isDeferred: false }, 'room'))
}

async function lastCompaction($: EngineInterface): Promise<Compaction | undefined> {
  try {
    return compactionIn(await $.store.get(STORED))
  } catch (err) {
    await off($, 'room', { event: 'session', action: 'measure-failed', reason: errorText(err) })
    return undefined
  }
}

/** Takes up what the log and earlier sessions know, when another conversation took the place of the one known. */
export async function resume($: EngineInterface, session: string): Promise<void> {
  handover = undefined
  summary = undefined
  track = trackIn(await logged($, session))
  known = await lastCompaction($)
}

/** Takes in a request of the main conversation. */
export async function countRequest($: EngineInterface, usage: (ModelUsage & { readonly model: string }) | null): Promise<void> {
  if (usage !== null) {
    track = requested(track, usage)
    const learned = summary === undefined ? undefined : measured(usage, summary)
    summary = undefined
    known = learned ?? known
    if (learned !== undefined) {
      await record($, { event: 'session', action: 'shrunk', after: learned.after, requests: track.requests })
      await $.store.set(STORED, learned).catch((err: unknown) => off($, 'room', { event: 'session', action: 'measure-failed', reason: errorText(err) }))
    }
  }
}

/** Whether a call was work on something other than the agent's own files. */
async function isWork($: EngineInterface, e: StageCall, done: Done, own: ReadonlyArray<string>): Promise<boolean> {
  const mark = markOf(e.tool, done)
  const isRun = mark === undefined || mark === 'error'
  const { cwd } = await whereabouts($)
  const change = changeOf(e, cwd)
  const files = e.tool === 'Bash' ? filesIn(e.command, cwd) : (change?.files ?? [])
  const isDelegated = (e.tool === 'Agent' || e.tool === 'Workflow') && change !== undefined
  return isRun && (isDelegated || (files.length > 0 && !(await areFree($, files, own, cwd))))
}

const reasonsIn = ({ room, breakEven, isSlipping }: Advice): ReadonlyArray<'room' | 'cost' | 'rules'> => [
  ...(room === undefined ? [] : ['room' as const]),
  ...(breakEven === undefined ? [] : ['cost' as const]),
  ...(isSlipping ? ['rules' as const] : []),
]

async function advised($: EngineInterface): Promise<string | undefined> {
  const { context, promptCache } = await $.session.usage({ breakdown: 'summary' })
  const size = context.tokens ?? track.size ?? 0
  const limit = context.breakdown?.autoCompactThreshold ?? context.window
  const advice = adviceOn(track, size, limit, promptCache?.ttl ?? '5m', known)
  if (advice !== undefined) {
    await record($, {
      event: 'session',
      action: 'advised',
      reasons: reasonsIn(advice),
      size,
      ...advice.room,
      ...(advice.breakEven === undefined ? {} : { breakEven: advice.breakEven }),
    })
  }
  return advice === undefined ? undefined : adviceText(advice)
}

/**
 * Takes in what a call did. When it finished a step of the work and something
 * speaks for compacting, answers with what the agent reads about it. A step
 * that ends while tests fail, agents work or `isOpen` holds is not over: the
 * next one that ends counts for both. Never rejects.
 */
export async function afterCall($: EngineInterface, e: StageCall & { readonly agentId?: string | undefined }, done: Done, own: ReadonlyArray<string>, isOpen: () => boolean): Promise<string | undefined> {
  try {
    const hasWorked = await isWork($, e, done, own)
    const progress = e.agentId === undefined ? progressOf(e, done, track.open) : { open: track.open, isBegun: false, isMilestone: false }
    track = progressed(track, progress, hasWorked)
    const isFree = progress.isMilestone && !(await isWorking($, []))
    // Of calls made together, another one may have ended the stage meanwhile.
    const isOver = isFree && track.hasWorked && !track.isFailing && !isOpen()
    if (isOver) track = staged(track)
    return isOver && isReady ? await advised($) : undefined
  } catch (err) {
    await off($, 'room', { event: 'session', action: 'advice-failed', reason: errorText(err) })
    return undefined
  }
}

/** Keeps what came of the check of a turn that is over; nothing when it was not checked. */
export async function countTurn($: EngineInterface, { rounds, broken }: Pick<Work, 'rounds' | 'broken'>): Promise<void> {
  if (rounds > 0) {
    const isBroken = broken.length > 0
    track = checkedTurn(track, isBroken)
    await record($, { event: 'session', action: 'turn', isBroken, requests: track.requests, ...(track.size === undefined ? {} : { size: track.size }) })
  }
}

/** Logs a compaction with what the checks before it found, and begins to count anew. */
export async function countCompaction($: EngineInterface, trigger: string, done: SessionCompacted): Promise<void> {
  const { turns, requests, size } = track
  const before = done.tokensBefore ?? size
  track = compacted(track)
  // Without a count of its own, the summary's length says about how many tokens it has.
  summary = done.usage?.output_tokens ?? Math.round((done.messages[0]?.text.length ?? 0) / 4)
  handover = handover === undefined ? undefined : { ...handover, isCompacted: true }
  await record($, {
    event: 'session',
    action: 'compacted',
    trigger,
    ...(before === undefined ? {} : { before }),
    turns: turns.length,
    broken: turns.filter(isBroken => isBroken).length,
    requests,
  })
}

/** Has the conversation compacted once the turn is over; with `next` the agent goes on by itself after that. */
export const plan = (keep: string, next: string | undefined): void => {
  handover = { keep, next, isDue: false, isCompacted: false }
}

/** Whether the turn came to its end, or was stopped and nothing comes of the plan. */
export const settlePlan =(isAnswered: boolean): void => {
  handover = isAnswered && handover !== undefined ? { ...handover, isDue: true } : undefined
}

/** The user said something, which comes before anything the agent planned. */
export const giveWay = (): void => {
  handover = undefined
  heard += 1
}

/** Whether the conversation was compacted, or could not be for a reason other than the user stopping it. */
async function isCompactionOver($: EngineInterface, instructions: string): Promise<boolean> {
  const failure = await $.session.compact({ instructions }).then(({ skip }) => skip, errorText)
  if (failure !== undefined) await off($, 'room', { event: 'session', action: 'compact-failed', reason: failure })
  return !isAbort(failure)
}

async function goOn($: EngineInterface, next: string): Promise<void> {
  const failure = await $.prompt.submit({ text: resumeText(next) }).then(({ drop }) => drop, errorText)
  if (failure !== undefined) await off($, 'room', { event: 'session', action: 'next-failed', reason: failure })
}

async function handOver($: EngineInterface, { keep, next, isCompacted }: Handover): Promise<void> {
  const heardBefore = heard
  const isOver = isCompacted || (await isCompactionOver($, keepText(keep, next)))
  if (isOver && next !== undefined && heard === heardBefore) await goOn($, next)
}

/** Does what the agent planned, now that the session is idle. */
export async function whenIdle($: EngineInterface): Promise<void> {
  const due = handover?.isDue === true ? handover : undefined
  if (due !== undefined) {
    handover = undefined
    await handOver($, due)
  }
}
