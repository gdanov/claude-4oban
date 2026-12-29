import type { Question } from './ask'
import { redacted, shortened } from './clean'
import { LIST_PROMPT } from './prompts'

/** Something an instruction file demands, in its own words. */
export type Demand = {
  readonly quote: string
  /** What the agent does when it applies; empty when nobody has worked that out yet. */
  readonly step: string
  /** The exceptions the file states. */
  readonly except: string
}

/** The text of an instruction file as the engine gives it to the model, without comments and frontmatter, and without anything that looks like a secret. */
export const bodyOf = (content: string): string =>
  redacted(
    content
      .replace(/^---\n[\s\S]*?\n---\n/, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim(),
  )

const hashOf = (text: string): string => {
  const [a, b] = [...text].reduce<readonly [number, number]>(
    ([x, y], c) => {
      const n = c.codePointAt(0) ?? 0
      return [Math.imul(x ^ n, 2654435761), Math.imul(y ^ n, 1597334677)]
    },
    [0xdeadbeef, 0x41c6ce57],
  )
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${text.length.toString(36)}`
}

const LIST = hashOf(LIST_PROMPT)

/** The name of the file a text's list is kept in; another text, or another prompt for the lists, has another one. */
export const keyOf = (body: string): string => `${LIST}-${hashOf(body)}.json`

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()
const bare = (s: string): string => norm(s).replace(/^([-*#>]+|\d+\.)\s+/, '')

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null
const text = (v: unknown): string => (typeof v === 'string' ? v : '')

const MIN_QUOTE = 12

/** The demands in a stored or a new list whose words stand in the text; undefined when it is no list. */
export const demandsIn = (list: unknown, body: string): ReadonlyArray<Demand> | undefined =>
  Array.isArray(list)
    ? list
        .filter(isRecord)
        .map(d => ({ quote: text(d['quote']), step: text(d['step']), except: text(d['except']) }))
        .filter(d => bare(d.quote).length >= MIN_QUOTE && norm(body).includes(bare(d.quote)))
    : undefined

/** Asks for the demands of one instruction file. */
export const listing = (path: string, body: string): Question<ReadonlyArray<Demand>> => ({
  model: 'claude-haiku-5-5',
  effort: 'medium',
  thinking: true,
  maxTokens: 32_000,
  timeoutMs: 180_000,
  system: LIST_PROMPT,
  prompt: `<file path="${path}">\n${body}\n</file>`,
  read: reply => (isRecord(reply) ? demandsIn(reply['demands'], body) : undefined),
})

/** The sentences of a text, list items and paragraphs kept apart. */
const sentencesOf = (body: string): ReadonlyArray<string> =>
  body
    .split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.|#+)\s)/)
    .flatMap(p => p.replace(/\s+/g, ' ').split(/(?<=[.!?:])\s+(?=[A-Z*`"~])/))
    .map(s => s.replace(/^\s*[-*]\s+/, '').trim())
    .filter(s => s !== '')

const MAX_SENTENCE = 420

/** Part of a sentence loses its meaning, so a quote becomes the whole sentence unless that is very long. */
const widened = (demand: Demand, sentences: ReadonlyArray<string>): Demand => {
  const quote = bare(demand.quote)
  const whole = sentences.find(s => s.length <= MAX_SENTENCE && bare(s).includes(quote))
  return whole === undefined ? demand : { ...demand, quote: whole }
}

/** One instruction file as the check gets it. */
export type RuleText = {
  /** As the user would write it. */
  readonly path: string
  readonly body: string
  /** Whether it holds in every project of the user. */
  readonly isShared: boolean
  /** Absent until the file's list is made: then every sentence counts as a demand. */
  readonly list?: ReadonlyArray<Demand> | undefined
}

/** A demand and where it stands. */
export type Placed = Demand & {
  readonly path: string
  /** The bullet or paragraph it is a part of; empty when it is the whole of it. */
  readonly around: string
}

/** The paragraphs of a text, and its list items with what stands below them. */
const paragraphsOf = (body: string): ReadonlyArray<string> => body.split(/\n\s*\n|\n(?=(?:[-*]|\d+\.|#+)\s)/).map(p => p.replace(/\s+/g, ' ').trim())

const bullet = /^(?:[-*]|\d+\.)\s+/
const MAX_AROUND = 900

const aroundOf = (quote: string, paragraphs: ReadonlyArray<string>): string => {
  const whole = paragraphs.find(p => norm(p).includes(bare(quote)))?.replace(bullet, '') ?? ''
  return bare(whole) === bare(quote) ? '' : shortened(whole, MAX_AROUND)
}

const placedIn = ({ path, body, list }: RuleText): ReadonlyArray<Placed> => {
  const sentences = sentencesOf(body)
  const paragraphs = paragraphsOf(body)
  // Without a list every sentence is there, so what a demand is about stands beside it.
  const demands =
    list?.map(d => widened(d, sentences)).map(d => ({ ...d, around: aroundOf(d.quote, paragraphs) })) ?? sentences.map(quote => ({ quote, step: '', except: '', around: '' }))
  const once = new Map(demands.toReversed().map(d => [bare(d.quote), d] as const))
  return [...once.values()].toReversed().map(d => ({ ...d, path }))
}

/** The demands of all files, numbered through. */
export type Checklist = {
  readonly demands: ReadonlyArray<Placed>
  /** The text of those that hold in every project. */
  readonly shared: string
  readonly local: string
}

const lineOf = ({ quote, step, except }: Demand, n: number): string => {
  const terms = [...(step === '' ? [] : [`when: ${step}`]), ...(except === '' ? [] : [`except: ${except}`])]
  return `${n}. "${quote.replace(/\s+/g, ' ').replace(/^[-*]\s+/, '')}"${terms.length === 0 ? '' : ` (${terms.join('; ')})`}`
}

/** A demand below what it is a part of, which stands there once for all its demands. */
const linesOf = (d: Placed, n: number, before: Placed | undefined): ReadonlyArray<string> => [
  ...(d.around === '' || (d.around === before?.around && d.path === before.path) ? [] : [`In "${d.around}":`]),
  `${d.around === '' ? '' : '  '}${lineOf(d, n)}`,
]

const blockOf = (demands: ReadonlyArray<Placed>, from: number): string =>
  [...new Set(demands.map(d => d.path))]
    .map(path => `<file path="${path}">\n${demands.flatMap((d, i) => (d.path === path ? linesOf(d, from + i, demands[i - 1]) : [])).join('\n')}\n</file>`)
    .join('\n')

/** Numbers the demands of the files through; a second copy of a file is left out. */
export const checklistOf = (files: ReadonlyArray<RuleText>): Checklist => {
  const once = files.filter((file, i) => files.findIndex(other => other.body === file.body) === i)
  const shared = once.filter(file => file.isShared).flatMap(placedIn)
  const local = once.filter(file => !file.isShared).flatMap(placedIn)
  return { demands: [...shared, ...local], shared: blockOf(shared, 1), local: blockOf(local, shared.length + 1) }
}
