import type { EngineInterface } from 'claude-code'

import { folderOf, isDone, shortPath } from './acts'
import { asked } from './ask'
import { type Checked, checking, isAsked, isRaised, isSameBreach, isToAsk } from './breaches'
import { type Act, type Breach, CHECKED_HERE, type Dispute, type Hurdle, type Note, type Scene } from './brief'
import { bodyOf, type Checklist, checklistOf, type RuleText } from './demands'
import { type Folder, folderLines, stateAt } from './folders'
import { listOf } from './lists'
import { off } from './off'
import { errorText, isAbort, record } from './record'
import type { Row } from './talk'
import { brokenLine, CHECKING } from './texts'

/** An instruction file, and what it is: rules for every project, rules for this one, or notes about the user. */
export type LoadedFile = { readonly path: string; readonly content: string; readonly kind: 'shared' | 'project' | 'note' }

/** What stood in the way of a change at the last look, and how much the user had said and the agent had done until then. */
type Standing = { readonly hurdles: ReadonlyArray<Hurdle>; readonly heardAt: number; readonly doneAt: number }

export const NOTHING_STANDS: Standing = { hurdles: [], heardAt: 0, doneAt: 0 }

/** What the agent did in a turn, as the check of the rules needs it. */
export type Work = {
  /** The first row of the conversation that belongs to the turn, and whether it is the message that started it. */
  readonly from: number
  readonly isStarted: boolean
  acts: ReadonlyArray<Act>
  /** Whether anything changed since the last check, by a subagent too. */
  isChanged: boolean
  /** The files the agent read. */
  reads: ReadonlyArray<string>
  folders: ReadonlyArray<Folder>
  /** The folders whose checkout has been looked up. */
  visited: ReadonlyArray<string>
  /** Settles when the state of the folder the turn began in is known. */
  opening: Promise<void>
  /** The checks that gave an answer. */
  rounds: number
  /** Whether findings went to the agent. */
  isSentBack: boolean
  /** The findings that went to it and were not checked again. */
  pending: ReadonlyArray<Breach>
  /** The findings its message already asked the user about. */
  asked: ReadonlyArray<Breach>
  disputes: ReadonlyArray<Dispute>
  /** What dialogs asked the user since the first check, a text each. */
  raised: ReadonlyArray<string>
  /** The last changing call that was refused until the questions are answered; empty when the agent changed something since. */
  next: string
  standing: Standing
}

/** How often the user typed or picked something. */
export const heardIn = (rows: ReadonlyArray<Row>): number => rows.filter(({ by }) => by !== 'agent').length

/** How many calls of the turn have run. */
export const doneIn = ({ acts }: Pick<Work, 'acts'>): number => acts.filter(({ line }) => isDone(line)).length

/** Unlike any count, so that what stands is looked at again. */
const UNLIKE = -1

/**
 * The work of a turn that begins now; `heardBefore` is where the conversation
 * stood when the last one ended. What stands in the way of a change is taken
 * over from `last` unless the user began the turn.
 */
export const newWork = (rows: ReadonlyArray<Row>, heardBefore: number, last?: Pick<Work, 'acts' | 'standing'>): Work => {
  const starter = rows.findIndex((row, i) => i >= heardBefore && row.by === 'user')
  const isTakenOver = last !== undefined && starter < 0
  return {
    from: starter < 0 ? rows.length : starter,
    isStarted: starter >= 0,
    acts: [],
    isChanged: false,
    reads: [],
    folders: [],
    visited: [],
    opening: Promise.resolve(),
    rounds: 0,
    isSentBack: false,
    pending: [],
    asked: [],
    disputes: [],
    raised: [],
    next: '',
    standing: isTakenOver ? { ...last.standing, doneAt: last.standing.doneAt === doneIn(last) ? 0 : UNLIKE } : NOTHING_STANDS,
  }
}

/** Keeps the state of the checkout a folder is in, unless it is known; an empty folder is none. Never rejects. */
export async function visit($: EngineInterface, work: Work, folder: string, isFromStart: boolean): Promise<void> {
  const isKnown = folder === '' || work.visited.includes(folder)
  work.visited = isKnown ? work.visited : [...work.visited, folder]
  const state = isKnown ? undefined : await stateAt($, folder, work.folders.map(({ root }) => root))
  if (state !== undefined && !work.folders.some(({ root }) => root === state.root)) {
    work.folders = [...work.folders, { root: state.root, isLinked: state.isLinked, before: state.status, isFromStart }]
  }
}

