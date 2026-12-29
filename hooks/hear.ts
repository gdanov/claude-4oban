import type { EngineInterface } from 'claude-code'

import { asked, type Question } from './ask'
import { cleaned, shortened } from './clean'
import { off } from './off'
import { HEAR_PROMPT } from './prompts'
import type { Row } from './talk'
import { HEARING } from './texts'

const MOODS = ['annoyed', 'confused', 'calm'] as const
export type Mood = (typeof MOODS)[number]

/** What a message wants: that the agent goes on, an answer, or that something is made or changed. */
const ORDERS = ['go', 'answer', 'work'] as const
export type Order = (typeof ORDERS)[number]

/** What a message of the user tells beside its words. */
export type Heard = { readonly mood: Mood; readonly asks: Order }

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null

const heardIn = (reply: unknown): Heard | undefined => {
  const said = isRecord(reply) ? reply : {}
  const mood = MOODS.find(name => name === said['mood'])
  const asks = ORDERS.find(name => name === said['asks'])
  return mood === undefined || asks === undefined ? undefined : { mood, asks }
}

const MAX_MESSAGE = 3_000
const MAX_BEFORE = 600

const oneOf = (names: ReadonlyArray<string>) => ({ type: 'string', enum: names })

/** Asks how a message sounds and what it wants; `before` is what the agent said last. */
export const hearing = (message: string, before: string): Question<Heard> => ({
  model: 'claude-haiku-5-5',
  effort: 'low',
  maxTokens: 1_000,
  timeoutMs: 6_000,
  system: HEAR_PROMPT,
  prompt: `<agent_said>\n…${cleaned(before).slice(-MAX_BEFORE)}\n</agent_said>\n\n<user_message>\n${shortened(cleaned(message), MAX_MESSAGE)}\n</user_message>`,
  schema: { type: 'object', properties: { mood: oneOf(MOODS), asks: oneOf(ORDERS) }, required: ['mood', 'asks'], additionalProperties: false },
  read: heardIn,
})

/** What the last message of the user tells; undefined when the model gives no answer. */
export async function hear($: EngineInterface, message: string, rows: ReadonlyArray<Row>): Promise<Heard | undefined> {
  $.ui.status(HEARING)
  const { answer, failure } = await asked($, hearing(message, rows.findLast(row => row.by === 'agent')?.text ?? ''))
  $.ui.status(undefined)
  if (failure !== undefined) await off($, 'mood', { event: 'prompt', action: 'hear-failed', reason: failure })
  return answer
}
