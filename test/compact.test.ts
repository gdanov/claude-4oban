import type { AgentInfo } from 'claude-code'
import { describe, type Engine, expect, test } from 'claude-code/testing'

import { COMPACT_NOT_NOW, COMPACT_NOT_YOURS, COMPACT_NOTED, COMPACT_NOTED_LAST } from '../hooks/texts'
import { calls, COMPACT, human, idle, instruct, interrupt, play, says, type Seen, type Setup, start, SUMMARY, world } from './world'

const EDIT = calls('Write', { file_path: '/work/app/door.ts' })
const COMMIT = calls('Bash', { command: 'git commit -m "Add the door"' })
const TESTS = calls('Bash', { command: 'bun test' })
const DONE = says('The door is in.')
const KEEP = 'The door is 90 cm wide.'
const NEXT = 'Build the frame.'

/** A session so large that a compaction is earned back at once. */
const LARGE: Setup = { model: 'claude-opus-5-6', size: () => 100_000, stash: { compaction: { after: 1000, fresh: 500, summary: 100 } } }

const ADVICE = 'speaks for compacting'
const advice = (turn: Awaited<ReturnType<typeof play>>) => turn.calls.map(c => c.told).filter(told => told.includes(ADVICE))
const stages = (seen: Seen, action: string) => seen.stages.filter(e => e['action'] === action)

const bash = async ($: Engine, command: string, agentId?: string) =>
  ((await $.tool.call({ tool: 'Bash', command, ...(agentId === undefined ? {} : { agentId }) })).context ?? []).filter(told => told.includes(ADVICE))
const write = ($: Engine, file_path = '/work/app/door.ts', agentId?: string) => $.tool.call({ tool: 'Write', file_path, content: 'x', ...(agentId === undefined ? {} : { agentId }) })
const compact = ($: Engine, input: { readonly keep?: string; readonly next?: string } = { keep: KEEP, next: NEXT }, agentId?: string) =>
  $.tool.call({ tool: COMPACT, ...input, ...(agentId === undefined ? {} : { agentId }) })

/** A session with a request behind it, in which the agent has changed a file. */
const working = async ($: Engine) => {
  await start($)
  await human($, 'build a door')
  await play($, { steps: 1 })
}

const FILE = '/home/t/.claude/rules/doors.md'
const RULE = 'Never throw away what somebody else has written on it.'
const DEMANDS = [{ quote: RULE, step: 'changing a door', broken: 'text lost', except: '' }]
const LOST = { demand: 1, action: 'Write: door.ts', why: 'The name is gone.', repair: 'Write the name on it again.', ask: false }
const LOGGED = (isBroken: boolean) => JSON.stringify({ event: 'session', action: 'turn', isBroken, requests: 4 })

