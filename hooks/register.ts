import type { EngineInterface, HookFailure, PromptOrigin, Register, ToolCallInput } from 'claude-code'

import { actLine, filesNamed, folderOf, isChanging, markOf } from './acts'
import { actionOf, type CallShape, type Change, changeOf, isReader, shapeOf } from './changes'
import { cutting, inputOf, type WrittenCall } from './cut'
import { isFree } from './free'
import { endTurn, holding, newTurn, release, unseenIn } from './hold'
import { isToAsk } from './breaches'
import { hurdlesOf } from './hurdles'
import { breachesIn, type LoadedFile, newWork, NOTHING_STANDS, open, placeOf, rulesIn, type View, visit, weighed, whereabouts } from './inspect'
import { type Refused, refusalsIn, verdictOn, withRefused } from './judge'
import { makeLists } from './lists'
import { isHeavy, LOAD_PROBE, overloadReason } from './load'
import { moodOf } from './mood'
import { off } from './off'
import { type Claim, claimIn, type Needs, prove } from './proof'
import { errorText, flush, isAbort, record } from './record'
import { repoState } from './repo'
import { isWorking, taskIn } from './running'
import { CHECK_TOOL, type Denial, denialOf, GATE_TOOL, gateAfter, logDenials, openGate } from './start'
import type { Dispute, Followed, Note } from './brief'
import { flat } from './clean'
import { answersIn, planIn, type Row, saidIn, saidInRefusal, type Talk, talkIn } from './talk'
import {
  ACCEPTED,
  agentText,
  CHECK_SPEC,
  GATE_SPEC,
  gapsText,
  HELD_TITLE,
  MOOD_CONTEXT,
  NOT_FOR_AGENTS,
  NOT_SHOWN,
  NOTED,
  NOTHING_FOUND,
  nudgeText,
  ONLY_ASKING,
  QUESTION_RETURNED,
  SCRIPT_AGAIN,
  startText,
  STILL_CLOSED,
} from './texts'
import { declared } from './tool'

const PROBE_TIMEOUT_MS = 5_000

let turn = newTurn('')
let gate = openGate()
let denials: ReadonlyArray<Denial> = []
let isCheckReady = false
let isGateReady = false
let isPlanMode = false
/** The instruction files the engine has put into the session's context. */
let ruleFiles: ReadonlyArray<LoadedFile> = []
/** The folders the engine keeps plans and memory in. */
let ownFolders: ReadonlyArray<string> = []
/** The conversation `talk` belongs to. */
let conversation = ''
let talk: Talk = { rows: [], isCut: false }
/** How many rows it had when the last turn ended. */
let heardBefore = 0
/** The files the agent read in the turns before this one. */
let reads: ReadonlyArray<string> = []
/** The notes about the user it read. */
let notes: ReadonlyArray<Note> = []
/** The claims that were judged untrue since the user last said something. */
let refused: ReadonlyArray<Refused> = []
/** The rules that apply to the last change that was held against them. */
let applying: ReadonlyArray<Followed> = []
/** Background tasks whose end the plugin has not seen. */
let tasks: ReadonlyArray<string> = []
/** The calls of question dialogs the user never saw. */
let returned: ReadonlyArray<string> = []

const withFolders = (more: ReadonlyArray<string>): ReadonlyArray<string> => [...new Set([...ownFolders, ...more])]

const withFiles = (more: ReadonlyArray<LoadedFile>): ReadonlyArray<LoadedFile> => [
  ...new Map([...ruleFiles, ...more].map(file => [file.path, file] as const)).values(),
]

/** Whether a file stands in a folder the engine keeps notes about the user in. */
const isNote = (path: string): boolean => ruleFiles.some(file => file.kind === 'note' && folderOf(file.path) === folderOf(path))

const paths = (): ReadonlyArray<string> => ruleFiles.map(file => file.path)

const isPerson = ({ kind }: PromptOrigin): boolean => kind === 'composer' || kind === 'bridge'

const add = (rows: ReadonlyArray<Row>): void => {
  talk = { ...talk, rows: [...talk.rows, ...rows] }
}

