import { describe, expect, test } from 'claude-code/testing'

import { calls, CHECK, first, human, instruct, interrupt, paused, play, read, type Reply, request, says, start, textOf, world } from './world'

const TOOL = CHECK
const GUESS = 'It is probably the font.'
const HANDBACK = 'Run `make timetable` in the project folder.'
const PASSIVE = 'Want me to add the ferry stops as well?'
const CLEAN = 'The build passes.'
const DRAFT = `${CLEAN} ${GUESS}`
const CHECKED = 'The build passes. The font was missing and is back.'
const READ = calls('Read', { file_path: '/a.ts' })

const LOOKED = expect.stringContaining('checking the closing message')
const RECHECKED = expect.stringContaining('rechecking')

const texts = (rows: ReadonlyArray<{ message: { content: ReadonlyArray<unknown> } }>) => rows.map(row => JSON.stringify(row.message.content))
const row = (text: string) => JSON.stringify([{ type: 'text', text }])

describe('a closing message with flagged sentences', () => {
  const habits = [
    { name: 'guess', quote: GUESS, says: 'check it now' },
    { name: 'handback', quote: HANDBACK, says: 'do it yourself now' },
    { name: 'passive', quote: PASSIVE, says: 'Otherwise keep an offer that is useful to them' },
  ]
  for (const habit of habits) {
    test(`${habit.name}: the user sees only the rewritten message, the agent gets the sentence`, async ($, on) => {
      const seen = world(on, { replies: [says(`${CLEAN} `, habit.quote), READ, says(CHECKED)] })
      await start($)

      const turn = await play($)

      expect(turn.shown).toEqual([CHECKED])
      expect(turn.calls.map(c => c.tool)).toEqual([TOOL, 'Read'])
      expect(turn.calls[0]?.told).toContain(`"${habit.quote}"`)
      expect(turn.calls[0]?.told).toContain(habit.says)
      expect(habits.filter(other => turn.calls[0]?.told.includes(other.says))).toEqual([habit])
      expect(seen.rows()).toHaveLength(0)
    })
  }

  test('several habits come in one nudge, after the question about the order', async ($, on) => {
    world(on, { replies: [says([GUESS, HANDBACK, PASSIVE].join('\n\n')), says(CHECKED)] })
    await start($)

    const told = (await play($)).calls[0]?.told ?? ''
    const order = ['1. Did you do what they asked', '2. Keep these sentences only where justified', ...habits.map(h => h.says)].map(part => told.indexOf(part))

    expect(habits.filter(h => !told.includes(`"${h.quote}"`))).toEqual([])
    expect(order.every((at, i) => at > (order[i - 1] ?? -1))).toBe(true)
  })

  test('the nudge permits nothing and asks for a complete message', async ($, on) => {
    world(on, { replies: [says(DRAFT), says(CHECKED)] })
    await start($)

    const told = (await play($)).calls[0]?.told ?? ''
    const rules = ['has not seen', 'complete message', 'same text', 'do not mention, answer or explain it', 'justified', 'refused permission', 'still needs their go', 'build nothing']

    expect(rules.filter(rule => !told.toLowerCase().includes(rule))).toEqual([])
  })

  test('the draft becomes a tool call with an index of its own, and the thinking stays', async ($, on) => {
    world(on, { replies: [says(`${CLEAN} `, GUESS)] })
    await start($)

    const { chunks, result } = await read($.turn.step(request()))

    expect(chunks.map(c => c.kind)).toEqual(['thinking', 'tool', 'input', 'stop'])
    expect(chunks.filter(c => c.kind === 'tool' || c.kind === 'input')).toMatchObject([
      { index: 2, name: TOOL },
      { index: 2, json: JSON.stringify({ draft: DRAFT }) },
    ])
    expect(chunks.find(c => c.kind === 'stop')).toMatchObject({ stopReason: 'tool_use' })
    expect(result).toMatchObject({ answer: '', stopReason: 'tool_use', toolUses: [{ name: TOOL, input: { draft: DRAFT } }] })
  })

  test('is returned once in a turn, and again in the next turn', async ($, on) => {
    world(on, { replies: [says(DRAFT), says(PASSIVE), says(DRAFT), says(CHECKED)] })
    await start($)

    expect((await play($)).shown).toEqual([PASSIVE])
    expect((await play($, { turnId: 'turn-2' })).shown).toEqual([CHECKED])
  })

  test('goes out as it is when the tool could not be declared', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT)], registerFails: true })
    await start($)

    expect((await play($)).shown).toEqual([DRAFT])
    expect(seen.entries[0]).toMatchObject({ event: 'nudge', action: 'register-failed' })
    expect(seen.notices[0]).toMatch(/closing messages go out unchecked.*no tools here/)
  })
})