describe('a step of the work that is over', () => {
  test('tells the agent that the next one may not fit, when less room is left than it took', async ($, on) => {
    const seen: Seen = world(on, { replies: [EDIT, COMMIT, DONE], size: () => 10_000 * (1 + seen.ran.length), limit: 35_000 })
    await start($)

    const told = advice(await play($))

    expect(told).toHaveLength(1)
    expect(told[0]).toContain('5K tokens are left')
    expect(told[0]).toContain('the last step took 10K')
    expect(told[0]).toContain(COMPACT)
    expect(stages(seen, 'advised')).toMatchObject([{ reasons: ['room'], size: 30_000, left: 5000, last: 10_000 }])
  })

  test('tells the agent from how many requests on a compaction pays, once the session has made as many', async ($, on) => {
    const seen = world(on, { ...LARGE, replies: [EDIT, COMMIT, DONE] })
    await start($)

    const told = advice(await play($))

    expect(told).toHaveLength(1)
    expect(told[0]).toContain('about 2 more requests')
    expect(stages(seen, 'advised')).toMatchObject([{ reasons: ['cost'], breakEven: 2 }])
  })

  test('says nothing of the cost when the session is shorter than what it takes', async ($, on) => {
    world(on, { ...LARGE, replies: [EDIT, COMMIT, DONE], stash: { compaction: { after: 90_000, fresh: 500, summary: 100 } } })
    await start($)

    expect(advice(await play($))).toEqual([])
  })

  test('says nothing of the cost when the prices of the model or an earlier compaction are not known', async ($, on) => {
    const state = { model: 'claude-opus-5-6' }
    world(on, { ...LARGE, ...state, stash: {}, replies: [EDIT, COMMIT, DONE] })
    await start($)

    expect(advice(await play($))).toEqual([])
  })

  test('tells the agent that it has begun to break rules', async ($, on) => {
    const checks = [[], [LOST], [], [LOST], []]
    const build = [EDIT, DONE, DONE]
    const seen = world(on, { lists: () => DEMANDS, checks, replies: [...build, ...build, ...build, EDIT, COMMIT, DONE, DONE] })
    await start($)
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')
    const early = [await play($, { turnId: 't1' }), await play($, { turnId: 't2' }), await play($, { turnId: 't3' })]

    const told = advice(await play($, { turnId: 't4' }))

    expect(early.flatMap(advice)).toEqual([])
    expect(stages(seen, 'turn').map(e => e['isBroken'])).toEqual([false, true, true, false])
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('begun to break')
    expect(stages(seen, 'advised')).toMatchObject([{ reasons: ['rules'] }])
  })

  test('says nothing when nothing speaks for compacting', async ($, on) => {
    const seen = world(on, { replies: [EDIT, COMMIT, DONE] })
    await start($)

    expect(advice(await play($))).toEqual([])
    expect(stages(seen, 'advised')).toEqual([])
  })
})

describe('the rules the log tells of', () => {
  const given = (turns: ReadonlyArray<string>): Setup => ({ log: `${turns.join('\n')}\n`, replies: [EDIT] })
  const [clean, broken] = [LOGGED(false), LOGGED(true)]
  const compaction = JSON.stringify({ event: 'session', action: 'compacted', requests: 4 })
  const cases: ReadonlyArray<readonly [name: string, turns: ReadonlyArray<string>, count: number]> = [
    ['count after a resume when the last two turns broke some and most before did not', [clean, broken, clean, broken, broken], 1],
    ['do not count when one turn broke some', [clean, clean, broken], 0],
    ['do not count when a clean turn came between', [clean, broken, clean, broken], 0],
    ['do not count when they were broken from the start', [broken, broken, broken, broken], 0],
    ['do not count when there was no turn before', [broken, broken], 0],
    ['do not count when the conversation was compacted since', [clean, broken, broken, compaction], 0],
  ]
  cases.map(([name, turns, count]) =>
    test(name, async ($, on) => {
      world(on, given(turns))
      await working($)

      expect(await bash($, 'git commit -m x')).toHaveLength(count)
    }),
  )
})

