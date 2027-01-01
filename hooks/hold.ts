import type { EngineInterface, TurnCompleteInput, TurnStepChunk, TurnStepResult } from 'claude-code'

import type { Breach } from './brief'
import { type Finding, isSameText, isStillIn } from './detect'
import { isForRule, leaveOpen, newWork, type Work } from './inspect'
import { errorText, record } from './record'
import { CHECK_TOOL, HELD_TITLE, READING, WORKING } from './texts'

type Nudge = {
  readonly draft: string
  readonly findings: ReadonlyArray<Finding>
  /** The broken rules it names. */
  readonly breaches: ReadonlyArray<Breach>
  /** Whether another one came before it in the turn. */
  readonly isAgain: boolean
  /** What the agent did in the turn before it. */
  readonly actions: ReadonlyArray<string>
  /** The tool calls the agent made since. */
  toolCalls: number
  /** Whether the agent got it. */
  isDelivered: boolean
}

/** What the plugin knows about the main loop's current turn. */
export type Turn = {
  readonly id: string
  /** Chunks read from the model and not passed on. */
  held: ReadonlyArray<TurnStepChunk>
  /** What the held reply ended with; absent until it is whole. */
  result?: TurnStepResult | undefined
  /** Whether the agent called a tool in this turn. */
  hasTools: boolean
  /** The files it changed and the commands it ran, in order. */
  actions: ReadonlyArray<string>
  nudges: ReadonlyArray<Nudge>
  /** What the agent wrote between the last nudge and its tool calls. */
  asides: ReadonlyArray<string>
  isQuestionReturned: boolean
  /** Whether the agent goes on with its next step once the conversation is compacted. */
  isHandover: boolean
  readonly work: Work
}

export const newTurn = (id: string, work: Work = newWork([], 0)): Turn => ({
  id,
  held: [],
  hasTools: false,
  actions: [],
  nudges: [],
  asides: [],
  isQuestionReturned: false,
  isHandover: false,
  work,
})

/** The turn that takes the work of an ended one over, so that one check covers both. */
export const handedOver = ({ hasTools, actions, work }: Turn, id: string): Turn => ({ ...newTurn(id, work), hasTools, actions })

const MAX_ACTIONS = 12

const listed = (actions: ReadonlyArray<string>): ReadonlyArray<string> => {
  const all = [...new Set(actions)]
  const more = all.length - MAX_ACTIONS + 1
  return all.length <= MAX_ACTIONS ? all : [`${more} earlier ones`, ...all.slice(more)]
}

const textOf = (chunks: ReadonlyArray<TurnStepChunk>): string => chunks.flatMap(c => (c.kind === 'text' ? [c.text] : [])).join('')

/** Passes on what is held, each chunk once even when the reader stops midway. */
export function* release(turn: Turn): Generator<TurnStepChunk> {
  while (turn.held.length > 0) {
    const [first, ...rest] = turn.held
    turn.held = rest
    if (first !== undefined) yield first
  }
}

/** The held reply with its text replaced by a call of the closing check on that text. */
const asCheck = (turn: Turn, draft: string, stop: number): ReadonlyArray<TurnStepChunk> => {
  const index = 1 + Math.max(...turn.held.flatMap(c => (c.kind === 'text' || c.kind === 'thinking' ? [c.index] : [])))
  return [
    ...turn.held.slice(0, stop).filter(c => c.kind !== 'text'),
    { kind: 'tool', index, id: `toolu_${turn.id.replace(/\W/g, '')}`, name: CHECK_TOOL },
    { kind: 'input', index, json: JSON.stringify({ draft }) },
    ...turn.held.slice(stop).map(c => (c.kind === 'stop' ? { ...c, stopReason: 'tool_use' as const } : c)),
  ]
}

/**
 * Passes a reply on, but keeps its text back until it is known whether a tool
 * call follows. The first reply that ends the turn goes out as a call of the
 * closing check instead when the turn used a tool or the reply has flagged
 * sentences, and any that does while the agent has broken rules to repair.
 * After such a check, text beside a tool call is kept as an aside. A turn that
 * only hands over to the next one is not checked; that one is, for both.
 */
