import type { AgentInfo, ModelCompleteInput, ModelCompleteResult, On, SessionAppendInput, SessionMessage, TurnStepChunk, TurnStepInput, TurnStepResult } from 'claude-code'
import { type Engine, mock } from 'claude-code/testing'

import { BEFORE_PROMPT, CHECK_PROMPT, LIST_PROMPT } from '../hooks/prompts'

export const CHECK = 'mcp__4oban__closing_check'
export const GATE = 'mcp__4oban__before_change'

export type Entry = Readonly<Record<string, unknown>>

/** What the model answers to one request; `fails` breaks it off after the chunks, `waits` holds it open there. */
export type Reply = {
  readonly chunks: ReadonlyArray<TurnStepChunk>
  readonly fails?: string
  readonly waits?: Promise<void>
  /** What goes wrong when the reader stops early. */
  readonly failsToStop?: string
}

/** A request that got no usable answer: `late` when its time ran out, `aborted` when the user pressed Esc. */
export type NoAnswer = { readonly fails: 'late' | 'aborted' | 'overloaded' | 'refused' }

/** What the check of the rules found, as the model writes it. */
export type Found = { readonly demand: number | string; readonly action: string; readonly why?: string; readonly repair?: string }

/** What the check before a change found, as the model writes it. */
export type Stop = { readonly demand: number | string; readonly why?: string; readonly first?: string }

/** What the small model says about an order and a plan: the reason for a no. */
export type Opinion = { readonly order?: string; readonly plan?: string }

/** What the small model answers: an opinion, the text of its reply, or why there is none. */
export type Judged = Opinion | string | NoAnswer

export type Setup = {
  readonly judge?: () => Judged | Promise<Judged>
  /** The demands the small model finds in an instruction file; none when absent. */
  readonly lists?: (prompt: string) => ReadonlyArray<object> | string | NoAnswer | Promise<ReadonlyArray<object>>
  /** What the check finds, one answer for each request, in order; nothing when they run out. */
  readonly checks?: ReadonlyArray<ReadonlyArray<Found> | string | NoAnswer>
  /** What the check before a change finds, one answer for each request, in order; nothing when they run out. */
  readonly stops?: ReadonlyArray<ReadonlyArray<Stop> | { readonly findings: ReadonlyArray<Stop>; readonly apply: ReadonlyArray<number | string> } | string | NoAnswer | Promise<ReadonlyArray<Stop>>>
  /** The lists earlier sessions saved, by the name of their file; a string is the whole text of a file. */
  readonly stored?: Readonly<Record<string, unknown>>
  /** Whether the folder of the lists can only be read. */
  readonly saveFails?: boolean
  /** What git says about the checkout a path is in; undefined outside one, a string for what it complains about. */
  readonly folder?: (path: string) => { readonly root: string; readonly isLinked?: boolean; readonly status: string } | string | undefined
  /** What a call comes to when it does not simply run. */
  readonly outcome?: (tool: string, first: string) => { readonly deny: string } | { readonly isError: true; readonly result: string; readonly text: string } | undefined
  /** Whether a call on the session is refused now. */
  readonly isLost?: (call: 'session.id' | 'session.cwd') => boolean
  /** The model's answers, one for each request, in order. */
  readonly replies?: ReadonlyArray<Reply>
  /** Whether git ignores a file; a string for what it complains about. */
  readonly ignored?: (file: string) => boolean | string
  /** What the state of the repo reads as, asked before and after a command; `fails` for what git complains about. */
  readonly repo?: () => string | { readonly fails: string }
  /** The id of the conversation. */
  readonly id?: () => string
  /** The conversation the session starts with. */
  readonly history?: ReadonlyArray<Pick<SessionMessage, 'role' | 'text'> & Partial<Pick<SessionMessage, 'toolUses'>>>
  /** The files the plugin can read from the disk. */
  readonly disk?: Readonly<Record<string, string>>
  readonly agents?: ReadonlyArray<AgentInfo['status']>
  /** What a tool answers with, by its name. */
  readonly results?: Readonly<Record<string, object>>
  readonly toolFails?: boolean
  readonly probe?: { readonly stdout: string; readonly exitCode: number } | 'throws'
  readonly logFails?: boolean
  /** Whether the user pressed Esc, so that the engine cuts what the plugin starts to write its log. */
  readonly isCut?: () => boolean
  /** Which tools the session refuses. */
  readonly registerFails?: boolean | string
  readonly appendFails?: boolean
  /** The tools another mod or a setting keeps from the model. */
  readonly hidden?: ReadonlyArray<string>
}