describe('a step is over', () => {
  const ends: ReadonlyArray<readonly [name: string, command: string, count: number]> = [
    ['with a commit', 'git add -A && git commit -m x', 1],
    ['with a push', 'git push', 1],
    ['with a pull request', 'gh pr create --fill', 1],
    ['with a pull request of a bot', 'clanky-gh pr create --fill', 1],
    ['with a run of all tests that passed', 'bun test', 1],
    ['but not with some of the tests', 'bun test door.test.ts', 0],
    ['but not with a look at the changes', 'git diff', 0],
  ]
  ends.map(([name, command, count]) =>
    test(name, async ($, on) => {
      world(on, { ...LARGE, replies: [EDIT, EDIT] })
      await working($)
      await play($, { steps: 1, index: 1 })

      expect(await bash($, command)).toHaveLength(count)
    }),
  )

  test('with tests that go on in the background', async ($, on) => {
    world(on, { ...LARGE, replies: [EDIT, EDIT], results: { Bash: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } } })
    await working($)
    await play($, { steps: 1, index: 1 })

    expect(await bash($, 'bun test')).toHaveLength(1)
  })

  test('with the last task of a list, and not before', async ($, on) => {
    world(on, { ...LARGE, replies: [EDIT, EDIT] })
    await working($)
    await play($, { steps: 1, index: 1 })
    const list = async (...done: ReadonlyArray<boolean>) =>
      (
        (await $.tool.call({ tool: 'TodoWrite', todos: done.map((isDone, i) => ({ content: `step ${i}`, activeForm: 'a', status: isDone ? 'completed' : 'pending' })) })).context ?? []
      ).filter(told => told.includes(ADVICE)).length

    expect([await list(false, false), await list(true, false), await list(true, true), await list(true, true)]).toEqual([0, 0, 1, 0])
  })

  test('with the last of the tasks made one by one', async ($, on) => {
    const results: Record<string, object> = { TaskUpdate: { success: true, taskId: '1', updatedFields: [] } }
    world(on, { ...LARGE, replies: [EDIT, EDIT], results })
    await working($)
    await play($, { steps: 1, index: 1 })
    const create = (id: string) => {
      results['TaskCreate'] = { task: { id, subject: 's' } }
      return $.tool.call({ tool: 'TaskCreate', subject: 's', description: 'd' })
    }
    const finish = async (taskId: string) => ((await $.tool.call({ tool: 'TaskUpdate', taskId, status: 'completed' })).context ?? []).filter(told => told.includes(ADVICE)).length
    await create('1')
    await create('2')

    expect([await finish('1'), await finish('2')]).toEqual([0, 1])
  })

  test('once: what ships the same work says nothing more', async ($, on) => {
    world(on, { ...LARGE, replies: [EDIT, EDIT] })
    await working($)
    await play($, { steps: 1, index: 1 })

    expect([await bash($, 'git commit -m x'), await bash($, 'git push'), await bash($, 'gh pr create --fill')].map(told => told.length)).toEqual([1, 0, 0])
  })

  test('only when something was made: a commit of nothing of its own, or of a scratch file, ends none', async ($, on) => {
    world(on, { ...LARGE, replies: [says('Hello.'), says('Hello.')] })
    await start($)
    await play($)
    await play($, { turnId: 't2' })
    const before = await bash($, 'git push')
    await write($, '/work/app/.temp/notes.ts')

    expect([...before, ...(await bash($, 'git push'))]).toEqual([])
  })

  test('with the work of a subagent, but not by its own commit', async ($, on) => {
    world(on, { ...LARGE, replies: [says('Hello.'), says('Hello.')] })
    await start($)
    await play($)
    await play($, { turnId: 't2' })
    await write($, '/work/app/door.ts', 'a1')

    expect(await bash($, 'git commit -m x', 'a1')).toEqual([])
    expect(await bash($, 'git commit -m x')).toHaveLength(1)
  })

  test('but not with a commit that failed', async ($, on) => {
    world(on, { ...LARGE, replies: [EDIT, EDIT], outcome: tool => (tool === 'Bash' ? { isError: true, result: 'no', text: 'Exit code 1\nnothing to commit' } : undefined) })
    await working($)
    await play($, { steps: 1, index: 1 })

    expect(await bash($, 'git commit -m x')).toEqual([])
  })
})

