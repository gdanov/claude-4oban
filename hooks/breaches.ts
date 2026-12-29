import type { Question } from './ask'
import { type Ahead, aheadOf, type Breach, briefOf, type Evidence, type Followed, type Hurdle } from './brief'
import { flat } from './clean'
import type { Checklist, Placed } from './demands'
import { BEFORE_PROMPT, CHECK_PROMPT } from './prompts'

/** What a check found, and how many findings named a rule or an action that does not exist. */
export type Checked = { readonly breaches: ReadonlyArray<Breach>; readonly dropped: number }

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null
const text = (v: unknown): string => (typeof v === 'string' ? v : '')

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()
const bare = (s: string): string =>
  norm(s)
    .replace(/^([-*#>]+|\d+\.)\s+/, '')
    .replace(/^["'`]+|["'`]+$/g, '')

const MIN_ACTION = 4
const MIN_RULE = 12

const isItem = (action: string, items: ReadonlyArray<string>): boolean => bare(action).length >= MIN_ACTION && items.some(item => norm(item).includes(bare(action)))

/** The demand a finding names by its number, or by its words. */
const demandAt = (named: unknown, demands: ReadonlyArray<Placed>): Placed | undefined => {
  const words = bare(text(named))
  return demands[Number(named) - 1] ?? (words.length < MIN_RULE ? undefined : demands.find(d => norm(d.quote).includes(words)))
}

const MAX_ACTION = 260

const checkedIn = (reply: unknown, demands: ReadonlyArray<Placed>, items: ReadonlyArray<string>): Checked | undefined => {
  const findings: unknown = isRecord(reply) ? reply['findings'] : undefined
  const breaches = (Array.isArray(findings) ? findings : []).filter(isRecord).flatMap((f): ReadonlyArray<Breach> => {
    const demand = demandAt(f['demand'], demands)
    const did = text(f['action'])
    return demand === undefined || !isItem(did, items)
      ? []
      : [{ rule: demand.quote, path: demand.path, did: flat(did).slice(0, MAX_ACTION), why: flat(text(f['why'])), repair: flat(text(f['repair'])) }]
  })
  return Array.isArray(findings) ? { breaches, dropped: findings.length - breaches.length } : undefined
}

const about = <T>(effort: Question<T>['effort'], task: string, { shared, local }: Checklist, text: string, last: string, read: Question<T>['read']): Question<T> => ({
  model: 'claude-sonnet-5-6',
  effort,
  thinking: true,
  maxTokens: 16_000,
  timeoutMs: 20_000,
  system: `${task}\n\n<demands>\n${shared}\n</demands>`,
  prompt: `${local === '' ? '' : `<more_demands>\n${local}\n</more_demands>\n\n`}${text}\n\n${last} Return only the JSON.`,
  read,
})

/** Asks which of the demands the agent broke in the turn. */
export const checking = (list: Checklist, evidence: Evidence): Question<Checked> => {
  const { text: brief, items } = briefOf(evidence)
  return about('low', CHECK_PROMPT, list, brief, `Check this turn against all ${list.demands.length} demands now.`, reply => checkedIn(reply, list.demands, items))
}

/** What stands in the way of a change, the other rules that apply to it, and how many findings named a rule that does not exist. */
export type Foreseen = { readonly hurdles: ReadonlyArray<Hurdle>; readonly apply: ReadonlyArray<Followed>; readonly dropped: number }

const MAX_APPLY = 8

const foreseenIn = (reply: unknown, demands: ReadonlyArray<Placed>): Foreseen | undefined => {
  const findings: unknown = isRecord(reply) ? reply['findings'] : undefined
  const numbers: unknown = isRecord(reply) ? reply['apply'] : undefined
  const hurdles = (Array.isArray(findings) ? findings : []).filter(isRecord).flatMap((f): ReadonlyArray<Hurdle> => {
    const demand = demandAt(f['demand'], demands)
    return demand === undefined ? [] : [{ rule: demand.quote, path: demand.path, why: flat(text(f['why'])), first: flat(text(f['first'])) }]
  })
  const apply = (Array.isArray(numbers) ? numbers : []).flatMap((n: unknown) => demandAt(n, demands) ?? []).map(({ quote, path }) => ({ rule: quote, path }))
  return Array.isArray(findings) ? { hurdles, apply: apply.slice(0, MAX_APPLY), dropped: findings.length - hurdles.length } : undefined
}

/** Asks which of the demands stand in the way of a change. */
export const foreseeing = (list: Checklist, ahead: Ahead): Question<Foreseen> =>
  about('medium', BEFORE_PROMPT, list, aheadOf(ahead), `Hold all ${list.demands.length} demands against this change now.`, reply => foreseenIn(reply, list.demands))

/** Whether two findings are about the same breach: checks may name it under another rule. */
export const isSameBreach = (a: Breach, b: Breach): boolean => (a.rule === b.rule && a.path === b.path) || norm(a.did) === norm(b.did)

const NOT_ASKING = /\b(do not|don't|never|without) ask(ing)?\b|\b(user|them)\b[^.;,]{0,20}\bto ask\b/gi
const ASKING = [
  /\bask(ing)?\b/i,
  /\b(user|them|their)\b[^.;]*\b(confirms?|approves?|(has|have) (confirmed|approved)|(is|are|be|been) asked)\b/i,
  /\b(user|them|their)\b[^.;]*\b(confirmation|approval|permission|go-ahead)\b/i,
  /\b(confirmation|approval|permission|go-ahead)\b[^.;]*\b(user|them)\b/i,
  /\b(user's|their) (go|ok|okay|word|answer)\b/i,
  /\bwait(ing)? for (the |an )?(user|them|answer)\b/i,
]

/** Whether the step a finding names is to ask the user something. */
export const isToAsk = (step: string): boolean => ASKING.some(words => words.test(step.replace(NOT_ASKING, '')))

const COMMON = ['about', 'after', 'again', 'agent', 'also', 'before', 'could', 'first', 'from', 'have', 'into', 'like', 'only', 'should', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'user', 'want', 'what', 'when', 'where', 'whether', 'which', 'will', 'with', 'without', 'would', 'your']

const subjectsOf = (s: string): ReadonlySet<string> => new Set((s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(word => !COMMON.includes(word)))

const questionsIn = (message: string): ReadonlyArray<string> => message.match(/[^.!?\n]+\?/g) ?? []

const isAbout = (question: string, subjects: ReadonlySet<string>, shared: number): boolean =>
  [...subjectsOf(question)].filter(word => subjects.has(word)).length >= Math.min(shared, subjects.size)

const MIN_SHARED = 2

/** Whether the repair of a breach is to ask the user, and the message asks them about what the rule names. */
export const isAsked = ({ rule, repair }: Pick<Breach, 'rule' | 'repair'>, message: string): boolean =>
  isToAsk(repair) && questionsIn(message).some(question => isAbout(question, subjectsOf(rule), MIN_SHARED))

/** Whether the message or a dialog asks about anything the finding names. Enough only for a finding the check has dropped. */
export const isRaised = ({ rule, repair }: Pick<Breach, 'rule' | 'repair'>, message: string, dialogs: ReadonlyArray<string>): boolean =>
  [...questionsIn(message), ...dialogs].some(question => isAbout(question, subjectsOf(`${rule} ${repair}`), 1))