export type Seen = {
  /** The lines written to the plugin's log file. */
  readonly entries: Entry[]
  readonly probes: (readonly string[])[]
  /** Every `$.ui.log` line. */
  readonly notices: string[]
  /** The requests about an order and a plan. */
  readonly asked: ModelCompleteInput[]
  /** The requests for a list of an instruction file's demands. */
  readonly listed: ModelCompleteInput[]
  /** The requests that check a turn against the rules. */
  readonly checked: ModelCompleteInput[]
  /** The requests that check a change before it is made. */
  readonly foreseen: ModelCompleteInput[]
  /** What the folder of the lists holds, by file name. */
  readonly kept: Map<string, unknown>
  /** The tools that reached the engine. */
  readonly ran: string[]
  /** Every value the status line was set to. */
  readonly status: (string | undefined)[]
  readonly registered: string[]
  /** The chunks the model wrote, read by the plugin or not. */
  readonly written: TurnStepChunk[]
  /** The turns whose reply the reader stopped before its end. */
  readonly stopped: string[]
  /** The prompts subagents started with. */
  readonly prompts: string[]
  /** The rows added to the conversation. */
  readonly rows: () => readonly SessionAppendInput[]
  readonly settle: () => Promise<void>
}

const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'm' }

const answer = <T>(value: T) => ({ value })

const LISTS = '/home/t/.claude/4oban/lists'
/** The name of a file in the folder of the lists; empty for any other path. */
const listAt = (path: string): string => (path.startsWith(`${LISTS}/`) ? path.slice(LISTS.length + 1) : '')

const ruling = (no: string | undefined) => (no === undefined ? { reason: 'It fits.', answer: 'yes' } : { reason: no, answer: 'no' })

const AGENT: Omit<AgentInfo, 'id' | 'status'> = {
  description: 'd',
  type: 'general-purpose',
  kind: 'local_agent',
  taskStatus: 'running',
  label: 'd',
  startTime: 0,
  cwd: '/work/app',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: true,
}

/** A reply that ends the turn. */
export const says = (...pieces: ReadonlyArray<string>): Reply => ({
  chunks: [
    { kind: 'thinking', index: 0, text: 'hm' },
    ...pieces.map(text => ({ kind: 'text' as const, index: 1, text })),
    { kind: 'stop', stopReason: 'end_turn', usage: USAGE },
  ],
})

/** A reply that calls several tools, in order. */
export const callsAll = (...tools: ReadonlyArray<readonly [tool: string, input: object]>): Reply => ({
  chunks: [
    ...tools.flatMap(([name, input], i) => [
      { kind: 'tool' as const, index: i + 1, id: `toolu_${i + 1}`, name },
      { kind: 'input' as const, index: i + 1, json: JSON.stringify(input) },
    ]),
    { kind: 'stop', stopReason: 'tool_use', usage: USAGE },
  ],
})

/** A reply that calls a tool, with or without a sentence before it. */
export const calls = (tool: string, input: object, text?: string): Reply => ({
  chunks: [...(text === undefined ? [] : [{ kind: 'text' as const, index: 0, text }]), ...callsAll([tool, input]).chunks],
})

