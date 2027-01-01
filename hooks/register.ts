import type { EngineInterface, HookFailure, PromptOrigin, Register, ToolCallInput } from 'claude-code'

import { actLine, filesNamed, folderOf, isChanging, markOf } from './acts'
import type { Dispute, Followed, Hurdle, Note } from './brief'
import { actionOf, type CallShape, changeOf, isReader } from './changes'
import { flat } from './clean'
import { flaggedIn } from './detect'
import { areFree } from './free'
import { hear } from './hear'
import { endTurn, handedOver, holding, newTurn, release, unseenIn } from './hold'
import { hurdlesOf } from './hurdles'
import { breachesIn, type LoadedFile, newWork, rulesIn, type View, weighed, whereabouts, type Work } from './inspect'
import { makeLists } from './lists'
import { isHeavy } from './load'
import { off } from './off'
import { errorText, flush, record } from './record'
import { isWorking, taskIn } from './running'
import { afterCall, countCompaction, countRequest, countTurn, giveWay, offerCompaction, plan, resume, settlePlan, sizeNow, whenIdle } from './session'
import { answersIn, planIn, type Row, saidInRefusal, talkIn } from './talk'
import {
  agentText,
  CHECK_SPEC,
  CHECK_TOOL,
  COMPACT_NOT_NOW,
  COMPACT_NOT_YOURS,
  COMPACT_NOTED,
  COMPACT_NOTED_LAST,
  COMPACT_TOOL,
  HEAVY,
  HELD_TITLE,
  hurdlesText,
  MOOD_CONTEXT,
  NOT_SHOWN,
  NOTED,
  NOTHING_FOUND,
  nudgeText,
  ONLY_ASKING,
  QUESTION_RETURNED,
  startText,
} from './texts'
import { declared } from './tool'

let turn = newTurn('')
/** Whether it takes the work of the last one over. */
let isHanded = false
let isCheckReady = false
let isPlanMode = false
/** Whether nothing has changed since the user's last message. */
let isFirstDue = false
/** The instruction files the engine has put into the session's context. */
let ruleFiles: ReadonlyArray<LoadedFile> = []
/** The folders the engine keeps plans and memory in. */
let ownFolders: ReadonlyArray<string> = []
/** The conversation `rows` belongs to. */
let conversation = ''
/** The conversation as the user saw it, oldest first. */
let rows: ReadonlyArray<Row> = []
/** How many rows it had when the last turn ended. */
let heardBefore = 0
/** The files the agent read in the turns before this one. */
let reads: ReadonlyArray<string> = []
/** The notes about the user it read. */
let notes: ReadonlyArray<Note> = []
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

const add = (more: ReadonlyArray<Row>): void => {
  rows = [...rows, ...more]
}

/** What the user typed or picked. It may answer what a rule wanted asked. */
const heard = (more: ReadonlyArray<Row>): void => {
  add(more)
  turn.work.hurdles = []
}

const view = (): View => ({ files: ruleFiles, notes, rows, reads, size: sizeNow() })

/** Whether a rule wants something repaired or the user asked first. */
const isUnsettled = ({ pending, asked, hurdles }: Work): boolean => pending.length > 0 || asked.length > 0 || hurdles.some(({ isToAsk }) => isToAsk)

/** Whether a call's row is one of the plugin's own steps, which the user sees only when they expand it. */
const isHidden = (row: { readonly tool: string; readonly tool_use_id: string; readonly isExpanded?: boolean | undefined }): boolean =>
  row.isExpanded !== true && (row.tool === CHECK_TOOL || returned.includes(row.tool_use_id))

const failureText = ({ message, kind }: HookFailure): string => message ?? kind

/** Starts over when another conversation took the place of the one known, as after a resume or a clear. */
async function follow($: EngineInterface): Promise<void> {
  const id = await $.session.id()
  if (id !== conversation) {
    conversation = id
    const known = await talkIn($)
    rows = known.rows
    reads = known.reads
    heardBefore = rows.length
    notes = []
    applying = []
    turn.work.hurdles = []
    await resume($, id)
  }
}

/** Whether a call changes something, other than files of the agent's own. */
async function isChange($: EngineInterface, call: CallShape): Promise<boolean> {
  const { cwd } = await whereabouts($)
  const change = changeOf(call, cwd)
  return change !== undefined && (change.files.length === 0 || !(await areFree($, change.files, ownFolders, cwd)))
}

