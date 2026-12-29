import type { EngineInterface, TurnCompleteInput } from 'claude-code'

import { redacted } from './clean'
import type { Finding } from './detect'
import type { Mood, Order } from './hear'

type Ending = TurnCompleteInput['reason']

/** One line of the session's log file. */
export type Entry =
  | {
      readonly event: 'prompt'
      readonly action: 'logged'
      /** Absent when the model gave no answer, and for a slash command. */
      readonly mood?: Mood
      readonly asks?: Order
      readonly ms?: number
    }
  | { readonly event: 'prompt'; readonly action: 'nudge-failed' | 'read-failed' | 'hear-failed'; readonly reason: string }
  | { readonly event: 'bash'; readonly action: 'reminded' }
  | { readonly event: 'question'; readonly action: 'returned' | 'asked'; readonly sentences: ReadonlyArray<{ readonly quote: string }> }
  | { readonly event: 'rule'; readonly action: 'list-failed' | 'read-failed' | 'save-failed' | 'check-failed' | 'probe-failed'; readonly reason: string }
  | { readonly event: 'rule'; readonly action: 'listed'; readonly file: string; readonly demands: number; readonly ms: number }
  | {
      readonly event: 'rule'
      /** The first change after a message was held against the rules. */
      readonly action: 'foreseen'
      readonly ms: number
      readonly demands: number
      readonly withoutList: number
      readonly found: number
      readonly dropped: number
    }
  | {
      readonly event: 'rule'
      /** A rule spoke against that change, and the agent was told. */
      readonly action: 'named'
      readonly rule: string
      readonly file: string
      readonly change: string
      readonly why: string
      /** What had to come first. */
      readonly first: string
    }
  | {
      readonly event: 'rule'
      /** A turn was held against the rules. */
      readonly action: 'checked'
      /** The number of this check in the turn. */
      readonly round: number
      readonly ms: number
      readonly demands: number
      /** The files whose sentences stood in for a list. */
      readonly withoutList: number
      readonly found: number
      /** Findings that named a rule or an action that does not exist. */
      readonly dropped: number
    }
  | {
      readonly event: 'rule'
      /**
       * What came of a finding: `sent` to the agent, and then `repaired`,
       * `disputed` with success, `shown` to the user because it still stood, or
       * `unchecked`; `asked` when the message already asks the user about it.
       */
      readonly action: 'sent' | 'repaired' | 'disputed' | 'shown' | 'asked' | 'unchecked'
      readonly rule: string
      readonly file: string
      /** What broke the rule. */
      readonly did: string
      readonly round: number
      /** What the agent said against it. */
      readonly reason?: string
    }
  | { readonly event: 'nudge'; readonly action: 'hold-failed' | 'register-failed' | 'show-failed' | 'probe-failed' | 'flag-failed' | 'check-refused'; readonly reason: string }
  | {
      readonly event: 'nudge'
      /** How the turn ended. */
      readonly action: 'answered' | Exclude<Ending, 'answer'>
      /** The tool calls the agent made after the nudge. */
      readonly toolCalls: number
      /** Whether the new message says the same as the held one; absent when there is none. */
      readonly isSameText?: boolean
      /** What was flagged; `isKept` says whether the new message still has the sentence. */
      readonly sentences: ReadonlyArray<Finding & { readonly isKept?: boolean }>
    }

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Why something came to nothing when the user stopped the turn. */
export const ABORTED = 'aborted'

/** Whether a failure is only that: the engine names what it cut, as in `$.fs.read aborted`. */
export const isAbort = (failure: string | undefined): boolean => /(?:^|\$\.\S+ )aborted\b/.test(failure ?? '')

let isFailureShown = false

function failed($: EngineInterface, cause: string): void {
  if (!isFailureShown) $.ui.log(`4oban: cannot write its log: ${cause}`)
  isFailureShown = true
}

type Line = { readonly time: string; readonly entry: Entry }

const withoutSecrets = (_key: string, value: unknown): unknown => (typeof value === 'string' ? redacted(value) : value)

let unwritten: ReadonlyArray<Line> = []

/** What the log file of this session has to hold, and whether the disk may lack some of it. */
let log = { file: '', text: '', isDue: false }

let writing: Promise<void> = Promise.resolve()

async function save($: EngineInterface): Promise<void> {
  try {
    const file = `${await $.env.get('HOME')}/.claude/4oban/${await $.session.id()}.jsonl`
    const cwd = await $.session.cwd()
    const known = log.file === file ? log : { file, text: (await $.fs.exists(file)) ? await $.fs.read(file) : '', isDue: false }
    const added = unwritten.map(({ time, entry }) => `${JSON.stringify({ time, cwd, ...entry }, withoutSecrets)}\n`)
    unwritten = []
    log = { file, text: known.text + added.join(''), isDue: known.isDue || added.length > 0 }
    if (log.isDue) await $.fs.write(file, log.text)
    log = { ...log, isDue: false }
  } catch (err) {
    const cause = errorText(err)
    if (!isAbort(cause)) failed($, cause)
  }
}

/**
 * Writes what is not written yet to this session's own file. `$.fs` has no
 * append, so the file is written whole, one write after the other. After Esc
 * the engine lets no call through until the turn is over, so what is due then
 * waits for the next time.
 */
export async function flush($: EngineInterface): Promise<void> {
  writing = writing.then(() => save($))
  await writing
}

export async function record($: EngineInterface, entry: Entry): Promise<void> {
  unwritten = [...unwritten, { time: new Date().toISOString(), entry }]
  await flush($)
}
