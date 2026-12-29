import { isToAsk } from './breaches'
import type { Breach, Followed, Hurdle } from './brief'
import type { Finding, Kind } from './detect'
import type { Mood } from './mood'
import type { Gap, Needs } from './proof'
import { CHECK_TOOL, GATE_TOOL } from './start'

/** What the agent reads beside a prompt in that mood. */
export const MOOD_CONTEXT: Readonly<Record<Exclude<Mood, 'calm'>, string>> = {
  angry:
    'The user is angry. Start with the fix or the fact. Do the thing now: no apology, no repeating the complaint, no plan recital, no defence, and no question unless the step is one the user reserves for themselves. Check with your tools before you claim anything.',
  confused:
    'The user did not understand. Explain the words they quoted or asked about in at most four plain sentences and say what it means for them. Define each name at first use. Introduce no new label, code or abbreviation. No headings or tables. If the prompt also asks for work, do that too.',
}

const NO_PERMISSION = 'This permits nothing: what the user or their rules keep for the user still needs their go.'

const listing = (title: string, lines: ReadonlyArray<string>): ReadonlyArray<string> => (lines.length === 0 ? [] : [`${title}\n${lines.join('\n')}`])

const MAX_QUOTE = 300

const clipped = (s: string): string => (s.length <= MAX_QUOTE ? s : `${s.slice(0, MAX_QUOTE)}…`)

const LEAD = {
  refused: `Nothing has run. Call ${GATE_TOOL} first. Only that opens the way: not the same call again, and not another tool.`,
  script: `This command changed files before you called ${GATE_TOOL}. Undo nothing because of that, and call it before you go on.`,
}

const ASKED_FOR_ORDER = [
  "- order: the user's exact words that order this change. None? Change nothing and answer them.",
  '- plan: their exact words that approve a plan you showed them, or "small: " and why nothing is left for them to choose. Neither? Show a short plan with the choices you made for them, and stop.',
]

const ASKED_FOR_CHANGE = '- change: what you will change and where, in one line. It is held against their rules.'

export type Start = {
  readonly how: keyof typeof LEAD
  readonly needs: Needs
  /** Whether the user's message reads like a question. */
  readonly isAsking: boolean
}

/** What the agent reads about its first change after a message of the user. */
export const startText = ({ how, needs, isAsking }: Start): string =>
  [
    LEAD[how],
    ...(needs.order && isAsking ? ['Their last message reads like a question or a request for analysis.'] : []),
    ...(needs.order ? ASKED_FOR_ORDER : []),
    ...(needs.change ? [ASKED_FOR_CHANGE] : []),
    'Do not mention this check to the user.',
    NO_PERMISSION,
  ].join('\n')

export const STILL_CLOSED = `Nothing has run. ${GATE_TOOL} has accepted no answer yet. What it asks for is above.`
export const SCRIPT_AGAIN = `This command changed files too. Undo nothing because of that, and call ${GATE_TOOL} before you go on.`

export const ACCEPTED = `Accepted. Make the change. ${NO_PERMISSION}`
export const NOT_FOR_AGENTS = 'Nothing is asked of a subagent here. Go on with your task.'

const GAPS: Readonly<Record<Gap['kind'], string>> = {
  'no-order': 'order: empty',
  'unknown-order': 'order: not in any message the user typed',
  'no-plan': 'plan: empty',
  'unknown-plan': 'plan: not in any message the user typed, and it does not start with "small: "',
  'early-plan': 'plan: typed before you had written anything to them, so it approves no plan',
  'refused-order': 'order: not accepted',
  'refused-plan': 'plan: not accepted',
  'no-change': 'change: empty',
}

const gapLines = (gaps: ReadonlyArray<Gap>): ReadonlyArray<string> =>
  gaps.map(({ kind, quote, why }) => `- ${GAPS[kind]}${quote.trim() === '' ? '' : `: "${clipped(quote)}"`}${why === undefined ? '' : `. ${why}`}`)