/** Answers everything the plugin calls, and records what it did. */
export const world = (on: On, setup: Setup = {}): Seen => {
  const clock = mock.clock(on)
  const session = setup.appendFails === true ? undefined : mock.session(on)
  const seen: Seen = {
    entries: [],
    probes: [],
    notices: [],
    asked: [],
    listed: [],
    checked: [],
    foreseen: [],
    kept: new Map(Object.entries(setup.stored ?? {})),
    ran: [],
    status: [],
    registered: [],
    written: [],
    stopped: [],
    prompts: [],
    rows: () => session?.appended() ?? [],
    settle: () => clock.settle(),
  }
  const replies = [...(setup.replies ?? [])]
  mock.env(on, { HOME: '/home/t', TMPDIR: '/var/tmp-t/' })
  if (setup.appendFails === true) on('session.append', () => ({ deny: 'no rows here' }))
  on('session.id', () => (setup.isLost?.('session.id') === true ? { deny: 'no session' } : answer(setup.id?.() ?? 's1')))
  on('session.cwd', () => (setup.isLost?.('session.cwd') === true ? { deny: 'no folder' } : answer('/work/app')))
  on('fs.exists', (_, e) => answer(seen.kept.has(listAt(e.path))))
  on('fs.write', (_, e) => {
    if (setup.saveFails === true || listAt(e.path) === '') return { deny: 'EROFS: read-only file system' }
    seen.kept.set(listAt(e.path), JSON.parse(e.text))
    return answer(undefined)
  })
  on('fs.list', (_, e) => {
    const files = [...seen.kept.keys()].map((name, i) => ({ name, kind: 'file' as const, size: 1, mtimeMs: i, isLink: false }))
    return e.path === LISTS ? answer(files.toReversed()) : { deny: 'ENOENT' }
  })
  on('fs.remove', (_, e) => {
    seen.kept.delete(listAt(e.path))
    return answer(undefined)
  })
  const checks = [...(setup.checks ?? [])]
  const stops = [...(setup.stops ?? [])]
  const failed = ({ fails }: NoAnswer) =>
    fails === 'refused'
      ? { deny: 'this model is blocked' }
      : answer<ModelCompleteResult>(
          fails === 'aborted' || fails === 'late' ? { isAnswered: false, reason: 'aborted', usage: USAGE } : { isAnswered: false, reason: 'api-error', error: fails, status: 529, usage: USAGE },
        )
  const replied = (said: string | object) => answer<ModelCompleteResult>({ isAnswered: true, text: typeof said === 'string' ? said : JSON.stringify(said), usage: USAGE })
  const isNoAnswer = (said: string | object): said is NoAnswer => typeof said === 'object' && 'fails' in said
  /** Lets the time of a request run out when that is what happens to it. */
  const outlived = async (said: string | object, { timeoutMs = 0 }: ModelCompleteInput) => {
    if (isNoAnswer(said) && said.fails === 'late') await clock.advance(timeoutMs)
  }
  on('model.complete', async (_, e) => {
    if (e.system?.startsWith(LIST_PROMPT) === true) {
      seen.listed.push(e)
      const said = (await setup.lists?.(e.prompt)) ?? []
      return isNoAnswer(said) ? failed(said) : replied(Array.isArray(said) ? { demands: said } : said)
    }
    if (e.system?.startsWith(BEFORE_PROMPT) === true) {
      seen.foreseen.push(e)
      const said = (await stops.shift()) ?? []
      await outlived(said, e)
      return isNoAnswer(said) ? failed(said) : replied(Array.isArray(said) ? { steps: [], findings: said, apply: [] } : said)
    }
    if (e.system?.startsWith(CHECK_PROMPT) === true) {
      seen.checked.push(e)
      const said = checks.shift() ?? []
      await outlived(said, e)
      return isNoAnswer(said) ? failed(said) : replied(Array.isArray(said) ? { steps: [], findings: said } : said)
    }
    seen.asked.push(e)
    const said = (await setup.judge?.()) ?? {}
    await outlived(said, e)
    return isNoAnswer(said) ? failed(said) : replied(typeof said === 'string' ? said : { order: ruling(said.order), plan: ruling(said.plan) })
  })
  on('session.info', () => answer({ transcriptPath: '', scratchpadDir: '/scratch/s1', draftsDir: '/home/t/.claude/plans/s1-drafts' }))
  on('session.messages', () => answer((setup.history ?? []).map(row => ({ toolUses: [], ...row }))))
  on('session.compact', (_, e) => ({ messages: e.messages }))
  on('agent.list', () => answer((setup.agents ?? []).map((status, i) => ({ ...AGENT, id: `a${i}`, status }))))
  on('agent.spawn', (_, e) => {
    seen.prompts.push(e.prompt)
    return { model: 'm', agentId: 'a1' }
  })
  on('tool.offer', (_, e) => ({ isOffered: setup.hidden?.includes(e.tool) !== true }))
  on('fs.read', (_, e) => {
    const list = seen.kept.get(listAt(e.path))
    const text = list === undefined ? setup.disk?.[e.path] : typeof list === 'string' ? list : JSON.stringify(list)
    return text === undefined ? { deny: 'ENOENT' } : answer(text)
  })
  on('prompt.context', (_, e) => ({ blocks: e.blocks }))
  on('classic.InstructionsLoaded', () => ({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.log', (_, e) => {
    seen.notices.push(e.text)
    return answer(undefined)
  })
  on('ui.status', (_, e) => {
    seen.status.push(e.text)
    return answer(undefined)
  })
  on('tool.register', (_, e) => {
    if (setup.registerFails === true || setup.registerFails === e.name) return { deny: 'no tools here' }
    seen.registered.push(e.name)
    return answer({ tool: `mcp__4oban__${e.name}` })
  })
  on('turn.step', async function* (_, e) {
    const reply = replies.shift() ?? says('Nothing more.')
    let isRead = false
    try {
      for (const chunk of reply.chunks) {
        seen.written.push(chunk)
        yield chunk
      }
      isRead = true
    } finally {
      if (!isRead) seen.stopped.push(e.turnId)
      if (!isRead && reply.failsToStop !== undefined) throw new Error(reply.failsToStop)
    }
    await reply.waits
    if (reply.fails !== undefined) throw new Error(reply.fails)
    const toolUses = reply.chunks.flatMap(c => (c.kind === 'tool' ? [{ name: c.name, input: {} }] : []))
    const text = reply.chunks.flatMap(c => (c.kind === 'text' ? [c.text] : [])).join('')
    const stopReason = toolUses.length > 0 ? ('tool_use' as const) : ('end_turn' as const)
    return { turnId: e.turnId, index: e.index, answer: text, toolUses, stopReason, usage: USAGE }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('process.run', (_, e) => {
    const isLog = e.argv[0] === 'sh' && e.argv.includes('/home/t/.claude/4oban')
    const done = { stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    if (isLog && setup.isCut?.() === true) return { deny: '4oban: $.process.run(sh) aborted' }
    if (isLog) {
      if (setup.logFails !== true) seen.entries.push(...(e.init?.stdin ?? '').trimEnd().split('\n').map(line => JSON.parse(line)))
      return answer({ ...done, stdout: '', exitCode: setup.logFails === true ? 1 : 0, stderr: setup.logFails === true ? 'disk full' : '' })
    }
    if (e.argv[3] === 'ignored') {
      const isIgnored = setup.ignored?.(e.argv[4] ?? '') ?? false
      return answer({ ...done, stdout: '', exitCode: typeof isIgnored === 'string' ? 128 : isIgnored ? 0 : 1, stderr: typeof isIgnored === 'string' ? isIgnored : '' })
    }
    if (e.argv[3] === 'folder') {
      const [path = '', ...known] = e.argv.slice(4)
      const at = setup.folder?.(path)
      if (typeof at === 'string') return answer({ ...done, stdout: '', exitCode: 128, stderr: at })
      const lines = at === undefined ? [] : known.includes(at.root) ? [at.root] : [at.root, at.isLinked === true ? 'yes' : 'no', at.status]
      return answer({ ...done, stdout: lines.join('\n'), exitCode: at === undefined ? 128 : 0, stderr: at === undefined ? 'fatal: not a git repository' : '' })
    }
    if (e.argv[3] === 'state') {
      const state = setup.repo?.() ?? ''
      return answer({ ...done, ...(typeof state === 'string' ? { stdout: state, exitCode: 0 } : { stdout: '', exitCode: 128, stderr: state.fails }) })
    }
    seen.probes.push(e.argv)
    if (setup.probe === 'throws') return { deny: 'no such program' }
    return answer({ ...done, stdout: setup.probe?.stdout ?? '', exitCode: setup.probe?.exitCode ?? 0 })
  })
  on('prompt.submit', (_, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    if (setup.toolFails === true) return { isError: true, result: 'it failed', text: e.tool === 'Bash' ? 'Exit code 1\nit failed' : 'it failed' }
    const outcome = setup.outcome?.(e.tool, e.tool === 'Bash' ? e.command : e.tool === 'Write' ? e.file_path : '')
    if (outcome !== undefined) return outcome
    seen.ran.push(e.tool)
    return e.tool === 'Write'
      ? { result: { type: 'create', filePath: e.file_path, content: e.content, structuredPatch: [], originalFile: null } }
      : { result: setup.results?.[e.tool] ?? 'ran', ...(e.tool === 'Bash' && /^(ls|cat|git status)\b/.test(e.command) ? { isReadOnly: true as const } : {}) }
  })
  return seen
}

/** Starts the session, which is when the plugin can declare its tools. */
export const start = ($: Engine) => $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })

export const request = (extra: Partial<TurnStepInput> = {}): TurnStepInput => ({ turnId: 'turn-1', index: 0, model: 'm', messageCount: 1, ...extra })

export const textOf = (chunks: ReadonlyArray<TurnStepChunk>): string => chunks.flatMap(c => (c.kind === 'text' ? [c.text] : [])).join('')

/** Reads one reply to its end. */
export const read = async (stream: AsyncIterable<TurnStepChunk> & AsyncIterator<TurnStepChunk, TurnStepResult>) => {
  const chunks: TurnStepChunk[] = []
  let step = await stream.next()
  while (step.done !== true) {
    chunks.push(step.value)
    step = await stream.next()
  }
  return { chunks, result: step.value }
}

export type Call = { readonly tool: string; readonly input: Readonly<Record<string, unknown>>; readonly told: string; readonly denied: string; readonly result?: unknown }

export type Played = {
  /** The text of each step as the user saw it, steps without text left out. */
  readonly shown: ReadonlyArray<string>
  readonly calls: ReadonlyArray<Call>
}

/** What the agent answers in the gate's tool. */
export type Claim = { readonly order?: string; readonly plan?: string; readonly change?: string }

/** Calls the gate's tool as the agent does, and gives what it read. */
export const claim = async ($: Engine, input: Claim, agentId?: string): Promise<string> => {
  const done = await $.tool.call({ tool: GATE, ...input, ...(agentId === undefined ? {} : { agentId }) })
  return String(done.result)
}

/** The tools the replies of the tests call, by the one argument that matters. */
const run = ($: Engine, name: string, input: Readonly<Record<string, unknown>>) => {
  const [first] = Object.values(input).map(String)
  return name === 'Read'
    ? $.tool.call({ tool: 'Read', file_path: first ?? '/a.ts' })
    : name === 'Write'
      ? $.tool.call({ tool: 'Write', file_path: first ?? '', content: 'x' })
      : name === 'Bash'
        ? $.tool.call({ tool: 'Bash', command: first ?? '' })
        : name === 'Agent'
          ? $.tool.call({ tool: 'Agent', description: first ?? '', prompt: 'p' })
          : Array.isArray(input['questions'])
            ? $.tool.call({ tool: 'AskUserQuestion', questions: input['questions'] })
            : Array.isArray(input['disputes'])
              ? $.tool.call({ tool: CHECK, disputes: input['disputes'] })
              : $.tool.call({ tool: CHECK, draft: first ?? '' })
}

/** What a refused or failed call answered; undefined when it ran. */
export const refusal = (r: { readonly deny?: string | undefined; readonly isError?: boolean | undefined; readonly text?: string | undefined }): string | undefined =>
  r.deny ?? (r.isError === true ? String(r.text) : undefined)

/** Puts instruction files into the session's context, as the engine does at its start. */
export const instruct = ($: Engine, files: ReadonlyArray<string> | Readonly<Record<string, string>>) =>
  $.prompt.context({
    blocks: [],
    instructionFiles: (Array.isArray(files) ? files.map((path: string) => [path, 'x'] as const) : Object.entries(files)).map(([path, content]) => ({
      path,
      kind: path.endsWith('/MEMORY.md') ? ('memory' as const) : path.startsWith('/work/') ? ('project' as const) : ('user' as const),
      content,
    })),
  })

/** A message the user typed. */
export const human = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })

