import type { EngineInterface } from 'claude-code'

import { asked, type Question } from './ask'
import { cleaned, flat, shortened } from './clean'
import { off } from './off'
import { FLAG_PROMPT } from './prompts'
import type { Row } from './talk'

/** The habits a closing message is searched for. */
export const KINDS = ['guess', 'handback', 'passive'] as const
export type Kind = (typeof KINDS)[number]

export type Finding = {
  /** The sentence as it stands in the message, on one line; its start when it is long. */
  readonly quote: string
  /** Every habit it shows, in the order of `KINDS`. */
  readonly kinds: ReadonlyArray<Kind>
}

const squash = (s: string): string => s.replace(/[*`_]+/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** Whether two messages say the same, whatever their markup, spacing and case. */
export const isSameText = (a: string, b: string): boolean => squash(a) === squash(b)

/** Whether a message still says a sentence, whatever its markup, spacing and case. What looked like a key was cut out of the sentence. */
export const isStillIn = (message: string, quote: string): boolean => squash(cleaned(message)).includes(squash(quote))

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null

const MIN_QUOTE = 4
const MAX_FINDINGS = 6

const findingIn = (v: Readonly<Record<string, unknown>>): Finding => {
  const { quote, kinds } = v
  return { quote: typeof quote === 'string' ? flat(quote).replace(/…$/, '') : '', kinds: KINDS.filter(kind => Array.isArray(kinds) && kinds.includes(kind)) }
}

const findingsIn = (reply: unknown, message: string): ReadonlyArray<Finding> | undefined => {
  const sentences: unknown = isRecord(reply) ? reply['sentences'] : undefined
  return Array.isArray(sentences)
    ? sentences
        .filter(isRecord)
        .map(findingIn)
        .filter(({ quote, kinds }) => quote.length >= MIN_QUOTE && kinds.length > 0 && isStillIn(message, quote))
        .slice(0, MAX_FINDINGS)
    : undefined
}

const MAX_ORDER = 1_500
const MAX_MESSAGE = 8_000

const RUNNING = '<still_running>\nAn agent or a background task is at work.\n</still_running>\n\n'

/** Asks for the sentences of a closing message that may annoy the user; `order` is what the user said last. */
export const flagging = (message: string, order: string, isWorking: boolean): Question<ReadonlyArray<Finding>> => ({
  model: 'claude-haiku-5-5',
  effort: 'low',
  maxTokens: 2_000,
  timeoutMs: 10_000,
  system: FLAG_PROMPT,
  prompt: `<user_message>\n${shortened(cleaned(order), MAX_ORDER)}\n</user_message>\n\n${isWorking ? RUNNING : ''}<closing_message>\n${shortened(cleaned(message), MAX_MESSAGE)}\n</closing_message>`,
  read: reply => findingsIn(reply, message),
})

/** The sentences of a closing message that may annoy the user; none when the model gives no answer. */
export async function flaggedIn($: EngineInterface, message: string, rows: ReadonlyArray<Row>, isWorking: boolean): Promise<ReadonlyArray<Finding>> {
  const { answer, failure } = await asked($, flagging(message, rows.findLast(row => row.by === 'user')?.text ?? '', isWorking))
  if (failure !== undefined) await off($, 'habits', { event: 'nudge', action: 'flag-failed', reason: failure })
  return answer ?? []
}