const hurdleLine = ({ rule, path, why, first }: Hurdle): string => `- their rule "${clipped(rule)}" (${path}) stands in the way${why === '' ? '' : `: ${why}`}\n  First: ${first}`

const NOT_FOUND = 'Copy the exact words and call this again with every field. If there are no such words, make no change: answer the user, or show a short plan with the choices you made for them, and stop.'
const NOT_TRUE = 'Another wording of the same claim opens nothing. Make no change now: answer the user, or show them a short plan with the choices you made for them, and stop. Only if other words of theirs do say it, quote those.'
const IN_THE_WAY = `Make no change yet. Do what stands after "First", then call this again. Is it to ask the user, ask them now, in your message or in a dialog, and wait. Only what they say after that opens the way: an earlier question does not count, nor does a reply that leaves the question out. When you ask, do not recommend the option their rule speaks against. ${NO_PERMISSION}`

/** What the agent reads when its answer is not accepted. */
export const gapsText = (gaps: ReadonlyArray<Gap>, hurdles: ReadonlyArray<Hurdle>): string =>
  [
    'Not accepted:',
    ...gapLines(gaps),
    ...hurdles.map(hurdleLine),
    ...(gaps.length === 0 ? [] : [gaps.some(({ why }) => why !== undefined) ? NOT_TRUE : NOT_FOUND]),
    ...(hurdles.length === 0 ? [] : [IN_THE_WAY]),
  ].join('\n')

/** What a subagent reads below its task. */
export const agentText = (rules: ReadonlyArray<Followed>): string => ["The user's rules that apply to this work:", ...rules.map(({ rule, path }) => `- "${rule}" (${path})`)].join('\n')

const text = (description: string) => ({ type: 'string', description })

export const GATE_SPEC = {
  description:
    'Call this before your first change in a session, and again before the first one after each message of the user. A change is a file you write or edit, or work you hand to an agent. Until it accepts, such a call is refused and what you wrote in it is lost. Your quotes are compared with what the user typed. A model that reads the conversation decides whether they order this change and whether the user has seen a plan or needs none. Another holds the change against the rule files of the user and the state of the repo, and names what a rule wants to happen first. After a mere go-ahead only `change` is needed. A subagent does not need it. Do not mention it to the user.',
  inputSchema: {
    type: 'object',
    properties: {
      order: text("The user's exact words in this session that order this change."),
      plan: text('Their exact words that approve a plan you showed them, or "small: " and one line why nothing is left for them to choose.'),
      change: text('What you will change and where, in one line.'),
    },
  },
}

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
  const wantAsking = breaches.filter(({ repair }) => isToAsk(repair)).length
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

export const QUESTION_RETURNED = `The user has not seen this question yet. What the conversation, their rules or the code settle, decide yourself. What stays a matter of their taste goes into the plan as your choice, named, so they can object. If only they can know it, ask again and they will see it. ${NO_PERMISSION}`

export const WORKING = 'the agent is rechecking its answer'
export const CHECKING = 'checking the turn against your rules'
export const LOOKING_AHEAD = 'checking the change against your rules'

/** What the user reads above a message when a broken rule was not repaired. */
export const brokenLine = ({ rule, path, did }: Breach): string => `4oban: a rule was broken and not repaired: "${clipped(rule)}" (${path}). What broke it: ${did}`

export const HELD_TITLE = 'Stopped before this message was shown:'

/** The parts of the plugin that can fail, and what the user reads on screen when one does. */
export const OFF = {
  check: 'closing messages go out unchecked',
  gate: 'changes go through without the questions',
  judge: 'an order and a plan were accepted without a second opinion',
  rules: 'broken rules may go unnoticed',
  lists: 'an instruction file is checked sentence by sentence, without a list of its demands',
  saving: 'the lists of the demands in your instruction files cannot be saved and are made anew in every session',
  scripts: 'files changed by scripts are not noticed',
  load: 'heavy commands run without a look at the load of this machine',
}
export type Part = keyof typeof OFF
