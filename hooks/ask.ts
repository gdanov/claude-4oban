import type { EngineInterface, ModelCompleteRequest, ModelCompleteResult } from 'claude-code'

import { ABORTED, errorText } from './record'

/** A question to a model that sees nothing but these texts, and how its answer is read. */
export type Question<T> = Required<Pick<ModelCompleteRequest, 'model' | 'effort' | 'maxTokens' | 'timeoutMs'>> &
  Pick<ModelCompleteRequest, 'schema' | 'thinking'> & {
    /** Has to describe the shape of the answer: a provider may drop the schema. */
    readonly system: string
    readonly prompt: string
    /** The answer in a parsed reply; undefined when it has another shape. */
    readonly read: (reply: unknown) => T | undefined
  }

export type Answered<T> = { readonly answer: T; readonly failure?: undefined } | { readonly answer?: undefined; readonly failure: string }

export const UNREADABLE = 'its answer could not be read'

/** The JSON object in a reply, whatever stands around it; undefined when there is none. */
export const objectIn = (text: string): unknown => {
  try {
    return JSON.parse(text.slice(Math.max(text.indexOf('{'), 0), text.lastIndexOf('}') + 1))
  } catch {
    // The caller reports an unreadable reply as a failure.
    return undefined
  }
}

/** The engine gives the same reason when the time ran out and when the user pressed Esc. */
const failureOf = (reply: Extract<ModelCompleteResult, { isAnswered: false }>, timeoutMs: number, ms: number): string =>
  reply.reason === 'api-error'
    ? `${reply.error}${reply.status === undefined ? '' : ` (${reply.status})`}`
    : reply.reason === 'aborted'
      ? ms < timeoutMs
        ? ABORTED
        : `no answer in ${timeoutMs / 1000} seconds`
      : reply.reason

/** Asks once; what went wrong when there is no usable answer in time, `ABORTED` when the user stopped the turn. */
export async function asked<T>($: EngineInterface, { read, ...request }: Question<T>): Promise<Answered<T>> {
  try {
    const started = await $.clock.now()
    const reply = await $.model.complete(request)
    const answer = reply.isAnswered ? read(objectIn(reply.text)) : undefined
    return answer !== undefined ? { answer } : { failure: reply.isAnswered ? UNREADABLE : failureOf(reply, request.timeoutMs, (await $.clock.now()) - started) }
  } catch (err) {
    return { failure: errorText(err) }
  }
}