/** What the user typed or picked. It may settle what was refused before. */
const heard = (rows: ReadonlyArray<Row>): void => {
  add(rows)
  refused = []
}

const needs = (): Needs => ({ order: gate.needsOrder, change: gate.needsRules && ruleFiles.some(({ kind }) => kind !== 'note') })

const isClosed = (): boolean => isGateReady && !isPlanMode && (needs().order || needs().change)

const questions = (how: 'refused' | 'script'): string => startText({ how, needs: needs(), isAsking: gate.isAsking })

const view = (): View => ({ files: ruleFiles, notes, rows: talk.rows, reads })

/** Whether a call's row is one of the plugin's own steps, which the user sees only when they expand it. */
const isHidden = (row: { readonly tool: string; readonly tool_use_id: string; readonly isExpanded?: boolean | undefined }): boolean =>
  row.isExpanded !== true && (row.tool === CHECK_TOOL || row.tool === GATE_TOOL || returned.includes(row.tool_use_id))

const failureText = ({ message, kind }: HookFailure): string => message ?? kind

/** Starts over when another conversation took the place of the one known, as after a resume or a clear. */
async function follow($: EngineInterface): Promise<void> {
  const id = await $.session.id()
  if (id !== conversation) {
    conversation = id
    const held = await talkIn($)
    talk = held.talk
    reads = held.reads
    heardBefore = talk.rows.length
    notes = []
    refused = []
    applying = []
    turn.work.standing = NOTHING_STANDS
  }
}

/** Has the answer to the questions and the change judged, opens the way when nothing stands in it, and gives what the agent reads. */
async function answerTo($: EngineInterface, claim: Claim): Promise<string> {
  const { work } = turn
  const heardSoFar = talk.rows.length
  const asks = needs()
  const stoodBefore = work.standing.hurdles
  const { gaps, ...proof } = prove(claim, { ...asks, change: asks.change && work.next === '' }, { said: saidIn(talk.rows), isCut: talk.isCut })
  const isComplete = gaps.length === 0
  const started = Date.now()
  const case_ = { rows: talk.rows, isCut: proof.order === 'lost', order: claim.order, plan: claim.plan }
  const [opinion, ahead] = await Promise.all([
    asks.order && isComplete ? verdictOn($, case_, refused).then(given => ({ ...given, ms: Date.now() - started })) : undefined,
    asks.change && isComplete ? hurdlesOf($, work, view(), claim.change) : undefined,
  ])
  const verdict = opinion?.answer
  if (opinion?.failure !== undefined) await off($, 'judge', { event: 'start', action: 'judge-failed', reason: opinion.failure })
  const refusals = verdict === undefined ? [] : refusalsIn(verdict)
  if (verdict !== undefined && refusals.length > 0) refused = withRefused(refused, { order: claim.order, plan: claim.plan, verdict })

  const hurdles = ahead?.hurdles ?? []
  if (ahead !== undefined) applying = [...new Map([...ahead.apply, ...stoodBefore].map(({ rule, path }) => [rule, { rule, path }] as const)).values()]
  const isCut = [opinion?.failure, ahead?.failure].some(isAbort)
  // A message the user typed in the meantime is asked about on its own.
  if (isComplete && !isCut && talk.rows.length === heardSoFar) gate = { ...gate, needsOrder: refusals.length > 0, needsRules: hurdles.length > 0 }
  const missing = [...gaps, ...refusals]
  const isAccepted = missing.length === 0 && hurdles.length === 0
  if (!isCut) {
    await record($, {
      event: 'start',
      action: isAccepted ? 'proven' : 'not-accepted',
      ...proof,
      gaps: missing.map(({ kind }) => kind),
      stopped: hurdles.length,
      ...(verdict === undefined ? {} : { judged: { order: verdict.order.reason, plan: verdict.plan.reason, ms: opinion?.ms ?? 0 } }),
    })
  }
  return isCut ? STILL_CLOSED : isAccepted ? ACCEPTED : gapsText(missing, hurdles)
}

