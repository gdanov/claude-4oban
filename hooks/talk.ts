import type { EngineInterface, SessionMessage } from 'claude-code'

import { filesNamed } from './acts'
import type { Said } from './proof'
import { errorText, record } from './record'

/** What stood in the conversation: a message, or a question dialog and what the user picked in it. */
export type Row =
  | { readonly by: 'user' | 'agent'; readonly text: string }
  | { readonly by: 'dialog'; readonly question: string; readonly options: ReadonlyArray<string>; readonly text: string }

/** The conversation as the user saw it, oldest first. */
export type Talk = {
  readonly rows: ReadonlyArray<Row>
  /** Whether the agent, or this list, may lack what stood before. */
  readonly isCut: boolean
}

/** What the user typed or picked, and whether the agent had written to them before. */
export const saidIn = (rows: ReadonlyArray<Row>): ReadonlyArray<Said> => {
  const first = rows.findIndex(row => row.by !== 'user')
  return rows.flatMap((row, i) => (row.by === 'agent' ? [] : [{ text: row.text, isReply: first >= 0 && i >= first }]))
}

const rowOf = (message: SessionMessage): ReadonlyArray<Row> =>
  message.text.trim() === '' || (message.role === 'user' && (message.toolResults ?? []).length > 0)
    ? []
    : [{ by: message.role === 'user' ? 'user' : 'agent', text: message.text }]

/** What the conversation holds before the plugin has heard any of it, and the files the agent read in it. */
export async function talkIn($: EngineInterface): Promise<{ readonly talk: Talk; readonly reads: ReadonlyArray<string> }> {
  try {
    const messages = await $.session.messages()
    const rows = messages.flatMap(rowOf)
    // The rows start at the last compaction, and nothing on them tells whether there was one.
    return { talk: { rows, isCut: rows.length > 0 }, reads: messages.flatMap(m => m.toolUses).flatMap(({ tool, input }) => filesNamed(tool, input)) }
  } catch (err) {
    await record($, { event: 'start', action: 'read-failed', reason: errorText(err) })
    return { talk: { rows: [], isCut: true }, reads: [] }
  }
}

type Asked = ReadonlyArray<{ readonly question: string; readonly options: ReadonlyArray<{ readonly label: string; readonly description: string }> }>

/** What the user answered in a question dialog; nothing when it closed by itself. */
export const answersIn = (questions: Asked, result: unknown): ReadonlyArray<Row> => {
  const isRecord = typeof result === 'object' && result !== null
  const answers = isRecord && 'answers' in result && typeof result.answers === 'object' && result.answers !== null ? Object.entries(result.answers) : []
  const response = isRecord && 'response' in result && typeof result.response === 'string' ? [result.response] : []
  const isUnattended = isRecord && 'afkTimeoutMs' in result && result.afkTimeoutMs !== undefined
  const optionsOf = (question: string) => questions.find(q => q.question === question)?.options.map(({ label, description }) => `${label}: ${description}`) ?? []
  return isUnattended
    ? []
    : [
        ...answers.flatMap(([question, text]: readonly [string, unknown]): ReadonlyArray<Row> =>
          typeof text === 'string' ? [{ by: 'dialog', question, options: optionsOf(question), text }] : [],
        ),
        ...response.map((text): Row => ({ by: 'user', text })),
      ]
}

/** The plan the user approved in plan mode, as something the agent showed them. */
export const planIn = (result: unknown): ReadonlyArray<Row> =>
  typeof result === 'object' && result !== null && 'plan' in result && typeof result.plan === 'string' ? [{ by: 'agent', text: result.plan }] : []

/** What the user typed when they refused a call; undefined when they typed nothing or somebody else refused it. */
export const saidInRefusal = (deny: string | undefined): string | undefined => /\bthe user said:\s*(\S[\s\S]*)$/i.exec(deny ?? '')?.[1]?.trim()