export async function* holding(
  $: EngineInterface,
  turn: Turn,
  reply: AsyncIterator<TurnStepChunk, TurnStepResult>,
  look: { readonly flaggedIn: (draft: string) => Promise<ReadonlyArray<Finding>>; readonly breachesIn: (draft: string) => Promise<ReadonlyArray<Breach>> },
): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  const isRechecked = turn.nudges.length > 0
  const earlier = turn.asides
  let aside = ''
  turn.held = []
  turn.result = undefined
  let hasTool = false
  let step = await reply.next()
  while (step.done !== true) {
    const chunk = step.value
    hasTool ||= chunk.kind === 'tool'
    if (hasTool && isRechecked) {
      aside += textOf([...turn.held, chunk])
      turn.asides = aside.trim() === '' ? earlier : [...earlier, aside]
      turn.held = [...turn.held, chunk].filter(c => c.kind !== 'text')
      yield* release(turn)
    } else if (!hasTool && (turn.held.length > 0 || chunk.kind === 'text')) turn.held = [...turn.held, chunk]
    else {
      yield* release(turn)
      yield chunk
    }
    step = await reply.next()
  }
  const result = step.value
  turn.result = result
  const draft = textOf(turn.held)
  const stop = turn.held.findIndex(c => c.kind === 'stop')
  const isClosing = !turn.isHandover && result.stopReason === 'end_turn' && stop >= 0 && draft.trim() !== ''
  const isFirst = isClosing && !isRechecked
  if (isFirst) $.ui.status(READING)
  const [breaches, flags] = await Promise.all([isClosing ? look.breachesIn(draft) : [], isFirst ? look.flaggedIn(draft) : []])
  const findings = flags.filter(({ quote }) => !isForRule(turn.work, quote))
  const isChecked = isClosing && (breaches.length > 0 || (!isRechecked && (turn.hasTools || findings.length > 0)))
  if (isFirst || isChecked) $.ui.status(isChecked ? WORKING : undefined)
  if (isChecked) {
    turn.nudges = [...turn.nudges, { draft, findings, breaches, isAgain: isRechecked, actions: listed(turn.actions), toolCalls: 0, isDelivered: false }]
    turn.asides = []
    turn.held = asCheck(turn, draft, stop)
  }
  yield* release(turn)
  return isChecked
    ? { ...result, answer: '', toolUses: [{ name: CHECK_TOOL, input: { draft } }], stopReason: 'tool_use' }
    : isRechecked && hasTool
      ? { ...result, answer: '' }
      : result
}

/** Shows a message the user would otherwise never see. The model does not read this row. */
async function showHeld($: EngineInterface, text: string): Promise<void> {
  const failure = await $.session
    .append({ message: { type: 'system', name: '4oban.held', content: [{ type: 'text', text }] } })
    .then(row => row.deny, errorText)
  if (failure !== undefined) {
    $.ui.log(`4oban: ${HELD_TITLE} ${text}`)
    await record($, { event: 'nudge', action: 'show-failed', reason: failure })
  }
}

const isAnswer = ({ reason, answer }: TurnCompleteInput): boolean => reason === 'answer' && answer.trim() !== ''

/** What the agent wrote in a turn that ended without a new message, and the user has not seen. */
export const unseenIn = ({ held, nudges, asides }: Turn, e: TurnCompleteInput): string =>
  isAnswer(e) ? '' : [nudges.at(-1)?.draft ?? '', ...asides, textOf(held)].filter(text => text.trim() !== '').join('\n\n')

/** Shows the held message when nothing took its place, and logs what came of a nudge the agent got. */
export async function endTurn($: EngineInterface, turn: Turn, e: TurnCompleteInput): Promise<void> {
  const isAnswered = isAnswer(e)
  const unseen = unseenIn(turn, e)
  await leaveOpen($, turn.work, !isAnswered)
  if (unseen !== '') await showHeld($, unseen)
  await turn.nudges
    .filter(nudge => nudge.isDelivered)
    .reduce(async (before, nudge) => {
      await before
      await record($, {
        event: 'nudge',
        action: e.reason === 'answer' ? 'answered' : e.reason,
        toolCalls: nudge.toolCalls,
        ...(isAnswered ? { isSameText: isSameText(e.answer, nudge.draft) } : {}),
        sentences: nudge.findings.map(f => ({ ...f, ...(isAnswered ? { isKept: isStillIn(e.answer, f.quote) } : {}) })),
      })
    }, Promise.resolve())
}