describe('in the middle of the work the agent hears nothing, and the next step that ends counts for both', () => {
  test('in plan mode', async ($, on) => {
    const mode = (type: 'plan_mode' | 'plan_mode_exit') => $.prompt.attachment({ type, text: 'plan', origin: { kind: 'engine' } })
    world(on, { ...LARGE, replies: [EDIT, EDIT] })
    await working($)
    await play($, { steps: 1, index: 1 })

    await mode('plan_mode')
    expect(await bash($, 'git commit -m x')).toEqual([])
    await mode('plan_mode_exit')
    expect(await bash($, 'git push')).toHaveLength(1)
  })

  test('while the tests fail', async ($, on) => {
    const state = { fails: true }
    const outcome: Setup['outcome'] = (_tool, first) => (state.fails && first.includes('bun test') ? { isError: true, result: 'no', text: 'Exit code 1\n3 fail' } : undefined)
    world(on, { ...LARGE, replies: [EDIT, EDIT], outcome })
    await working($)
    await play($, { steps: 1, index: 1 })

    expect(await bash($, 'bun test')).toEqual([])
    expect(await bash($, 'git commit -m x')).toEqual([])
    state.fails = false
    expect(await bash($, 'bun test')).toHaveLength(1)
  })

  test('while an agent works', async ($, on) => {
    const agents: AgentInfo['status'][] = ['running']
    world(on, { ...LARGE, replies: [EDIT, EDIT], agents })
    await working($)
    await play($, { steps: 1, index: 1 })

    expect(await bash($, 'git commit -m x')).toEqual([])
    agents[0] = 'completed'
    expect(await bash($, 'git push')).toHaveLength(1)
  })

  test('while a broken rule is open', async ($, on) => {
    const replies = [EDIT, DONE, COMMIT, DONE, calls('Bash', { command: 'git push' }), DONE]
    const seen = world(on, { ...LARGE, lists: () => DEMANDS, checks: [[LOST], []], replies })
    await start($)
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')

    expect(advice(await play($))).toEqual([])
    expect(advice(await play($, { turnId: 't2' }))).toHaveLength(1)
  })

  test('while a rule wants the user asked', async ($, on) => {
    const stops = [[{ demand: 1, why: 'They named no colour.', first: 'Ask the user which colour they want.', ask: true }]]
    const question = 'May I throw away what somebody has written on it?'
    const options = [{ label: 'Yes', description: 'the name goes' }, { label: 'No', description: 'the name stays' }]
    const questions = [{ question, header: 'Name', options, multiSelect: false }]
    const results = { AskUserQuestion: { questions, answers: { [question]: 'No' } } }
    const seen = world(on, { ...LARGE, lists: () => DEMANDS, stops, results, replies: [says('Hello.'), says('Hello.')] })
    await start($)
    await play($)
    await play($, { turnId: 't2' })
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')
    await write($)

    expect(await bash($, 'git commit -m x')).toEqual([])
    await $.tool.call({ tool: 'AskUserQuestion', questions })
    expect(await bash($, 'git push')).toHaveLength(1)
  })
})

describe('the compact tool', () => {
  /** A turn in which the agent asks for a compaction. */
  const asking = (input: object, more: Setup = {}): Setup => ({ replies: [calls(COMPACT, input), says('On it.')], ...more })

  test('compacts once the turn is over and the session idle, and hands the next step back', async ($, on) => {
    const seen = world(on, asking({ keep: KEEP, next: NEXT }))
    await start($)

    const turn = await play($)
    expect(turn.calls[0]?.result).toBe(COMPACT_NOTED)
    expect(seen.compactions).toEqual([])
    await idle($, seen)

    expect(seen.compactions).toEqual([expect.stringContaining(KEEP)])
    expect(seen.compactions[0]).toContain(NEXT)
    expect(seen.submitted).toEqual([expect.stringContaining(NEXT)])
    expect(seen.notices).toEqual([])
    await idle($, seen)
    expect(seen.compactions).toHaveLength(1)
  })

  test('leaves the session to the user when there is no next step', async ($, on) => {
    const seen = world(on, asking({ keep: KEEP, next: ' ' }))
    await start($)

    const turn = await play($)
    await idle($, seen)

    expect(turn.calls[0]?.result).toBe(COMPACT_NOTED_LAST)
    expect(seen.compactions).toEqual([KEEP])
    expect(seen.submitted).toEqual([])
  })

  test('does nothing after Esc, or after a message of the user', async ($, on) => {
    const seen = world(on, asking({}))
    await start($)

    await compact($)
    await interrupt($)
    await idle($, seen)
    await compact($)
    await human($, 'wait')
    await interrupt($)
    await idle($, seen)

    expect(seen.compactions).toEqual([])
    expect(seen.submitted).toEqual([])
  })

  test('leaves the next step alone when the user writes while it compacts', async ($, on) => {
    const seen = world(on, asking({ keep: KEEP, next: NEXT }, { whileCompacting: () => human($, 'paint it red') }))
    await start($)
    await play($)
    await idle($, seen)

    expect(seen.compactions).toHaveLength(1)
    expect(seen.submitted).toEqual([])
  })

  test('says so and goes on when the compaction did not run', async ($, on) => {
    const seen = world(on, asking({ keep: KEEP, next: NEXT }, { compaction: () => ({ skip: 'nothing to compact' }) }))
    await start($)
    await play($)
    await idle($, seen)

    expect(seen.notices).toEqual([expect.stringContaining('nothing to compact')])
    expect(stages(seen, 'compact-failed')).toMatchObject([{ reason: 'nothing to compact' }])
    expect(stages(seen, 'compacted')).toEqual([])
    expect(seen.submitted).toHaveLength(1)
  })

  test('does not compact again what was compacted meanwhile', async ($, on) => {
    const seen = world(on, asking({ keep: KEEP, next: NEXT }))
    await start($)
    await play($)
    await $.session.compact({ trigger: 'auto', messages: [SUMMARY] })
    await idle($, seen)

    expect(seen.compactions).toEqual([])
    expect(seen.submitted).toHaveLength(1)
  })

  test('refuses a subagent, and while a broken rule is open', async ($, on) => {
    const replies = [EDIT, DONE, calls(COMPACT, { keep: KEEP, next: NEXT }), DONE]
    const seen = world(on, { lists: () => DEMANDS, checks: [[LOST], []], replies })
    await start($)
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')

    const turn = await play($)
    await idle($, seen)

    expect(turn.calls.find(c => c.tool === COMPACT)?.result).toBe(COMPACT_NOT_NOW)
    expect(await compact($, {}, 'a1')).toMatchObject({ result: COMPACT_NOT_YOURS })
    expect(seen.compactions).toEqual([])
  })

  test('puts off the check of the turn to the one that goes on', async ($, on) => {
    const replies = [EDIT, calls(COMPACT, { keep: KEEP, next: NEXT }), says('On it.'), DONE]
    const seen = world(on, { lists: () => DEMANDS, replies })
    await start($)
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')

    await play($)
    await idle($, seen)
    expect(seen.checked).toEqual([])
    await play($, { turnId: 't2' })

    expect(seen.checked).toHaveLength(1)
    expect(seen.checked[0]?.prompt).toContain('door.ts')
    expect(stages(seen, 'turn')).toHaveLength(1)
  })

  test('is not there, and nothing speaks of it, when nobody can see the session go on', async ($, on) => {
    const seen = world(on, { ...LARGE, replies: [EDIT, COMMIT, DONE] })
    await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: false })

    expect(advice(await play($))).toEqual([])
    expect(seen.registered).toEqual(['closing_check'])
  })
})

