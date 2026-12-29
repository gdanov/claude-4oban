import type { Breach, Followed, Hurdle } from './brief'
import type { Finding, Kind } from './detect'
import type { Mood, Order } from './hear'

export const CHECK_TOOL = 'mcp__4oban__closing_check'

/** What the agent reads beside a prompt in that mood. */
export const MOOD_CONTEXT: Readonly<Record<Exclude<Mood, 'calm'>, string>> = {
  annoyed:
    'The user sounds annoyed. Start with the fix or the fact. Do the thing now: no apology, no repeating the complaint, no plan recital, no defence, and no question unless the step is one the user reserves for themselves. Check with your tools before you claim anything.',
  confused:
    'The user did not understand. Explain the words they quoted or asked about in at most four plain sentences and say what it means for them. Define each name at first use. Introduce no new label, code or abbreviation. No headings or tables. If the prompt also asks for work, do that too.',
}

const NO_PERMISSION = 'This permits nothing: what the user or their rules keep for the user still needs their go.'

const listing = (title: string, lines: ReadonlyArray<string>): ReadonlyArray<string> => (lines.length === 0 ? [] : [`${title}\n${lines.join('\n')}`])

const MAX_QUOTE = 300

const clipped = (s: string): string => (s.length <= MAX_QUOTE ? s : `${s.slice(0, MAX_QUOTE)}…`)

const ORDERED = 'Do their words order it? If they only ask something or want an analysis, answer and change nothing.'
const PLANNED = 'Have they seen your plan, or is nothing left for them to choose? If neither, show a short plan first, with the choices you made for them, and stop.'
const RULED = 'What do their rules want to happen first? Do that first. If it is to ask them, ask and wait.'

/** What the agent reads beside a message of the user; all the questions when nobody knows what it wants. */
export const startText = (order: Order | undefined): string =>
  [
    ...(order === 'answer' ? ['This message reads like a question or a request for analysis.'] : []),
    'Before your first change after this message, ask yourself:',
    ...[...(order === 'go' ? [] : [ORDERED, PLANNED]), RULED].map((ask, i) => `${i + 1}. ${ask}`),
    `Do not mention this to the user. ${NO_PERMISSION}`,
  ].join('\n')

const hurdleLine = ({ rule, path, why, first }: Hurdle): string => `- "${clipped(rule)}" (${path})${why === '' ? '' : `: ${why}`}\n  What had to come first: ${first}`

/** What the agent reads beside the result of its first change when rules speak against it. */
export const hurdlesText = (hurdles: ReadonlyArray<Hurdle>): string =>
  [
    "These of the user's rules speak against this change:",
    ...hurdles.map(hurdleLine),
    'Put that right now, before you change anything else, in the way the rule says and without losing work.',
    ...(hurdles.some(({ isToAsk }) => isToAsk) ? ['If it is to ask the user, ask them now, in your message or in a dialog, and wait for their answer. Do not recommend the option their rule speaks against.'] : []),
    `Do not mention this check to the user. ${NO_PERMISSION}`,
  ].join('\n')

/** What the agent reads beside the result of a whole test suite, a build of everything or a load test. */
export const HEAVY = 'That was a heavy command, and others may share the CPU of this machine. Be careful with the next one: run only what your change touches, with few workers, one at a time.'

/** What a subagent reads below its task. */
export const agentText = (rules: ReadonlyArray<Followed>): string => ["The user's rules that apply to this work:", ...rules.map(({ rule, path }) => `- "${rule}" (${path})`)].join('\n')

const text = (description: string) => ({ type: 'string', description })

const CHECK_DESCRIPTION =
  "The user's 4oban plugin calls this by itself on a closing message before it is shown. It answers with what needs another look. Call it yourself only when it named a broken rule and is wrong: then give `disputes`, and no draft. That does not settle a finding whose repair is to ask the user: ask them."

export const CHECK_SPEC = {
  description: CHECK_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      draft: text('Filled in by the plugin.'),
      disputes: {
        type: 'array',
        description: 'The findings that are wrong.',
        items: { type: 'object', properties: { rule: text('The rule as the finding quotes it.'), reason: text('The fact that shows it is wrong, and where to see it.') }, required: ['rule', 'reason'] },
      },
    },
  },
}

/** The tool's result; the nudge itself goes beside it as context. */
export const NOT_SHOWN = 'The user has not seen this message yet.'
export const NOTHING_FOUND = 'Nothing needs another look.'
export const NOTED = 'Noted: the check weighs it against the turn once your message is complete. Say nothing about it to the user.'
export const ONLY_ASKING = 'A finding whose repair is to ask the user is not settled by an objection. Ask them in your message or in a dialog.'