/** Holds a call against the rules, and keeps what it finds for the rest of the turn and for subagents. */
async function lookAhead($: EngineInterface, call: ToolCallInput): Promise<ReadonlyArray<Hurdle>> {
  const { tool, tool_use_id: _id, agentId: _agent, requestMeta: _meta, ...input } = call
  const { work } = turn
  const { hurdles, apply } = await hurdlesOf($, work, view(), actLine(tool, input, await whereabouts($)))
  applying = [...new Map([...apply, ...hurdles].map(({ rule, path }) => [rule, { rule, path }] as const)).values()]
  work.hurdles = hurdles
  return hurdles
}

/** Has the missing lists made; they are ready some time later. */
async function learn($: EngineInterface): Promise<void> {
  const home = (await $.env.get('HOME')) ?? ''
  void makeLists($, rulesIn(ruleFiles, home))
}

const textIn = (v: unknown): string => (typeof v === 'string' ? flat(v) : '')

/** A text the agent gave as it stands; undefined when it gave none. */
const textOr = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)

/** What the agent says against findings, in a call it made itself. */
const disputesIn = (given: ReadonlyArray<{ readonly rule?: string; readonly reason?: string }> | undefined): ReadonlyArray<Dispute> =>
  (Array.isArray(given) ? given : []).map(({ rule, reason }) => ({ rule: textIn(rule), reason: textIn(reason) })).filter(({ rule, reason }) => rule !== '' && reason !== '')