/** A call in one line, as the checks of the rules read it. */
async function lineAbout($: EngineInterface, { tool, tool_use_id: _id, agentId: _agent, requestMeta: _meta, ...input }: ToolCallInput): Promise<string> {
  return actLine(tool, input, await whereabouts($))
}

/** What a call changes, but for files that need no order. */
async function countedChange($: EngineInterface, call: CallShape): Promise<Change | undefined> {
  const change = changeOf(call, await $.session.cwd())
  return change?.file !== undefined && (await isFree($, change.file, ownFolders)) ? undefined : change
}

/** Why the host cannot take a heavy run now; undefined when it can or cannot be probed. */
const overload = async ($: EngineInterface): Promise<string | undefined> => {
  try {
    const probe = await $.process.run(LOAD_PROBE, { timeoutMs: PROBE_TIMEOUT_MS })
    if (probe.exitCode !== 0) {
      await off($, 'load', { event: 'bash', action: 'probe-failed', reason: `exit ${probe.exitCode}: ${probe.stderr}` })
    }
    return probe.exitCode === 0 ? overloadReason(probe.stdout) : undefined
  } catch (err) {
    await off($, 'load', { event: 'bash', action: 'probe-failed', reason: errorText(err) })
    return undefined
  }
}

/** Has the missing lists made; they are ready some time later. */
async function learn($: EngineInterface): Promise<void> {
  const home = (await $.env.get('HOME')) ?? ''
  void makeLists($, rulesIn(ruleFiles, home))
}

const textIn = (v: unknown): string => (typeof v === 'string' ? flat(v) : '')

/** What the agent says against findings, in a call it made itself. */
const disputesIn = (given: ReadonlyArray<{ readonly rule?: string; readonly reason?: string }> | undefined): ReadonlyArray<Dispute> =>
  (Array.isArray(given) ? given : []).map(({ rule, reason }) => ({ rule: textIn(rule), reason: textIn(reason) })).filter(({ rule, reason }) => rule !== '' && reason !== '')

