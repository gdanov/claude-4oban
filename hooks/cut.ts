import type { TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'

/** A call as the model wrote it; `json` is its input. */
export type WrittenCall = { readonly name: string; readonly json: string }

/** The input of a written call; empty when it does not parse. */
export const inputOf = (json: string): unknown => {
  try {
    return JSON.parse(json)
  } catch {
    // An input that was cut off is an expected answer: the engine refuses such a call itself.
    return {}
  }
}

const isNewBlock = ({ kind }: TurnStepChunk): boolean => kind === 'tool' || kind === 'text' || kind === 'thinking'

const withChunk = (calls: ReadonlyArray<WrittenCall>, chunk: TurnStepChunk): ReadonlyArray<WrittenCall> => {
  const last = calls.at(-1)
  return chunk.kind === 'tool'
    ? [...calls, { name: chunk.name, json: '' }]
    : chunk.kind === 'input' && last !== undefined
      ? [...calls.slice(0, -1), { ...last, json: last.json + chunk.json }]
      : calls
}

/**
 * Passes a reply on, and ends it when the model goes on after a call that will
 * be refused: `isLast` is asked once for each call, with the calls so far.
 */
export async function* cutting(
  { turnId, index }: Pick<TurnStepInput, 'turnId' | 'index'>,
  reply: AsyncGenerator<TurnStepChunk, TurnStepResult>,
  isLast: (calls: ReadonlyArray<WrittenCall>) => Promise<boolean>,
): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  let calls: ReadonlyArray<WrittenCall> = []
  let judged = 0
  let answer = ''
  /** The engine's marks after a call: they may open a block that is never passed on. */
  let marks: ReadonlyArray<TurnStepChunk> = []
  let end: TurnStepResult | undefined
  while (end === undefined) {
    const step = await reply.next()
    const isJudged = step.done !== true && isNewBlock(step.value) && calls.length > judged
    if (isJudged) judged = calls.length
    if (step.done === true) {
      yield* marks
      end = step.value
    } else if (isJudged && (await isLast(calls))) {
      end = { turnId, index, answer, toolUses: calls.map(({ name, json }) => ({ name, input: inputOf(json) })), stopReason: 'tool_use', usage: null }
      await reply.return(end)
      yield { kind: 'stop', stopReason: 'tool_use', usage: null }
    } else if (step.value.kind === 'engine' && calls.length > 0) {
      marks = [...marks, step.value]
    } else {
      yield* marks
      marks = []
      yield step.value
      calls = withChunk(calls, step.value)
      answer += step.value.kind === 'text' ? step.value.text : ''
    }
  }
  return end
}