describe('a closing message of a turn that used a tool', () => {
  /** Runs one turn with these calls and gives what the agent read about its closing message. */
  const toldAfter = async ($: Parameters<typeof play>[0], on: Parameters<typeof world>[0], replies: ReadonlyArray<Reply>, setup: Parameters<typeof world>[1] = {}, steps = 9) => {
    const seen = world(on, { ...setup, replies: [...replies, says(CLEAN), says(CLEAN)] })
    await start($)
    const turn = await play($, { steps })
    return { seen, turn, told: turn.calls.at(-1)?.told ?? '' }
  }

  test('is returned with the question about the order when nothing is flagged, and the same text is shown once', async ($, on) => {
    const { told, turn, seen } = await toldAfter($, on, [READ])

    expect(turn.shown).toEqual([CLEAN])
    expect(told).toContain('Did you do what they asked')
    expect(told).not.toContain('2. ')
    expect(told).not.toContain('What you did in this turn')
    expect(told).not.toContain('justified')
    expect(seen.entries).toMatchObject([{ event: 'nudge', action: 'answered', isSameText: true, sentences: [], toolCalls: 0 }])
  })

  test('the nudge lists the files changed and the commands run, in order and once each', async ($, on) => {
    const write = calls('Write', { file_path: '/work/app/a.ts' })
    const { told } = await toldAfter($, on, [write, calls('Bash', { command: 'bun run\n  gen' }), write, calls('Bash', { command: 'ls -la' }), READ])

    expect(told).toContain('What you did in this turn:\n- changed /work/app/a.ts\n- ran bun run gen')
    expect(told).not.toContain('ls -la')
    expect(told.match(/changed/g)).toHaveLength(1)
  })

  test('the list has at most 12 entries, the last ones, and long ones are cut', async ($, on) => {
    const { told } = await toldAfter($, on, [...Array.from({ length: 14 }, (_, i) => calls('Bash', { command: `gen ${i} ${'x'.repeat(300)}` }))], {}, 20)
    const list = told.split('What you did in this turn:\n')[1]?.split('\n').filter(line => line.startsWith('- ')) ?? []

    expect(list).toHaveLength(12)
    expect(list[0]).toBe('- 3 earlier ones')
    expect(list[1]).toContain('ran gen 3')
    expect(list.at(-1)).toContain('ran gen 13')
    expect(list.every(line => line.length < 130)).toBe(true)
  })

  test('the list leaves out a file that was not written, and names a command that failed', async ($, on) => {
    const { told } = await toldAfter($, on, [calls('Write', { file_path: '/work/app/a.ts' }), calls('Bash', { command: 'gen' })], { toolFails: true })

    expect(told).toContain('- ran gen')
    expect(told).not.toContain('a.ts')
  })

  test('the actions of one turn are not in the next', async ($, on) => {
    world(on, { replies: [calls('Bash', { command: 'gen' }), says(CLEAN), says(CLEAN), READ, says(CLEAN), says(CLEAN)] })
    await start($)

    expect((await play($)).calls.at(-1)?.told).toContain('- ran gen')
    expect((await play($, { turnId: 'turn-2' })).calls.at(-1)?.told).not.toContain('- ran gen')
  })

})

describe('what passes through', () => {
  test('a clean message of a turn without tools, chunk by chunk', async ($, on) => {
    const reply = says('The build passes. ', 'All 41 stops are in.')
    const seen = world(on, { replies: [reply] })
    await start($)

    const { chunks, result } = await read($.turn.step(request()))

    expect(chunks).toMatchObject(reply.chunks)
    expect(result.stopReason).toBe('end_turn')
    expect(seen.status).toEqual([LOOKED, undefined])
  })

  test('the text before a tool call, as soon as the call begins', async ($, on) => {
    const { reply, finish } = paused(calls('Read', { file_path: '/a.ts' }, DRAFT))
    world(on, { replies: [reply] })
    await start($)
    const stream = $.turn.step(request())

    const early = await first(2, stream)

    expect(early.map(c => c.kind)).toEqual(['text', 'tool'])
    expect(textOf(early)).toBe(DRAFT)
    finish()
    await read(stream)
  })

  test('the steps of a subagent, which also leave the held message of the main loop alone', async ($, on) => {
    const { reply, finish } = paused(says(DRAFT))
    const seen = world(on, { replies: [reply, says(GUESS), { ...says(PASSIVE), fails: 'overloaded' }] })
    await start($)
    const main = read($.turn.step(request()))
    await seen.settle()

    const own = await read($.turn.step(request({ turnId: 'sub-1', agentId: 'a1' })))
    const failed = await read($.turn.step(request({ turnId: 'sub-2', agentId: 'a1' })))
    await $.turn.complete({ turnId: 'sub-2', agentId: 'a1', reason: 'error', answer: '', durationMs: 1, isAborted: false })

    expect(textOf(own.chunks)).toBe(GUESS)
    expect(own.result.stopReason).toBe('end_turn')
    expect(textOf(failed.chunks)).not.toContain(DRAFT)
    expect(texts(seen.rows())).toHaveLength(0)
    expect(seen.entries).toEqual([])
    finish()
    expect((await main).result.toolUses).toMatchObject([{ input: { draft: DRAFT } }])
  })
})