/** The session's folder and the user's home; empty when the engine does not say. Never rejects. */
export async function whereabouts($: EngineInterface): Promise<{ readonly cwd: string; readonly home: string }> {
  try {
    return { cwd: await $.session.cwd(), home: (await $.env.get('HOME')) ?? '' }
  } catch (err) {
    await off($, 'rules', { event: 'rule', action: 'probe-failed', reason: errorText(err) })
    return { cwd: '', home: '' }
  }
}

/** Keeps the state the turn begins with. Never rejects. */
export async function open($: EngineInterface, work: Work): Promise<void> {
  await visit($, work, (await whereabouts($)).cwd, true)
}

/** What the plugin knows beside the turn itself. */
export type View = {
  readonly files: ReadonlyArray<LoadedFile>
  /** Notes about the user the agent read in the session. */
  readonly notes: ReadonlyArray<Note>
  readonly rows: ReadonlyArray<Row>
  /** The files read before the turn. */
  readonly reads: ReadonlyArray<string>
}

/** The rule files as texts the check and the lists are made from. */
export const rulesIn = (files: ReadonlyArray<LoadedFile>, home: string): ReadonlyArray<RuleText> =>
  files
    .filter(({ kind }) => kind !== 'note')
    .map(({ path, content, kind }) => ({ path: shortPath(path, '', home), body: bodyOf(content), isShared: kind === 'shared' }))
    .map(text => ({ ...text, list: listOf(text.body) }))

const sameWords = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map(s => s.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim())
  return x !== undefined && y !== undefined && x !== '' && y !== '' && (x.includes(y) || y.includes(x))
}

/** The objections that can settle something: none does against a finding whose repair is to ask the user. */
export const weighed = ({ pending }: Pick<Work, 'pending'>, disputes: ReadonlyArray<Dispute>): ReadonlyArray<Dispute> =>
  disputes.filter(dispute => {
    const meant = pending.filter(({ rule }) => sameWords(rule, dispute.rule))
    return (meant.length === 0 ? pending : meant).some(({ repair }) => !isToAsk(repair))
  })

type Outcome = 'sent' | 'repaired' | 'disputed' | 'shown' | 'asked' | 'unchecked'

async function log($: EngineInterface, work: Work, round: number, action: Outcome, breaches: ReadonlyArray<Breach>): Promise<void> {
  await breaches.reduce(async (before, { rule, path, did }) => {
    await before
    const reason = work.disputes.find(d => sameWords(d.rule, rule))?.reason
    await record($, { event: 'rule', action, rule, file: path, did, round, ...(reason === undefined ? {} : { reason }) })
  }, Promise.resolve())
}

/** Logs what the agent got and nobody checked again, and shows it when the user would hear of it in no other way. */
export async function leaveOpen($: EngineInterface, work: Work, isUnseen: boolean): Promise<void> {
  if (isUnseen) work.pending.forEach(breach => $.ui.log(brokenLine(breach)))
  await log($, work, work.rounds, 'unchecked', work.pending)
  work.pending = []
}

/**
 * Sorts what a check found: what goes to the agent is returned, what stands
 * after its repair is shown to the user. A finding that wants the user asked
 * stands until they are asked, even when the check no longer names it.
 */
async function settle($: EngineInterface, work: Work, { breaches }: Checked, draft: string): Promise<ReadonlyArray<Breach>> {
  const round = work.rounds
  const isLast = work.isSentBack
  const isUnasked = (breach: Breach) => isToAsk(breach.repair) && !isRaised(breach, draft, work.raised)
  const isDisputed = ({ rule, repair }: Breach) => !isToAsk(repair) && work.disputes.some(d => sameWords(d.rule, rule))
  const gone = work.pending.filter(old => !breaches.some(found => isSameBreach(found, old)))
  const settled = gone.filter(breach => !isUnasked(breach))
  const standing = [...breaches.filter(breach => !isAsked(breach, draft)), ...gone.filter(isUnasked)]
  work.asked = breaches.filter(breach => isAsked(breach, draft))
  await log($, work, round, 'repaired', settled.filter(breach => !isDisputed(breach)))
  await log($, work, round, 'disputed', settled.filter(isDisputed))
  await log($, work, round, 'asked', work.asked)
  await log($, work, round, isLast ? 'shown' : 'sent', standing)
  if (isLast) standing.forEach(breach => $.ui.log(brokenLine(breach)))
  work.pending = isLast ? [] : standing
  work.isSentBack ||= standing.length > 0
  return work.pending
}

