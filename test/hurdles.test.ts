import type { AgentSpawnInput } from 'claude-code'
import { describe, type Engine, expect, test } from 'claude-code/testing'

import { calls, type Entry, human, instruct, interrupt, play, refusal, says, type Seen, type Setup, start, world } from './world'

const FILE = '/home/t/.claude/rules/doors.md'
const SHORT = '~/.claude/rules/doors.md'
const ASK = 'Ask the user which colour they want before you paint a door.'
const KEEP = 'Never throw away what somebody else has written on it.'
const DOORS = `# Doors\n\nA door is seen by everybody. ${ASK}\n\n- ${KEEP}`
const DEMANDS = [
  { quote: ASK, step: 'painting a door', broken: 'no question', except: '' },
  { quote: KEEP, step: 'changing a door', broken: 'text lost', except: '' },
]
const FIRST = 'Ask the user which colour they want.'
const WHY = 'They named no colour.'
const STOP = { demand: 1, why: WHY, first: FIRST, ask: true }
const COPY = 'Copy what is written on the door.'
const LOSS = { demand: 2, why: 'There is a name on it.', first: COPY, ask: false }
const ORDER = 'paint the door'
const DOOR = '/work/app/door.txt'

const setup = (more: Setup): Setup => ({ lists: () => DEMANDS, ...more })

/** A session in which the user ordered the door to be painted. */
const painting = async ($: Engine, seen: Seen, text = ORDER) => {
  await start($)
  await instruct($, { [FILE]: DOORS })
  await seen.settle()
  await human($, text)
}

const write = ($: Engine, file_path = DOOR, agentId?: string) => $.tool.call({ tool: 'Write', file_path, content: 'red', ...(agentId === undefined ? {} : { agentId }) })
const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })
const told = ({ context }: { readonly context?: ReadonlyArray<string> | undefined }): string => (context ?? []).join('\n')
const prompt = (seen: Seen, n = 0) => seen.foreseen[n]?.prompt ?? ''
/** The part of a request between two tags. */
const part = (tag: string, text: string) => text.slice(text.indexOf(`<${tag}>`) + tag.length + 2, text.indexOf(`</${tag}>`)).trim()
const rule = (seen: Seen, action: string): ReadonlyArray<Entry> => seen.entries.filter(e => e['event'] === 'rule' && e['action'] === action)

const QUESTIONS = [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'like the roof' }, { label: 'Blue', description: 'like the wall' }], multiSelect: false }]
const ask = ($: Engine) => $.tool.call({ tool: 'AskUserQuestion', questions: QUESTIONS })
const PICKED = { AskUserQuestion: { questions: QUESTIONS, answers: { 'Which colour?': 'Red' } } }