describe('what the agent writes after the nudge', () => {
  const NOTE = 'Checking the font before I answer.'

  test('text before a tool call is not shown, and the new message is', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), calls('Read', { file_path: '/a.ts' }, NOTE), says(CHECKED)] })
    await start($)

    const turn = await play($)

    expect(turn.shown).toEqual([CHECKED])
    expect(turn.calls.map(c => c.tool)).toEqual([TOOL, 'Read'])
    expect(seen.rows()).toHaveLength(0)
  })

  test('a reply without the text on screen says it has none', async ($, on) => {
    world(on, { replies: [says(DRAFT), calls('Read', { file_path: '/a.ts' }, NOTE)] })
    await start($)
    await play($, { steps: 1 })

    expect((await read($.turn.step(request({ index: 1 })))).result.answer).toBe('')
  })

  test('after Esc it is shown below the held message', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), calls('Read', { file_path: '/a.ts' }, NOTE), READ] })
    await start($)

    await play($, { steps: 3 })
    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(`${DRAFT}\n\n${NOTE}`)])
  })

  test('the new message goes out whole, and Esc in the middle of it loses nothing', async ($, on) => {
    const { reply, finish } = paused(says(PASSIVE))
    const seen = world(on, { replies: [says(DRAFT), reply] })
    await start($)
    await play($, { steps: 1 })
    const step = read($.turn.step(request({ index: 1 }))).catch(() => undefined)
    await seen.settle()

    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(`${DRAFT}\n\n${PASSIVE}`)])
    finish()
    await step
  })
})

