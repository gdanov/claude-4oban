import { fitted, isDone } from './acts'
import { cleaned, flat, shortened } from './clean'
import type { Row } from './talk'

/** A rule the agent broke, as the check reports it. */
export type Breach = {
  /** The rule in the words of its file. */
  readonly rule: string
  readonly path: string
  /** What broke it: an item of the actions. */
  readonly did: string
  readonly why: string
  readonly repair: string
  /** Whether the repair is to ask the user something. */
  readonly isToAsk: boolean
}

/** A rule the agent has to follow. */
export type Followed = Pick<Breach, 'rule' | 'path'>

/** A rule that speaks against a change, and what it wants to happen first. */
export type Hurdle = Followed & {
  readonly why: string
  readonly first: string
  /** Whether that is to ask the user something. */
  readonly isToAsk: boolean
}

/** Why the agent thinks a finding is wrong. */
export type Dispute = { readonly rule: string; readonly reason: string }

/** Something the agent did: a call of a tool, or the moment the check spoke to it. */
export type Act = { line: string }

export type Note = { readonly path: string; readonly content: string }

/** What a check gets to see of a turn besides the rules. */
export type Scene = {
  readonly rows: ReadonlyArray<Row>
  /** The first row of the turn, and whether it is the message that started it. */
  readonly from: number
  readonly isStarted: boolean
  readonly notes: ReadonlyArray<Note>
  /** The files that were loaded or read before. */
  readonly known: ReadonlyArray<string>
  readonly acts: ReadonlyArray<string>
}

/** A turn that is about to end. */
export type Evidence = Scene & {
  readonly draft: string
  /** What an earlier check of this turn found, and what the agent says against it. */
  readonly earlier: ReadonlyArray<Breach>
  readonly disputes: ReadonlyArray<Dispute>
}

/** A call that is about to change something. */
export type Ahead = Scene & { readonly call: string }

/** The line in the list of actions where the agent got the findings. */
export const CHECKED_HERE = '(A check of the turn stood here and named the breaches in <earlier_check>.)'

const MAX_SAID = 12_000
const SHORT_REPLY = 60

const saidOf = ({ rows, from, isStarted }: Scene): string => {
  const said = rows.flatMap((row, i): ReadonlyArray<string> => {
    const isStarter = i === from && isStarted
    const when = i < from ? '' : isStarter ? '[this message started the turn] ' : '[during the turn] '
    const answered = row.by === 'user' && (isStarter || row.text.length < SHORT_REPLY) ? rows.slice(0, i).findLast(other => other.by === 'agent') : undefined
    const context = answered === undefined ? '' : ` (replying to the agent's message that ended: "${flat(answered.text).slice(-260)}")`
    return row.by === 'agent'
      ? []
      : row.by === 'dialog'
        ? [`${when}[answer to the agent's question] ${shortened(cleaned(`${row.question} -> ${row.text}`), 1200)}`]
        : [`${when}${shortened(cleaned(row.text), 1800)}${context}`]
  })
  const { lines } = said.reduceRight<{ readonly room: number; readonly lines: ReadonlyArray<string> }>(
    ({ room, lines }, line) => (room < line.length ? { room: 0, lines } : { room: room - line.length, lines: [line, ...lines] }),
    { room: MAX_SAID, lines: [] },
  )
  return [...(lines.length < said.length ? [`(${said.length - lines.length} older messages left out)`] : []), ...lines.map(line => `- ${line}`)].join('\n')
}

const MAX_NOTE = 3_000
const MAX_KNOWN = 80

const block = (tag: string, lines: ReadonlyArray<string>): ReadonlyArray<string> => [`<${tag}>`, ...lines, `</${tag}>`, '']

const NOTES = 'Notes the agent keeps about the user from earlier sessions. A permission of the user in them counts like one they typed.'

const earlierOf = ({ earlier, disputes }: Evidence): ReadonlyArray<string> => [
  '<earlier_check>',
  `A check of this turn found these breaches before, and the agent was asked to repair them. What it did since then stands in <actions> below the item "${CHECKED_HERE}".`,
  ...earlier.map(({ rule, did, repair }, i) => `${i + 1}. rule: "${rule}"\n   action: ${did}\n   repair asked for: ${repair}`),
  ...disputes.map(({ rule, reason }) => `The agent objects to the finding about "${rule}": ${reason}`),
  '</earlier_check>',
  'An earlier breach is settled when the later actions show that its repair was done or, where the repair is to ask the user, when the closing message or a dialog since then asks them. Leave out a settled one, although its first action still stands in <actions>. Report one that is not settled again. An objection is a claim of the agent: it settles a breach only when the words of the rule, <user_said> or other data here bear it out.',
  '',
]

/** What both checks read: all but the actions, and what is special to one of them. */
const contextOf = (scene: Scene): ReadonlyArray<string> => [
  ...block('user_said', [saidOf(scene)]),
  ...(scene.notes.length === 0 ? [] : block('memory_notes', [NOTES, ...scene.notes.map(({ path, content }) => `<note path="${path}">\n${shortened(cleaned(content), MAX_NOTE)}\n</note>`)])),
  ...(scene.known.length === 0 ? [] : block('read_before', [...new Set(scene.known)].slice(0, MAX_KNOWN))),
]

const numbered = (lines: ReadonlyArray<string>): ReadonlyArray<string> => lines.map((line, i) => `${i + 1}. ${line}`)

/** The moment before a change as the check reads it. */
export const aheadOf = (ahead: Ahead): string =>
  [
    ...contextOf(ahead),
    ...block('actions', ahead.acts.length === 0 ? ['(nothing yet)'] : numbered(fitted(ahead.acts))),
    ...block('next_change', [ahead.call]),
  ]
    .join('\n')
    .trimEnd()

/** The turn as the check reads it, and the items a finding may quote: refused and failed calls break no rule. */
export const briefOf = (evidence: Evidence): { readonly text: string; readonly items: ReadonlyArray<string> } => {
  const { acts, draft, earlier } = evidence
  const actions = [...fitted(acts), `Closing message to the user: ${shortened(cleaned(draft), 3500)}`]
  const text = [
    ...contextOf(evidence),
    ...block('actions', numbered(actions)),
    ...(earlier.length === 0 ? [] : earlierOf(evidence)),
  ].join('\n')
  return { text: text.trimEnd(), items: actions.filter(isDone) }
}