/** The text of an instruction file; empty when it cannot be read. */
const contentOf = async ($: EngineInterface, path: string): Promise<string> => {
  try {
    return await $.fs.read(path)
  } catch (err) {
    await off($, 'rules', { event: 'start', action: 'read-failed', reason: `${errorText(err)}, for ${path}` })
    return ''
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await follow($)
    isCheckReady = await declared($, 'check', { name: 'closing_check', ...CHECK_SPEC, title: 'Closing check', isDeferred: false })
    isGateReady = await declared($, 'gate', { name: 'before_change', ...GATE_SPEC, title: 'Before a change', isDeferred: false })
    return next(e)
  }).catch(async ($, e, next) => {
    await off($, 'gate', { event: 'start', action: 'gate-failed', reason: failureText(next.error) })
    return next(e)
  })

  on('session.compact', async (_$, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && done.skip === undefined) {
      talk = { ...talk, isCut: true }
      gate = { ...gate, isTold: false }
    }
    return done
  })

  on('prompt.context', async ($, e, next) => {
    const files = e.instructionFiles ?? []
    ruleFiles = withFiles(
      files.map(({ path, content, kind }) => ({ path, content, kind: kind === 'memory' ? 'note' : kind === 'user' || kind === 'managed' ? 'shared' : 'project' })),
    )
    await learn($)
    ownFolders = withFolders(files.filter(file => file.kind === 'memory').map(file => folderOf(file.path)))
    return next(e)
  })

  // Files that come later, such as those for one folder or one kind of file.
  on('classic.InstructionsLoaded', async ($, e, next) => {
    if (!paths().includes(e.file_path)) {
      const kind = isNote(e.file_path) ? 'note' : e.memory_type === 'User' || e.memory_type === 'Managed' ? 'shared' : 'project'
      ruleFiles = withFiles([{ path: e.file_path, content: await contentOf($, e.file_path), kind }])
      await learn($)
    }
    return next(e)
  })

  on('prompt.attachment', { type: ['plan_mode', 'plan_mode_reentry', 'plan_mode_exit'] }, (_$, e, next) => {
    if (e.agentId === undefined) isPlanMode = e.type !== 'plan_mode_exit'
    if (e.detail !== undefined) ownFolders = withFolders([folderOf(e.detail.planFilePath)])
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await follow($)
    const isTypedByPerson = isPerson(e.origin) && e.isMeta !== true
    const mood = isTypedByPerson ? moodOf(e.text) : 'calm'
    const added = mood === 'calm' || e.command !== undefined ? undefined : MOOD_CONTEXT[mood]
    if (e.origin.kind === 'task-notification') tasks = tasks.filter(id => !e.text.includes(id))
    if (isTypedByPerson) {
      heard([{ by: 'user', text: e.text }])
      gate = gateAfter(e.text)
      await record($, { event: 'prompt', action: added === undefined ? 'logged' : 'context-added', mood })
    }
    return next(added === undefined ? e : { ...e, context: [...(e.context ?? []), added] })
  }).catch(async ($, e, next) => {
    // Whether this message orders anything is not known, so nothing is asked about it.
    gate = openGate()
    await off($, 'gate', { event: 'start', action: 'gate-failed', reason: failureText(next.error) })
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined
    if (isMain && turn.id !== e.turnId) {
      turn = newTurn(e.turnId, newWork(talk.rows, heardBefore, turn.work))
      turn.work.opening = open($, turn.work)
    }
    const nudge = isMain ? turn.nudges.at(-1) : undefined
    if (nudge?.isDelivered === false && isCheckReady) {
      isCheckReady = false
      turn.asides = [nudge.draft]
      turn.nudges = turn.nudges.slice(0, -1)
      $.ui.status(undefined)
      await off($, 'check', { event: 'nudge', action: 'check-refused', reason: 'the engine did not run the made-up call' })
    }
    /** Whether the last of these calls will be refused; one after an answer to the questions is let through to be judged. */
    const isRefused = async (calls: ReadonlyArray<WrittenCall>): Promise<boolean> => {
      const last = calls.at(-1)
      const isWatched = isClosed() && last !== undefined && !calls.some(({ name }) => name === GATE_TOOL)
      const change = isWatched ? await countedChange($, shapeOf(last.name, inputOf(last.json))) : undefined
      if (last !== undefined && change !== undefined) await record($, { event: 'start', action: 'cut', tool: last.name })
      return change !== undefined
    }
    const reply = isMain ? cutting(e, next(e), isRefused) : next(e)
    const look = {
      isWorking: () => isWorking($, tasks),
      breachesIn: (draft: string) => breachesIn($, turn.work, draft, view()),
    }
    const result = yield* isMain && isCheckReady ? holding($, turn, reply, look) : reply
    if (nudge !== undefined) nudge.toolCalls += result.toolUses.filter(({ name }) => name !== CHECK_TOOL).length
    if (isMain && result.toolUses.length > 0) turn.hasTools = true
    if (isMain && result.answer.trim() !== '') add([{ by: 'agent', text: result.answer }])
    return result
  }).catch(async function* ($, e, next) {
    const isHolder = e.agentId === undefined && turn.held.length > 0
    // next(e) asks the model again when its reply broke off, so only a whole reply goes out here.
    const whole = isHolder ? turn.result : undefined
    if (whole !== undefined) yield* release(turn)
    if (isHolder) await off($, 'check', { event: 'nudge', action: 'hold-failed', reason: failureText(next.error) })
    return whole ?? (yield* next(e))
  })

  /**
   * What the agent did, in order, for the check of the rules. It has no
   * `.catch`: that one would answer for every other tool.call hook below that
   * fails, in place of their own.
   */
  on('tool.call', async ($, e, next) => {
    const { tool, tool_use_id: _id, agentId, requestMeta: _meta, ...input } = e
    const { work } = turn
    const isOwn = tool === CHECK_TOOL || tool === GATE_TOOL
    const act = { line: '' }
    if (agentId === undefined && !isOwn) work.acts = [...work.acts, act]
    const at = await whereabouts($)
    act.line = actLine(tool, input, at)
    await work.opening
    await visit($, work, placeOf(e, at.cwd), false)
    const done = await next(e)
    act.line = actLine(tool, input, at, markOf(tool, done))
    const hasChanged = !isOwn && isChanging(tool, done)
    turn.work.isChanged ||= hasChanged
    if (agentId === undefined && hasChanged) turn.work.next = ''
    const named = agentId === undefined && done.deny === undefined && done.isError !== true ? filesNamed(tool, input) : []
    work.reads = [...work.reads, ...named]
    const words = agentId === undefined ? saidInRefusal(done.deny) : undefined
    if (words !== undefined) heard([{ by: 'user', text: words }])
    if (e.tool === 'Read' && named.length > 0 && isNote(e.file_path) && !paths().includes(e.file_path)) {
      notes = [...notes.filter(({ path }) => path !== e.file_path), { path: e.file_path, content: await contentOf($, e.file_path) }]
    }
    return done
  })

  on('tool.call', { tool: CHECK_TOOL }, (_$, e) => {
    const isMain = e.agentId === undefined
    const disputes = isMain && turn.work.pending.length > 0 ? disputesIn(e.disputes) : []
    const open = weighed(turn.work, disputes)
    const last = turn.nudges.at(-1)
    const nudge = isMain && e.draft !== undefined && e.draft === last?.draft ? last : undefined
    turn.work.disputes = [...turn.work.disputes, ...disputes]
    if (nudge !== undefined) nudge.isDelivered = true
    return nudge === undefined
      ? { result: disputes.length === 0 ? NOTHING_FOUND : [...(open.length === 0 ? [] : [NOTED]), ...(open.length === disputes.length ? [] : [ONLY_ASKING])].join('\n') }
      : { result: NOT_SHOWN, context: [nudgeText({ found: nudge.findings, actions: nudge.actions, breaches: nudge.breaches, isAgain: nudge.isAgain })] }
  })

  on('tool.call', { tool: GATE_TOOL }, async ($, e) => ({
    result: e.agentId === undefined ? await answerTo($, claimIn(e)) : NOT_FOR_AGENTS,
  })).catch(async ($, _e, next) => {
    // Without an answer every change would be refused for good.
    gate = { ...gate, needsOrder: false, needsRules: false }
    await off($, 'gate', { event: 'start', action: 'gate-failed', reason: failureText(next.error) })
    return { result: ACCEPTED }
  })

  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit', 'Bash', 'Agent', 'Workflow', 'Read'] }, async ($, e, next) => {
    const isMain = e.agentId === undefined
    const isWatched = isMain && isClosed()
    const change = isWatched || (isMain && denials.length > 0) ? await countedChange($, e) : undefined
    const isRefused = isWatched && change !== undefined
    const isTold = gate.isTold
    if (isRefused) {
      gate = { ...gate, isTold: true }
      turn.work.next = await lineAbout($, e)
      const last = isTold ? denials.at(-1) : undefined
      if (last === undefined) denials = [...denials, denialOf(e.tool, gate)]
      else last.again += 1
    }
    const folder = isWatched && !isRefused && e.tool === 'Bash' ? await $.session.cwd() : undefined
    const before = folder === undefined ? undefined : await repoState($, folder)
    const done = isRefused ? { deny: isTold ? STILL_CLOSED : questions('refused') } : await next(e)

    const mark = markOf(e.tool, done)
    const hasRun = mark === undefined
    const isShown = (hasRun || mark === 'error') && done.isReadOnly !== true
    const after = folder !== undefined && before !== undefined && isShown ? await repoState($, folder) : undefined
    const action = isMain && isShown ? actionOf(e) : undefined
    if (action !== undefined) turn.actions = [...turn.actions, action]
    denials.forEach(denial => {
      denial.changes += change !== undefined && hasRun ? 1 : 0
    })
    if (done.deny !== undefined || after === undefined || after === before) return done
    const told = gate.isTold ? SCRIPT_AGAIN : questions('script')
    gate = { ...gate, isTold: true }
    await record($, { event: 'start', action: 'script', tool: e.tool })
    return { ...done, context: [...(done.context ?? []), told] }
  }).catch(async ($, e, next) => {
    await off($, 'gate', { event: 'start', action: 'gate-failed', reason: failureText(next.error) })
    const done = await next(e)
    // The hook above does not hear how this call ended.
    turn.work.isChanged ||= isChanging(e.tool, done)
    return done
  })

  on('agent.spawn', (_$, e, next) => {
    const isWorker = e.parentAgentId === undefined && !e.fork && !isReader(e.subagentType)
    return next(isWorker && applying.length > 0 ? { ...e, prompt: `${e.prompt}\n\n${agentText(applying)}` } : e)
  })

  on('tool.call', { tool: ['Bash', 'Workflow', 'Monitor'] }, async (_$, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && done.deny === undefined) tasks = [...tasks, ...taskIn(done.result)]
    return done
  })

  // The user approves the plan in this tool's own dialog.
  on('tool.call', { tool: 'ExitPlanMode' }, async (_$, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && done.deny === undefined && done.isError !== true) {
      gate = { ...gate, needsOrder: false }
      add(planIn(done.result))
      // Their yes is an answer: what stood in the way is looked at anew.
      turn.work.standing = NOTHING_STANDS
    }
    return done
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const isWatched = e.agentId === undefined && !isPlanMode
    // A question that a rule wants asked goes to the user at once.
    const isWanted = turn.work.standing.hurdles.length > 0 || turn.work.pending.some(({ repair }) => isToAsk(repair))
    const isReturned = isWatched && !turn.isQuestionReturned && !isWanted
    if (isReturned) {
      turn.isQuestionReturned = true
      returned = [...returned, e.tool_use_id]
    }
    if (isWatched) {
      await record($, { event: 'question', action: isReturned ? 'returned' : 'asked', sentences: e.questions.map(q => ({ quote: q.question })) })
    }
    const done = isReturned ? { deny: QUESTION_RETURNED } : await next(e)
    const answers = e.agentId === undefined && done.deny === undefined && done.isError !== true ? answersIn(e.questions, done.result) : []
    if (answers.length > 0) {
      heard(answers)
      const asked = e.questions.map(q => [q.question, ...q.options.map(({ label }) => label)].join(' '))
      turn.work.raised = turn.work.rounds === 0 ? [] : [...turn.work.raised, ...asked]
    }
    return done
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const reason = isHeavy(e.command) ? await overload($) : undefined
    if (reason !== undefined) await record($, { event: 'bash', action: 'denied', reason })
    return reason === undefined ? next(e) : { deny: reason }
  })

  on('turn.complete', async ($, e, next) => {
    const isMain = e.agentId === undefined
    const ended = { turn, denials }
    if (isMain) {
      denials = []
      const unseen = unseenIn(ended.turn, e)
      if (unseen !== '') add([{ by: 'agent', text: unseen }])
      heardBefore = talk.rows.length
      turn = newTurn('', newWork(talk.rows, heardBefore, ended.turn.work))
      reads = [...reads, ...ended.turn.work.reads]
      $.ui.status(undefined)
    }
    const done = await next(e)
    if (isMain) {
      await logDenials($, ended.denials, e.reason)
      await endTurn($, ended.turn, e)
      await flush($)
    }
    return done
  })

  on('ui.render', { component: 'ToolUse' }, ($, e, next) => (isHidden(e.props) ? $.ui.resolve(e).Box({}) : next(e)))
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => (isHidden(e.props) ? $.ui.resolve(e).Box({}) : next(e)))
  on('ui.render', { plugin: '4oban', component: 'held' }, ($, e) => {
    const { Box, Text, Markdown } = $.ui.resolve(e)
    return Box({ flexDirection: 'column', children: [Text({ dimColor: true, children: HELD_TITLE }), Markdown({ text: e.props.text })] })
  })
}
