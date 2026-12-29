import type { EngineInterface } from 'claude-code'

import { type Answered, asked, UNREADABLE } from './ask'
import { type Demand, demandsIn, keyOf, listing } from './demands'
import { off } from './off'
import { errorText, isAbort, record } from './record'

type Text = { readonly path: string; readonly body: string }

const MAX_WORKERS = 3
const MAX_KEPT = 300

let lists: ReadonlyMap<string, ReadonlyArray<Demand>> = new Map()
let begun: ReadonlyArray<string> = []
let waiting: ReadonlyArray<Text> = []
let workers = 0

/** The demands of an instruction file; undefined while its list is not made. */
export const listOf = (body: string): ReadonlyArray<Demand> | undefined => lists.get(keyOf(body))

/** Asks the small model for a list, a second time when its first answer cannot be read. */
async function made($: EngineInterface, { path, body }: Text): Promise<Answered<ReadonlyArray<Demand>>> {
  const first = await asked($, listing(path, body))
  return first.failure === UNREADABLE ? asked($, listing(path, body)) : first
}

/** Not `$.store`: its folder can be mounted read-only where `~/.claude` itself is not. */
async function folderOf($: EngineInterface): Promise<string> {
  return `${await $.env.get('HOME')}/.claude/4oban/lists`
}

/** The list an earlier session kept; undefined when there is none, or none that can be read. */
async function kept($: EngineInterface, { path, body }: Text): Promise<ReadonlyArray<Demand> | undefined> {
  try {
    const file = `${await folderOf($)}/${keyOf(body)}`
    return (await $.fs.exists(file)) ? demandsIn(JSON.parse(await $.fs.read(file)), body) : undefined
  } catch (err) {
    await record($, { event: 'rule', action: 'read-failed', reason: `${errorText(err)}, for ${path}` })
    return undefined
  }
}

async function keep($: EngineInterface, { path, body }: Text, list: ReadonlyArray<Demand>): Promise<void> {
  try {
    const folder = await folderOf($)
    await $.fs.write(`${folder}/${keyOf(body)}`, JSON.stringify(list))
    const files = (await $.fs.list(folder)).filter(({ name }) => name.endsWith('.json')).toSorted((a, b) => b.mtimeMs - a.mtimeMs)
    await Promise.all(files.slice(MAX_KEPT).map(({ name }) => $.fs.remove(`${folder}/${name}`)))
  } catch (err) {
    await off($, 'saving', { event: 'rule', action: 'save-failed', reason: `${errorText(err)}, for ${path}` })
  }
}

async function make($: EngineInterface, text: Text): Promise<void> {
  const key = keyOf(text.body)
  try {
    const stored = await kept($, text)
    const started = Date.now()
    const { answer, failure } = stored === undefined ? await made($, text) : { answer: stored, failure: undefined }
    if (answer !== undefined) lists = new Map([...lists, [key, answer]])
    if (isAbort(failure)) begun = begun.filter(other => other !== key)
    if (failure !== undefined) await off($, 'lists', { event: 'rule', action: 'list-failed', reason: `${failure}, for ${text.path}` })
    if (stored === undefined && answer !== undefined) {
      await record($, { event: 'rule', action: 'listed', file: text.path, demands: answer.length, ms: Date.now() - started })
      await keep($, text, answer)
    }
  } catch (err) {
    await off($, 'lists', { event: 'rule', action: 'list-failed', reason: `${errorText(err)}, for ${text.path}` })
  }
}

async function work($: EngineInterface): Promise<void> {
  const [next, ...rest] = waiting
  waiting = rest
  if (next === undefined) workers -= 1
  else {
    await make($, next)
    await work($)
  }
}

/** Makes the lists that are missing, a few at a time; settles when no text waits for this call's workers. Never rejects. */
export async function makeLists($: EngineInterface, texts: ReadonlyArray<Text>): Promise<void> {
  const fresh = texts.filter(({ body }, i) => body !== '' && !begun.includes(keyOf(body)) && texts.findIndex(other => other.body === body) === i)
  begun = [...begun, ...fresh.map(({ body }) => keyOf(body))]
  waiting = [...waiting, ...fresh]
  const more = Math.min(MAX_WORKERS - workers, waiting.length)
  workers += more
  await Promise.all(Array.from({ length: more }, () => work($)))
}