describe('a rule that speaks against the first change', () => {
  test('stops nothing: the change runs, and the agent reads the rule, the reason and what had to come first', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]] }))
    await painting($, seen)

    const done = await write($)

    expect(refusal(done)).toBeUndefined()
    expect(seen.ran).toEqual(['Write'])
    const wanted = [`"${ASK}"`, SHORT, WHY, FIRST, 'Put that right now', 'without losing work', 'ask them now', 'Do not recommend the option their rule speaks against', 'still needs their go']
    expect(wanted.filter(words => !told(done).includes(words))).toEqual([])
    expect(rule(seen, 'named')).toMatchObject([{ rule: ASK, file: SHORT, change: 'Write: door.txt', why: WHY, first: FIRST }])
    expect(rule(seen, 'foreseen')).toMatchObject([{ demands: 2, withoutList: 0, found: 1, dropped: 0 }])
    expect(seen.status.slice(-2)).toEqual([expect.stringContaining('checking the change'), undefined])
  })

  test('is named when the change is a redirect in a command', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]] }))
    await painting($, seen)
    await bash($, 'echo red > .temp/door.txt')
    expect(seen.foreseen).toHaveLength(0)

    expect(told(await bash($, 'echo red > .temp/door.txt; echo red > door.txt'))).toContain(FIRST)
  })

  test('is not said to need a question when it wants something else', async ($, on) => {
    const seen = world(on, setup({ stops: [[LOSS]] }))
    await painting($, seen)

    const text = told(await write($))

    expect(text).toContain(COPY)
    expect(text).not.toContain('ask them now')
  })

  test('is said to need a question only when the check says so in plain yes or no, whatever its words', async ($, on) => {
    const seen = world(on, setup({ stops: [[{ ...STOP, ask: undefined }], [{ ...STOP, ask: 'no' }], [{ ...LOSS, ask: true }]] }))
    await painting($, seen)

    expect(told(await write($))).not.toContain('ask them now')
    await human($, ORDER)
    expect(told(await write($))).not.toContain('ask them now')
    await human($, ORDER)
    expect(told(await write($))).toContain('ask them now')
  })

  test('is looked for once after each message of the user, for calls made together too', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], [STOP]] }))
    await painting($, seen)

    const both = await Promise.all([write($), write($, '/work/app/wall.txt')])
    await write($)
    expect(both.map(told).filter(text => text.includes(FIRST))).toHaveLength(1)
    expect(seen.foreseen).toHaveLength(1)

    await human($, 'yes')
    expect(told(await write($))).toContain(FIRST)
    expect(seen.foreseen).toHaveLength(2)
    expect(seen.ran).toHaveLength(4)
  })

  test('is not looked for again after a notice no person typed', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await write($)
    await $.prompt.submit({ text: 'A task has ended.', origin: { kind: 'task-notification' }, wait: false })
    await write($)

    expect(seen.foreseen).toHaveLength(1)
  })

  test('without one the result stands alone', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)

    expect((await write($)).context).toBeUndefined()
    expect(rule(seen, 'foreseen')).toMatchObject([{ found: 0 }])
  })

  test('a rule that is not on the list is dropped, one named by its words is not', async ($, on) => {
    const seen = world(on, setup({ stops: [[{ ...STOP, demand: 9 }], [{ ...STOP, demand: ASK }]] }))
    await painting($, seen)

    expect(told(await write($))).toBe('')
    await human($, 'paint the other door')
    expect(told(await write($))).toContain(FIRST)

    expect(rule(seen, 'foreseen')).toMatchObject([{ found: 0, dropped: 1 }, { found: 1, dropped: 0 }])
  })

  test('is looked for in the sentences of the files while there is no list', async ($, on) => {
    const seen = world(on, setup({ lists: () => new Promise(() => undefined), stops: [[{ ...STOP, demand: 3 }]] }))
    await painting($, seen)

    expect(told(await write($))).toContain(`"${ASK}"`)
    expect(rule(seen, 'foreseen')).toMatchObject([{ demands: 4, withoutList: 1 }])
  })

  test('is not said about a change that somebody refused', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]], outcome: () => ({ deny: 'not allowed' }) }))
    await painting($, seen)

    const done = await write($)

    expect(refusal(done)).toContain('not allowed')
    expect(told(done)).toBe('')
  })
})

describe('no check is made', () => {
  test('for reading, for a command that changes nothing, and for files of the agent or in a temp folder', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await $.tool.call({ tool: 'Read', file_path: DOOR })
    await bash($, 'ls')
    for (const file of ['/scratch/s1/a.ts', '/home/t/.claude/plans/s1-drafts/plan.md', '/var/tmp-t/a.ts', '/work/app/.temp/a.ts', '/tmp/a.ts']) await write($, file)
    expect(seen.foreseen).toHaveLength(0)

    await write($, '/work/app/template/a.ts')
    expect(seen.foreseen).toHaveLength(1)
  })

  test('for a temp folder below the folder of the session, which may be in one itself', async ($, on) => {
    const seen = world(on, setup({ cwd: '/home/t/temp/app' }))
    await painting($, seen)
    await write($, '/home/t/temp/app/tmp/a.ts')
    expect(seen.foreseen).toHaveLength(0)

    await write($, '/home/t/temp/app/a.ts')
    expect(seen.foreseen).toHaveLength(1)
  })

  test('in plan mode, and for a subagent', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await write($, DOOR, 'a1')
    await $.prompt.attachment({ type: 'plan_mode', text: 'plan', origin: { kind: 'engine' } })
    await write($)
    expect(seen.foreseen).toHaveLength(0)

    await $.prompt.attachment({ type: 'plan_mode_exit', text: 'plan', origin: { kind: 'engine' } })
    await write($)
    expect(seen.foreseen).toHaveLength(1)
  })

  test('when only notes about the user are loaded', async ($, on) => {
    const seen = world(on, setup({}))
    await start($)
    await instruct($, { '/home/t/mem/MEMORY.md': 'They like red.' })
    await human($, ORDER)
    await write($)

    expect(seen.foreseen).toHaveLength(0)
  })
})

