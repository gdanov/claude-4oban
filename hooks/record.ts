import type { EngineInterface, TurnCompleteInput } from 'claude-code'

import { redacted } from './clean'
import type { Finding } from './detect'
import type { Mood } from './mood'
import type { Gap, Proof } from './proof'

const TIMEOUT_MS = 5_000

type Ending = TurnCompleteInput['reason']

/** One line of the session's log file. */
export type Entry =
  | { readonly event: 'prompt'; readonly action: 'logged' | 'context-added'; readonly mood: Mood }
  | { readonly event: 'bash'; readonly action: 'denied'; readonly reason: string }
  | { readonly event: 'bash'; readonly action: 'probe-failed'; readonly reason: string }
  | { readonly event: 'question'; readonly action: 'returned' | 'asked'; readonly sentences: ReadonlyArray<{ readonly quote: string }> }
  /** `judge-failed`: a claim was accepted because the small model gave no usable answer. */
  | { readonly event: 'start'; readonly action: 'probe-failed' | 'read-failed' | 'register-failed' | 'judge-failed' | 'gate-failed'; readonly reason: string }
  /** A reply ended after its first refused change, or a command that changed files. */
  | { readonly event: 'start'; readonly action: 'cut' | 'script'; readonly tool: string }
  | {
      readonly event: 'start'
      readonly action: 'proven' | 'not-accepted'
      /** `lost`: not found, and the conversation no longer holds every message. */
      readonly order: Proof['order']
      readonly plan: Proof['plan']
      /** Why no plan is needed, in the agent's words. */
      readonly reason?: string
      readonly gaps: ReadonlyArray<Gap['kind']>
      /** How many rules stood in the way. */
      readonly stopped: number
      /** What the small model said about the order and the plan, and how long it took; absent when it was not asked. */
      readonly judged?: { readonly order: string; readonly plan: string; readonly ms: number }
    }
  | {
      readonly event: 'start'
      readonly action: 'denied'
      readonly tool: string
      /** Whether the user's message read like a question. */
      readonly isAsking: boolean
      /** How the turn ended. */
      readonly ended: Ending
      /** What the agent did later in the turn: calls refused after it, and changing calls that ran. */
      readonly followed: { readonly again: number; readonly changes: number }
    }
  | { readonly event: 'rule'; readonly action: 'list-failed' | 'read-failed' | 'save-failed' | 'check-failed' | 'probe-failed'; readonly reason: string }
  | { readonly event: 'rule'; readonly action: 'listed'; readonly file: string; readonly demands: number; readonly ms: number }
  | {
      readonly event: 'rule'
      /** A change was held against the rules before it was made. */
      readonly action: 'foreseen'
      readonly ms: number
      readonly demands: number
      readonly withoutList: number
      readonly found: number
      readonly dropped: number
    }
  | {
      readonly event: 'rule'
      /** A rule stood in the way of a change. */
      readonly action: 'stopped'
      readonly rule: string
      readonly file: string
      readonly change: string
      readonly why: string
      /** What the agent was told to do first. */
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
  | { readonly event: 'nudge'; readonly action: 'hold-failed' | 'register-failed' | 'show-failed' | 'probe-failed' | 'check-refused'; readonly reason: string }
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

/**
 * Appends what is not written yet to this session's own file. `$.fs` has no
 * append, and a rewrite would race parallel hooks. After Esc the engine lets no
 * call through until the turn is over, so those lines wait for the next time.
 */
export async function flush($: EngineInterface): Promise<void> {
  const lines = unwritten
  unwritten = []
  try {
    const home = await $.env.get('HOME')
    const sessionId = await $.session.id()
    const cwd = await $.session.cwd()
    const stdin = lines.map(({ time, entry }) => `${JSON.stringify({ time, cwd, ...entry }, withoutSecrets)}\n`).join('')
    const argv = ['sh', '-c', 'mkdir -p "$1" && cat >> "$1/$2"', 'sh', `${home}/.claude/4oban`, `${sessionId}.jsonl`]
    const done = lines.length === 0 ? undefined : await $.process.run(argv, { stdin, timeoutMs: TIMEOUT_MS })
    if (done !== undefined && done.exitCode !== 0) failed($, `exit ${done.exitCode}: ${done.stderr}`)
  } catch (err) {
    const cause = errorText(err)
    if (isAbort(cause)) unwritten = [...lines, ...unwritten]
    else failed($, cause)
  }
}

export async function record($: EngineInterface, entry: Entry): Promise<void> {
  unwritten = [...unwritten, { time: new Date().toISOString(), entry }]
  await flush($)
}