describe('the log of a compaction', () => {
  test('has who began it, the sizes and the turns checked before it', async ($, on) => {
    const state = { size: 5000 }
    const seen = world(on, { log: `${[LOGGED(false), LOGGED(true)].join('\n')}\n`, replies: [DONE, DONE], size: () => state.size })
    await start($)
    await play($)

    await $.session.compact({ trigger: 'auto', messages: [SUMMARY] })
    await $.session.compact({ trigger: 'precompute', messages: [SUMMARY] })
    await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: [SUMMARY] })
    state.size = 1200
    await play($, { steps: 1, index: 1 })
    await interrupt($)

    expect(stages(seen, 'compacted')).toMatchObject([{ trigger: 'auto', before: 5000, turns: 2, broken: 1, requests: 5 }])
    expect(stages(seen, 'shrunk')).toMatchObject([{ after: 1200, requests: 6 }])
  })

  test('gives what the next session reckons with', async ($, on) => {
    const state = { size: 100_000 }
    const seen = world(on, { model: 'claude-opus-5-6', size: () => state.size, replies: [EDIT, EDIT, EDIT] })
    await working($)
    await play($, { steps: 1, index: 1 })
    expect(await bash($, 'git commit -m x')).toEqual([])
    await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })
    state.size = 1000
    await play($, { steps: 1, index: 2 })
    state.size = 100_000

    expect(await bash($, 'git commit -m x')).toHaveLength(1)
    expect(seen.notices).toEqual([])
  })

  test('the check of a turn has the size of the conversation', async ($, on) => {
    const seen = world(on, { lists: () => DEMANDS, replies: [EDIT, DONE], size: () => 7000 })
    await start($)
    await instruct($, { [FILE]: `# Doors\n\n- ${RULE}` })
    await seen.settle()
    await human($, 'build a door')
    await play($)

    expect(seen.entries.filter(e => e['action'] === 'checked')).toMatchObject([{ size: 7000 }])
    expect(stages(seen, 'turn')).toMatchObject([{ isBroken: false, size: 7000, requests: 3 }])
  })
})