describe('what the check of the first change reads', () => {
  test('is the lists, the words of the user, the actions so far and the call', async ($, on) => {
    const seen = world(on, setup({ replies: [calls('Bash', { command: 'open the pot' })] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await $.tool.call({ tool: 'Read', file_path: '/home/t/colours.txt' })

    await write($)

    const [asked] = seen.foreseen
    expect(asked).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'medium', thinking: true, timeoutMs: 20_000 })
    expect(asked?.system).toContain(`In "A door is seen by everybody. ${ASK}":\n  1. "${ASK}" (when: painting a door)`)
    expect(part('user_said', prompt(seen))).toBe('- [this message started the turn] paint the door')
    expect(part('read_before', prompt(seen)).split('\n')).toEqual([SHORT, '~/colours.txt'])
    expect(part('actions', prompt(seen))).toBe('1. Bash: open the pot\n2. Read: ~/colours.txt')
    expect(part('next_change', prompt(seen))).toBe('Write: door.txt')
    expect(prompt(seen)).not.toContain('Closing message')
    expect(prompt(seen)).toMatch(/Hold all 2 demands against this change now\. Return only the JSON\.$/)
  })

  test('says when nothing was done before', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await write($)

    expect(part('actions', prompt(seen))).toBe('(nothing yet)')
  })

  test('has the question of the agent beside the message that started the turn, however long that is', async ($, on) => {
    const question = 'The hinge squeaks. Which colour do you want?'
    const long = 'paint the door so that it stops squeaking, one coat on the outside will do for this summer'
    const seen = world(on, setup({ replies: [says(question), calls('Write', { file_path: DOOR })] }))
    await painting($, seen, 'why does the door squeak?')
    await play($)
    await human($, long)
    await play($, { turnId: 'turn-2', steps: 1 })

    expect(part('user_said', prompt(seen))).toContain(`- [this message started the turn] ${long} (replying to the agent's message that ended: "${question}")`)
  })
})

describe('when a rule wants the user asked', () => {
  test('the dialog goes to them at once, and the next one after their answer comes back once', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]], results: PICKED }))
    await painting($, seen)
    await write($)

    expect(refusal(await ask($))).toBeUndefined()
    expect(refusal(await ask($))).toContain('decide yourself')
  })

  test('the question in the closing message is not held against the agent', async ($, on) => {
    const question = 'Do you want a red door, or which colour before I paint it?'
    const seen = world(on, setup({ stops: [[STOP]], replies: [calls('Write', { file_path: DOOR }), says(question), says(question)] }))
    await painting($, seen)

    const turn = await play($)

    expect(turn.calls.map(c => c.told).join('\n')).toContain(FIRST)
    expect(turn.calls.at(-1)?.told).not.toContain('which colour before I paint it')
  })

  test('that still holds in a turn the user did not start, and no longer after their next message', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]], results: PICKED, replies: [calls('Write', { file_path: DOOR }), says('It is red.'), says('It is red.'), calls('Read', { file_path: '/a.ts' }), calls('Read', { file_path: '/a.ts' })] }))
    await painting($, seen)
    await play($)
    await $.prompt.submit({ text: 'A task has ended.', origin: { kind: 'task-notification' }, wait: false })
    await play($, { turnId: 'turn-2', steps: 1 })
    expect(refusal(await ask($))).toBeUndefined()

    await human($, 'fine')
    await play($, { turnId: 'turn-3', steps: 1 })
    expect(refusal(await ask($))).toContain('decide yourself')
  })
})