/** Whether the engine runs a call the model did not write itself: it refuses one of a tool that is on no list. */
const isOffered = async ($: Engine, tool: string): Promise<boolean> => {
  const ask = { tool, provider: { plugin: '4oban', tier: 'user' } } as const
  return (await $.tool.offer({ ...ask, for: 'list' })).isOffered && (await $.tool.offer({ ...ask, for: 'call' })).isOffered
}

const callTool = async ($: Engine, chunks: ReadonlyArray<TurnStepChunk>): Promise<ReadonlyArray<Call>> => {
  const tool = chunks.find(c => c.kind === 'tool')
  if (tool?.kind !== 'tool') return []
  const input: Readonly<Record<string, unknown>> = JSON.parse(chunks.flatMap(c => (c.kind === 'input' ? [c.json] : [])).join(''))
  if (!(await isOffered($, tool.name))) return [{ tool: tool.name, input, told: '', denied: `No such tool available: ${tool.name}` }]
  const done = await run($, tool.name, input)
  return [{ tool: tool.name, input, told: (done.context ?? []).join('\n'), denied: refusal(done) ?? '', result: done.result }]
}

/** Runs a turn as the engine does: a request, its tool call, the next request, up to `steps` or the model's end. */
export const play = async ($: Engine, { turnId = 'turn-1', steps = 9, index = 0 } = {}): Promise<Played> => {
  const { chunks, result } = await read($.turn.step(request({ turnId, index })))
  const own = { shown: [textOf(chunks)].filter(Boolean), calls: await callTool($, chunks) }
  const isOver = result.stopReason !== 'tool_use'
  if (isOver) await $.turn.complete({ turnId, reason: 'answer', answer: textOf(chunks), durationMs: 1, isAborted: false })
  const rest = isOver || steps === 1 ? { shown: [], calls: [] } : await play($, { turnId, steps: steps - 1, index: index + 1 })
  return { shown: [...own.shown, ...rest.shown], calls: [...own.calls, ...rest.calls] }
}

/** Ends the turn as Esc does. */
export const interrupt = ($: Engine, turnId = 'turn-1') => $.turn.complete({ turnId, reason: 'aborted', answer: '', durationMs: 1, isAborted: true })

/** A reply the model has not finished, and the way to finish it. */
export const paused = (reply: Reply) => {
  const gate: { open: () => void } = { open: () => undefined }
  return { reply: { ...reply, waits: new Promise<void>(resolve => (gate.open = resolve)) }, finish: () => gate.open() }
}

/** The first `n` pieces of a reply that is still coming. */
export const first = async (n: number, stream: AsyncIterator<TurnStepChunk>): Promise<ReadonlyArray<TurnStepChunk>> => {
  const step = n === 0 ? undefined : await stream.next()
  return step === undefined || step.done === true ? [] : [step.value, ...(await first(n - 1, stream))]
}