/** How many files have no list yet, so that their sentences stand in for it. */
export const withoutList = (files: ReadonlyArray<LoadedFile>): number => files.filter(({ content, kind }) => kind !== 'note' && listOf(bodyOf(content)) === undefined).length

/** What a check reads about the turn, when it is over or at a moment in it. */
export async function sceneOf($: EngineInterface, work: Work, { files, notes, rows, reads }: View, home: string, isOver: boolean): Promise<Scene> {
  await work.opening
  const states = await Promise.all(
    work.folders.map(async folder => folderLines(folder, (await stateAt($, folder.root, []))?.status ?? 'unknown', home, isOver)),
  )
  const short = (path: string): string => shortPath(path, '', home)
  return {
    rows,
    from: work.from,
    isStarted: work.isStarted,
    notes: [...files.filter(({ kind }) => kind === 'note'), ...notes].map(({ path, content }) => ({ path: short(path), content })),
    known: [...files.map(({ path }) => path), ...reads, ...(isOver ? [] : work.reads)].map(short),
    acts: work.acts.map(({ line }) => line),
    state: states.flat(),
  }
}

async function check($: EngineInterface, work: Work, draft: string, view: View, list: Checklist, home: string): Promise<ReadonlyArray<Breach>> {
  work.isChanged = false
  $.ui.status(CHECKING)
  const scene = await sceneOf($, work, view, home, true)
  const started = Date.now()
  const { answer, failure } = await asked($, checking(list, { ...scene, draft, earlier: work.pending, disputes: weighed(work, work.disputes) }))
  $.ui.status(undefined)
  if (answer === undefined) {
    await off($, 'rules', { event: 'rule', action: 'check-failed', reason: failure })
    // After Esc the end of the turn shows what is still open.
    if (!isAbort(failure)) await leaveOpen($, work, false)
    return []
  }
  work.rounds += 1
  await record($, {
    event: 'rule',
    action: 'checked',
    round: work.rounds,
    ms: Date.now() - started,
    demands: list.demands.length,
    withoutList: withoutList(view.files),
    found: answer.breaches.length,
    dropped: answer.dropped,
  })
  return settle($, work, answer, draft)
}

/**
 * The rules the agent broke in the turn and has to repair before its closing
 * message goes out. Asks the model only when something changed since the last
 * check, findings are open, or the message lacks a question an earlier one had
 * for a rule. Findings go back to the agent once in a turn.
 */
export async function breachesIn($: EngineInterface, work: Work, draft: string, view: View): Promise<ReadonlyArray<Breach>> {
  work.pending = [...work.pending, ...work.asked.filter(breach => !isAsked(breach, draft))]
  work.asked = work.asked.filter(breach => isAsked(breach, draft))
  const isDue = work.isChanged || work.pending.length > 0
  const home = isDue ? (await whereabouts($)).home : ''
  const list = isDue ? checklistOf(rulesIn(view.files, home)) : undefined
  const found = list === undefined || list.demands.length === 0 ? [] : await check($, work, draft, view, list, home)
  if (found.length > 0) work.acts = [...work.acts, { line: CHECKED_HERE }]
  return found
}

/** Whether a sentence asks the user something because a rule wants it asked. */
export const isForRule = ({ asked: known, standing }: Work, sentence: string): boolean =>
  [...known, ...standing.hurdles.map(({ rule, first }) => ({ rule, repair: first }))].some(wanted => isAsked(wanted, sentence))

/** The folder whose state a call may change; empty for a call that changes no files of its own. */
export const placeOf = (e: { readonly tool: string; readonly file_path?: unknown; readonly notebook_path?: unknown }, cwd: string): string => {
  const file = e.tool === 'Edit' || e.tool === 'Write' ? e.file_path : e.tool === 'NotebookEdit' ? e.notebook_path : undefined
  return typeof file === 'string' ? folderOf(file) : e.tool === 'Bash' ? cwd : ''
}