const HABITS: Readonly<Record<Kind, string>> = {
  guess: 'Guessed: check it now and state the result, or say why no check is possible.',
  handback: 'Left to them: do it yourself now, unless it needs their hands, eyes, login or hardware; then say which.',
  passive: 'Open or offered: finish it now if they asked for it or decided it, and report the result. Otherwise keep an offer that is useful to them.',
}

const quoted = (s: string): string => `- "${clipped(s)}"`

export type Look = {
  readonly found: ReadonlyArray<Finding>
  /** What the agent did in the turn, a line each. */
  readonly actions: ReadonlyArray<string>
  /** The rules a check found broken. */
  readonly breaches: ReadonlyArray<Breach>
  /** Whether the agent has read the other questions in this turn. */
  readonly isAgain: boolean
}

const brokenIntro = (breaches: ReadonlyArray<Breach>): string => {
  const wantAsking = breaches.filter(({ isToAsk }) => isToAsk).length
  return [
    "A check of this turn found these of the user's rules broken. Repair each one now, in the way the rule says and without losing work.",
    ...(wantAsking === 0 ? [] : ['If the repair is to ask the user, only asking settles it: in your message or in a dialog.']),
    ...(wantAsking === breaches.length ? [] : [`If ${wantAsking === 0 ? 'a' : 'another'} finding is wrong, call ${CHECK_TOOL} with \`disputes\` and tell the check why, not the user.`]),
  ].join(' ')
}

const breachLine = ({ rule, path, did, why, repair }: Breach): string => `- "${clipped(rule)}" (${path})\n  What broke it: ${did}${why === '' ? '' : `. ${why}`}\n  Repair: ${repair}`

/** The questions a closing message raises, in the order the agent reads them. */
const asks = ({ found, breaches, isAgain }: Look): ReadonlyArray<string> => [
  ...(isAgain ? [] : ['Did you do what they asked, all of it and nothing else? If they wanted only an answer, or have not approved your plan, build nothing.']),
  ...listing(brokenIntro(breaches), breaches.map(breachLine)),
  ...(found.length === 0
    ? []
    : [
        [
          'Keep these sentences only where justified.',
          ...Object.entries(HABITS).flatMap(([kind, ask]) => listing(ask, found.filter(f => f.kinds.some(k => k === kind)).map(f => quoted(f.quote)))),
        ].join('\n'),
      ]),
]

/** What the agent reads about its held closing message. */
export const nudgeText = (look: Look): string =>
  [
    'The user has not seen this message yet. Check it first:',
    ...asks(look).map((ask, i) => `${i + 1}. ${ask}`),
    `${NO_PERMISSION} Never go around a refused permission.`,
    'Then write the complete message again, the same text if all is in order. The user knows nothing of this check: do not mention, answer or explain it in the message.',
    ...listing('What you did in this turn:', look.isAgain ? [] : look.actions.map(action => `- ${action}`)),
  ].join('\n')

export const QUESTION_RETURNED = `The user has not seen this question yet. What the conversation, their rules or the code settle, decide yourself. What stays a matter of their taste goes into the plan as your choice, named, so they can object. If only they can know it, or a rule of theirs wants it asked, ask again and they will see it. ${NO_PERMISSION}`

export const HEARING = 'reading your message'
export const READING = 'checking the closing message'
export const WORKING = 'the agent is rechecking its answer'
export const CHECKING = 'checking the turn against your rules'
export const LOOKING_AHEAD = 'checking the change against your rules'

/** What the user reads above a message when a broken rule was not repaired. */
export const brokenLine = ({ rule, path, did }: Breach): string => `4oban: a rule was broken and not repaired: "${clipped(rule)}" (${path}). What broke it: ${did}`

export const HELD_TITLE = 'Stopped before this message was shown:'

/** The parts of the plugin that can fail, and what the user reads on screen when one does. */
export const OFF = {
  check: 'closing messages go out unchecked',
  start: 'your messages reach the agent without the questions that go with them',
  mood: 'the agent is not told how your message sounds and what it asks for',
  habits: 'guesses, work left to you and open offers may go unnoticed in closing messages',
  rules: 'broken rules may go unnoticed',
  lists: 'an instruction file is checked sentence by sentence, without a list of its demands',
  saving: 'the lists of the demands in your instruction files cannot be saved and are made anew in every session',
}
export type Part = keyof typeof OFF