describe('when the check of the first change gives no answer', () => {
  for (const [name, said, why] of [
    ['in time', { fails: 'late' }, 'no answer in 20 seconds'],
    ['because of an error', { fails: 'overloaded' }, 'overloaded (529)'],
    ['that can be read', 'I could not decide.', 'could not be read'],
  ] as const) {
    test(`${name}: the change runs, and one line on screen says so`, async ($, on) => {
      const seen = world(on, setup({ stops: [said, said] }))
      await painting($, seen)

      expect(refusal(await write($))).toBeUndefined()
      await human($, 'yes')
      expect(told(await write($))).toBe('')

      expect(seen.ran).toHaveLength(2)
      expect(seen.notices).toEqual([expect.stringContaining(why)])
      expect(rule(seen, 'check-failed')).toHaveLength(2)
    })
  }

  test('because the user pressed Esc: no line on screen', async ($, on) => {
    const seen = world(on, setup({ stops: [{ fails: 'aborted' }] }))
    await painting($, seen)
    await write($)
    await interrupt($)

    expect(seen.notices).toEqual([])
    expect(rule(seen, 'check-failed')).toEqual([])
  })

  test('because the folder is unknown: the change runs, and one line on screen says so', async ($, on) => {
    let isLost = false
    const seen = world(on, setup({ isLost: call => isLost && call === 'session.cwd' }))
    await painting($, seen)
    isLost = true

    expect(refusal(await write($))).toBeUndefined()

    expect(seen.ran).toEqual(['Write'])
    expect(seen.notices.filter(n => /broken rules may go unnoticed.*no folder/.test(n))).toHaveLength(1)
  })
})

test('an instruction file that comes later is held against the next change, and one that cannot be read is said on screen once', async ($, on) => {
  const seen = world(on, setup({ disk: { [FILE]: DOORS }, stops: [[STOP]] }))
  await start($)
  const load = (file_path: string) => $.classic.InstructionsLoaded({ file_path, memory_type: 'User', load_reason: 'path_glob_match' })
  await load('/home/t/.claude/rules/gone.md')
  await load(FILE)
  await seen.settle()
  await human($, ORDER)

  expect(told(await write($))).toContain(FIRST)
  expect(seen.notices).toEqual([expect.stringContaining('ENOENT')])
})

describe('the prompt of a subagent', () => {
  const spawn = ($: Engine, extra: Partial<AgentSpawnInput> = {}) =>
    $.agent.spawn({
      tool_use_id: 'toolu_1',
      prompt: 'Paint it.',
      description: 'd',
      subagentType: 'general-purpose',
      provider: { plugin: 'engine', tier: 'core' },
      parentModel: 'm',
      background: true,
      fork: false,
      ...extra,
    })
  const hand = ($: Engine) => $.tool.call({ tool: 'Agent', description: 'Paint', prompt: 'Paint it.' })

  test('gets the rules that apply and the ones that speak against the change, from a workflow too', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [STOP], apply: [1, 2, 9] }] }))
    await painting($, seen)

    expect(told(await hand($))).toContain(FIRST)
    await spawn($)
    await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })

    expect(seen.prompts).toHaveLength(2)
    expect(seen.prompts.filter(p => p.startsWith('Paint it.\n\n') && p.includes(`- "${KEEP}" (${SHORT})`) && p.split(ASK).length === 2)).toHaveLength(2)
  })

  test('gets eight rules at most', async ($, on) => {
    const rules = Array.from({ length: 10 }, (_, i) => `Paint door number ${i + 1} with the brush that belongs to it.`)
    const seen = world(on, setup({ lists: () => rules.map(quote => ({ quote, step: 'painting', broken: '', except: '' })), stops: [{ findings: [], apply: rules.map((_, i) => i + 1) }] }))
    await start($)
    await instruct($, { [FILE]: rules.map(line => `- ${line}`).join('\n') })
    await seen.settle()
    await human($, ORDER)
    await hand($)
    await spawn($)

    expect(rules.filter(line => seen.prompts[0]?.includes(line))).toEqual(rules.slice(0, 8))
  })

  test('gets the rules of the last check only', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [], apply: [2] }, { findings: [], apply: [] }] }))
    await painting($, seen)
    await write($)
    await human($, 'yes')
    await hand($)
    await spawn($)

    expect(seen.prompts).toEqual(['Paint it.'])
  })

  test('stays as it is before a check, for a reader, for a fork and for the agent of an agent', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [], apply: [2] }] }))
    await painting($, seen)
    await spawn($)
    await hand($)
    await spawn($, { subagentType: 'Explore' })
    await spawn($, { fork: true, subagentType: 'fork' })
    await spawn($, { parentAgentId: 'a1' })

    expect(seen.prompts).toEqual(['Paint it.', 'Paint it.', 'Paint it.', 'Paint it.'])
  })
})