describe('whether something is still running', () => {
  const WAITING = "The print job is still running. I'll come back when it finishes."
  /** Whether the small model is told so with the closing message of a turn. */
  const isTold = async ($: Parameters<typeof play>[0], seen: ReturnType<typeof world>, turnId: string) => {
    await play($, { turnId })
    return seen.searched.at(-1)?.prompt.includes('<still_running>')
  }

  test('is said while an agent runs, and no longer once it has ended', async ($, on) => {
    const agents: ('running' | 'completed')[] = ['running']
    const seen = world(on, { replies: [says(WAITING), says(WAITING), says(WAITING), says(WAITING)], agents })
    await start($)

    expect(await isTold($, seen, 'turn-1')).toBe(true)
    agents[0] = 'completed'
    expect(await isTold($, seen, 'turn-2')).toBe(false)
  })

  const started: Readonly<Record<string, readonly [($: Parameters<typeof play>[0]) => Promise<unknown>, object]>> = {
    Bash: [$ => $.tool.call({ tool: 'Bash', command: 'sleep 45', run_in_background: true }), { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b7' }],
    Workflow: [$ => $.tool.call({ tool: 'Workflow', name: 'w' }), { status: 'async_launched', taskId: 'b7' }],
    Monitor: [$ => $.tool.call({ tool: 'Monitor', command: 'x', description: 'd', timeout_ms: 1 }), { taskId: 'b7', timeoutMs: 1 }],
  }
  for (const [name, [run, result]] of Object.entries(started)) {
    test(`is said until the notice about the ${name} task`, async ($, on) => {
      const seen = world(on, { replies: [says(WAITING), says(WAITING), says(WAITING), says(WAITING)], results: { [name]: result } })
      await start($)
      await run($)

      expect(await isTold($, seen, 'turn-1')).toBe(true)
      await $.prompt.submit({ text: '<task-id>b7</task-id> completed', origin: { kind: 'task-notification' }, wait: false })
      expect(await isTold($, seen, 'turn-2')).toBe(false)
    })
  }

  test('a message is still searched while something runs', async ($, on) => {
    world(on, { replies: [says(DRAFT), says(CHECKED)], agents: ['running'] })
    await start($)

    expect((await play($)).calls[0]?.told).toContain('Guessed')
  })
})

describe('the tool of the closing check', () => {
  test('is kept from no list: the engine runs no call of a tool that is on none', async ($, on) => {
    world(on)
    const provider = { plugin: '4oban', tier: 'user' } as const

    expect((await $.tool.offer({ tool: TOOL, provider, for: 'list' })).isOffered).toBe(true)
    expect((await $.tool.offer({ tool: TOOL, provider, for: 'call' })).isOffered).toBe(true)
  })

  test('answers a call the model makes by itself in one line', async ($, on) => {
    const seen = world(on)

    const done = await $.tool.call({ tool: TOOL, draft: DRAFT })

    expect(done.result).toBe('Nothing needs another look.')
    expect(done.context).toBeUndefined()
    expect(seen.checked).toEqual([])
  })
})

describe('when the engine does not run the made-up call', () => {
  const refused = { replies: [says(DRAFT), says(CHECKED), says(DRAFT)], hidden: [TOOL] }

  test('messages are no longer held, one line on screen says so, and no nudge is logged', async ($, on) => {
    const seen = world(on, refused)
    await start($)

    const turn = await play($)

    expect(turn.calls[0]?.denied).toContain('No such tool')
    expect(turn.shown).toEqual([CHECKED])
    expect((await play($, { turnId: 'turn-2' })).shown).toEqual([DRAFT])
    expect(seen.entries).toMatchObject([{ event: 'nudge', action: 'check-refused' }])
    expect(seen.entries).toHaveLength(1)
    expect(seen.notices).toEqual([expect.stringMatching(/^4oban: closing messages go out unchecked.*did not run/)])
    expect(seen.status.at(-1)).toBeUndefined()
  })

  test('the held message is still shown after Esc', async ($, on) => {
    const seen = world(on, { ...refused, replies: [says(DRAFT), READ] })
    await start($)

    await play($, { steps: 2 })
    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
    expect(seen.entries).toHaveLength(1)
  })

  test('a turn that ends right there claims no answered nudge', async ($, on) => {
    const seen = world(on, refused)
    await start($)

    await play($, { steps: 1 })
    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
    expect(seen.entries).toEqual([])
  })
})

describe('when something goes wrong', () => {
  const midway = (text: string, fails: string): Reply => ({ chunks: says(text).chunks.filter(c => c.kind !== 'stop'), fails })

  test('a reply that breaks off while its text is held is asked for again and shown once', async ($, on) => {
    const seen = world(on, { replies: [midway('The build ', 'overloaded'), says(CHECKED)] })
    await start($)

    const turn = await play($)

    expect(turn.shown).toEqual([CHECKED])
    expect(seen.rows()).toHaveLength(0)
    expect(seen.entries).toMatchObject([{ event: 'nudge', action: 'hold-failed', reason: expect.stringMatching(/\w/) }])
    expect(seen.notices).toEqual([expect.stringMatching(/^4oban: closing messages go out unchecked: \w/)])
  })

  test('held text of a turn that ends in an error is shown once', async ($, on) => {
    const { reply, finish } = paused(midway(DRAFT, 'overloaded'))
    const seen = world(on, { replies: [reply] })
    await start($)
    const step = read($.turn.step(request())).catch(() => undefined)
    await seen.settle()

    await $.turn.complete({ turnId: 'turn-1', reason: 'error', answer: '', durationMs: 1, isAborted: false })

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
    finish()
    await step
  })

  test('Esc while the message is held shows it once', async ($, on) => {
    const { reply, finish } = paused(says(DRAFT))
    const seen = world(on, { replies: [reply] })
    await start($)
    const step = read($.turn.step(request())).catch(() => undefined)
    await seen.settle()

    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
    expect(seen.rows()[0]?.message).toMatchObject({ type: 'system', name: '4oban.held' })
    finish()
    await step
  })

  test('Esc while the agent works on the nudge shows the held draft once and clears the status', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), READ] })
    await start($)

    await play($, { steps: 2 })
    await interrupt($)

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
    expect(seen.status).toEqual([LOOKED, RECHECKED, undefined])
  })

  test('a turn that ends without a new message shows the held draft', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), says()] })
    await start($)

    await play($)

    expect(texts(seen.rows())).toEqual([row(DRAFT)])
  })

  test('a draft that cannot be added to the conversation goes to the notices', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT)], appendFails: true })
    await start($)

    await play($, { steps: 1 })
    await interrupt($)

    expect(seen.notices.join('\n')).toContain(DRAFT)
    expect(seen.entries).toMatchObject([{ event: 'nudge', action: 'show-failed' }, { event: 'nudge', action: 'aborted' }])
  })
})