/** The text of an instruction file; empty when it cannot be read. */
const contentOf = async ($: EngineInterface, path: string): Promise<string> => {
  try {
    return await $.fs.read(path)
  } catch (err) {
    await off($, 'rules', { event: 'rule', action: 'read-failed', reason: `${errorText(err)}, for ${path}` })
    return ''
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await follow($)
    isCheckReady = await declared($, { name: 'closing_check', ...CHECK_SPEC, title: 'Closing check', isDeferred: false }, 'check')
    await offerCompaction($, e.isInteractive)
    return next(e)
  }).catch(async ($, e, next) => {
    await off($, 'check', { event: 'nudge', action: 'register-failed', reason: failureText(next.error) })
    return next(e)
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
    if (e.origin.kind === 'task-notification') tasks = tasks.filter(id => !e.text.includes(id))
    if (isTypedByPerson) {
      heard([{ by: 'user', text: e.text }])
      giveWay()
      turn.isHandover = false
      isFirstDue = true
    }
    const started = Date.now()
    const said = isTypedByPerson && e.command === undefined ? await hear($, e.text, rows) : undefined
    if (isTypedByPerson) await record($, { event: 'prompt', action: 'logged', ...(said === undefined ? {} : { ...said, ms: Date.now() - started }) })
    const isNoted = said !== undefined && said.mood !== 'calm'
    const added = [...(isNoted ? [MOOD_CONTEXT[said.mood]] : []), ...(isTypedByPerson && !isPlanMode ? [startText(said?.asks)] : [])]
    return next(added.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...added] })
  }).catch(async ($, e, next) => {
    await off($, 'start', { event: 'prompt', action: 'nudge-failed', reason: failureText(next.error) })
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined
    if (isMain && turn.id !== e.turnId) {
      turn = isHanded ? handedOver(turn, e.turnId) : newTurn(e.turnId, newWork(rows, heardBefore, turn.work))
      isHanded = false
    }
    const nudge = isMain ? turn.nudges.at(-1) : undefined
    if (nudge?.isDelivered === false && isCheckReady) {
      isCheckReady = false
      turn.asides = [nudge.draft]
      turn.nudges = turn.nudges.slice(0, -1)
      $.ui.status(undefined)
      await off($, 'check', { event: 'nudge', action: 'check-refused', reason: 'the engine did not run the made-up call' })
    }
    const look = {
      flaggedIn: async (draft: string) => flaggedIn($, draft, rows, await isWorking($, tasks)),
      breachesIn: (draft: string) => breachesIn($, turn.work, draft, view()),
    }
    const result = yield* isMain && isCheckReady ? holding($, turn, next(e), look) : next(e)
    if (nudge !== undefined) nudge.toolCalls += result.toolUses.filter(({ name }) => name !== CHECK_TOOL).length
    if (isMain && result.toolUses.length > 0) turn.hasTools = true
    if (isMain && result.answer.trim() !== '') add([{ by: 'agent', text: result.answer }])
    if (isMain) await countRequest($, result.usage)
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
    const isOwn = tool === CHECK_TOOL || tool === COMPACT_TOOL
    const act = { line: '' }
    if (agentId === undefined && !isOwn) work.acts = [...work.acts, act]
    const at = await whereabouts($)
    act.line = actLine(tool, input, at)
    const done = await next(e)
    act.line = actLine(tool, input, at, markOf(tool, done))
    turn.work.isChanged ||= !isOwn && isChanging(tool, done)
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

  on('tool.call', { tool: COMPACT_TOOL }, (_$, e) => {
    const isMain = e.agentId === undefined
    const isPlanned = isMain && !isUnsettled(turn.work)
    const next = textOr(e.next)
    if (isPlanned) plan(textOr(e.keep) ?? '', next)
    if (isPlanned) turn.isHandover = next !== undefined
    return { result: !isMain ? COMPACT_NOT_YOURS : !isPlanned ? COMPACT_NOT_NOW : next === undefined ? COMPACT_NOTED_LAST : COMPACT_NOTED }
  })

  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit', 'Bash', 'Agent', 'Workflow', 'TodoWrite', 'TaskCreate', 'TaskUpdate'] }, async ($, e, next) => {
    const done = await next(e)
    const advice = await afterCall($, e, done, ownFolders, () => isPlanMode || isUnsettled(turn.work))
    return advice === undefined || done.deny !== undefined ? done : { ...done, context: [...(done.context ?? []), advice] }
  })

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && done.skip === undefined) await countCompaction($, e.trigger, done)
    return done
  })

  on('session.state', ($, e, next) => {
    // Not awaited: the engine compacts only once it is through with this event.
    if (e.status === 'idle') void whenIdle($)
    return next(e)
  })

  // The first change after a message runs like any other. What the rules say about it stands beside its result.
  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit', 'Bash', 'Agent', 'Workflow', 'Read'] }, async ($, e, next) => {
    const isMain = e.agentId === undefined
    const isCandidate = isMain && isFirstDue && !isPlanMode && (await isChange($, e))
    // Of calls made together, another one may have been the first meanwhile.
    const isFirst = isCandidate && isFirstDue
    if (isFirst) isFirstDue = false
    const hurdles = isFirst ? await lookAhead($, e) : []
    const done = await next(e)
    const mark = markOf(e.tool, done)
    const isShown = (mark === undefined || mark === 'error') && done.isReadOnly !== true
    const action = isMain && isShown ? actionOf(e) : undefined
    if (action !== undefined) turn.actions = [...turn.actions, action]
    return hurdles.length === 0 || done.deny !== undefined ? done : { ...done, context: [...(done.context ?? []), hurdlesText(hurdles)] }
  }).catch(async ($, e, next) => {
    await off($, 'rules', { event: 'rule', action: 'probe-failed', reason: failureText(next.error) })
    return next(e)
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
    if (e.agentId === undefined && done.deny === undefined && done.isError !== true) add(planIn(done.result))
    return done
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const isWatched = e.agentId === undefined && !isPlanMode
    // A question that a rule wants asked goes to the user at once.
    const isWanted = turn.work.hurdles.length > 0 || turn.work.pending.some(({ isToAsk }) => isToAsk)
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
    const done = await next(e)
    const isReminded = done.deny === undefined && isHeavy(e.command)
    if (isReminded) await record($, { event: 'bash', action: 'reminded' })
    return isReminded ? { ...done, context: [...(done.context ?? []), HEAVY] } : done
  })

  on('turn.complete', async ($, e, next) => {
    const isMain = e.agentId === undefined
    const ended = turn
    const isHandedOn = isMain && ended.isHandover && e.reason === 'answer'
    if (isMain) {
      const unseen = unseenIn(ended, e)
      if (unseen !== '') add([{ by: 'agent', text: unseen }])
      heardBefore = rows.length
      settlePlan(e.reason === 'answer')
      isHanded = isHandedOn
      turn = isHanded ? handedOver(ended, '') : newTurn('', newWork(rows, heardBefore, ended.work))
      reads = [...reads, ...ended.work.reads]
      $.ui.status(undefined)
    }
    const done = await next(e)
    if (isMain) {
      await endTurn($, ended, e)
      if (!isHandedOn) await countTurn($, ended.work)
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