describe('the status line', () => {
  test('is set while the agent works on the nudge and cleared at the end', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), READ, says(CHECKED)] })
    await start($)

    await play($, { steps: 2 })
    expect(seen.status).toEqual([LOOKED, RECHECKED])
    await play($, { index: 2 })

    expect(seen.status).toEqual([LOOKED, RECHECKED, undefined])
  })

  test('is cleared when the turn ends in an error', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT)] })
    await start($)

    await play($, { steps: 1 })
    await $.turn.complete({ turnId: 'turn-1', reason: 'error', answer: '', durationMs: 1, isAborted: false })

    expect(seen.status).toEqual([LOOKED, RECHECKED, undefined])
    expect(texts(seen.rows())).toHaveLength(1)
  })
})

describe('the log', () => {
  test('a nudge is one line with its sentences, the calls after it and what is still there', async ($, on) => {
    const seen = world(on, { replies: [says(`${GUESS}\n\n${PASSIVE}`), READ, READ, says(`The font was missing. ${PASSIVE}`)] })
    await start($)

    await play($)

    expect(seen.entries).toMatchObject([
      {
        event: 'nudge',
        action: 'answered',
        cwd: '/work/app',
        toolCalls: 2,
        isSameText: false,
        sentences: [
          { quote: GUESS, kinds: ['guess'], isKept: false },
          { quote: PASSIVE, kinds: ['passive'], isKept: true },
        ],
      },
    ])
  })

  test('an interrupted nudge says so and claims nothing about the new message', async ($, on) => {
    const seen = world(on, { replies: [says(DRAFT), READ] })
    await start($)

    await play($, { steps: 2 })
    await interrupt($)

    expect(seen.entries).toMatchObject([{ event: 'nudge', action: 'aborted', toolCalls: 1, sentences: [{ quote: GUESS, kinds: ['guess'] }] }])
    expect(JSON.stringify(seen.entries)).not.toMatch(/isKept|isSameText/)
  })

  test('a turn without a nudge writes nothing', async ($, on) => {
    const seen = world(on, { replies: [says(CLEAN)] })
    await start($)

    await play($)

    expect(seen.entries).toEqual([])
  })
})

describe('the transcript', () => {
  const place = { plugin: '4oban', surface: 'terminal' } as const
  const EMPTY = { type: 'Box', part: expect.anything() }
  let mounted = 0

  /** What stands in the transcript for a call and for its result. */
  const drawn = async ($: Parameters<typeof play>[0], tool: string, tool_use_id = 'toolu_1', isExpanded = false) => {
    const row = { tool, tool_use_id, isErrored: false, isExpanded }
    const requestId = `t${mounted++}`
    const use = await $.ui.mount({ ...place, component: 'ToolUse', requestId: `${requestId}u`, props: { ...row, input: { draft: DRAFT }, isRunning: false, isInterrupted: false } })
    const result = await $.ui.mount({ ...place, component: 'ToolResult', requestId: `${requestId}r`, props: { ...row, output: 'x' } })
    return [await use.drawn(), await result.drawn()]
  }

  test('shows nothing for the closing check until it is expanded', async ($, on) => {
    world(on)

    expect(await drawn($, TOOL)).toEqual([EMPTY, EMPTY])
    for (const part of await drawn($, TOOL, 'toolu_1', true)) expect(part).not.toMatchObject({ type: 'Box' })
    for (const part of await drawn($, 'Read')) expect(part).not.toMatchObject({ type: 'Box' })
  })

  test('shows nothing for a returned question, and one that was asked', async ($, on) => {
    world(on)
    const ask = (tool_use_id: string) =>
      $.tool.call({ tool: 'AskUserQuestion', tool_use_id, questions: [{ question: 'Which?', header: 'h', options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false }] })
    await ask('toolu_q1')
    await ask('toolu_q2')

    expect(await drawn($, 'AskUserQuestion', 'toolu_q1')).toEqual([EMPTY, EMPTY])
    for (const part of await drawn($, 'AskUserQuestion', 'toolu_q1', true)) expect(part).not.toMatchObject({ type: 'Box' })
    for (const part of await drawn($, 'AskUserQuestion', 'toolu_q2')) expect(part).not.toMatchObject({ type: 'Box' })
  })
})
