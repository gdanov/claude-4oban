import type { AgentSpawnInput } from 'claude-code'
import { describe, type Engine, expect, test } from 'claude-code/testing'

import { calls, CHECK, type Claim, claim, type Entry, GATE, human, instruct, interrupt, play, refusal, says, type Seen, type Setup, start, world } from './world'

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
const STOP = { demand: 1, why: WHY, first: FIRST }
const COPY = 'Copy what is written on the door.'
const LOSS = { demand: 2, why: 'There is a name on it.', first: COPY }
const REPO = { root: '/work/app', status: '## home...far/home\n M sink.txt' }
const ORDER = 'paint the door'
const CHANGE = 'door.txt: the colour becomes red'
const GOOD: Claim = { order: ORDER, plan: 'small: one door', change: CHANGE }

/** A step that shows the turn has begun and does nothing. */
const BEGIN = calls(CHECK, { disputes: [] })

const setup = (more: Setup): Setup => ({ lists: () => DEMANDS, folder: () => REPO, ...more })

/** A session in which the user ordered the door to be painted. */
const painting = async ($: Engine, seen: Seen, text = ORDER) => {
  await start($)
  await instruct($, { [FILE]: DOORS })
  await seen.settle()
  await human($, text)
}

const write = ($: Engine, file_path = '/work/app/door.txt') => $.tool.call({ tool: 'Write', file_path, content: 'red' }).then(refusal)
const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })
const prompt = (seen: Seen, n = 0) => seen.foreseen[n]?.prompt ?? ''
/** The part of a request between two tags. */
const part = (tag: string, text: string) => text.slice(text.indexOf(`<${tag}>`) + tag.length + 2, text.indexOf(`</${tag}>`)).trim()
const rule = (seen: Seen, action: string): ReadonlyArray<Entry> => seen.entries.filter(e => e['event'] === 'rule' && e['action'] === action)

const QUESTIONS = [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'like the roof' }, { label: 'Blue', description: 'like the wall' }], multiSelect: false }]
const ask = ($: Engine) => $.tool.call({ tool: 'AskUserQuestion', questions: QUESTIONS })
const PICKED = { AskUserQuestion: { questions: QUESTIONS, answers: { 'Which colour?': 'Red' } } }

describe('a rule that stands in the way of a change', () => {
  test('is named with the reason and what comes first, and nothing opens', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]] }))
    await painting($, seen)

    const told = await claim($, GOOD)

    const wanted = ['Not accepted', `"${ASK}"`, SHORT, WHY, FIRST, 'Only what they say after that opens the way', 'an earlier question', 'do not recommend the option their rule speaks against']
    expect(wanted.filter(words => !told.includes(words))).toEqual([])
    expect(told).not.toContain('disputes')
    expect(told).not.toContain('Copy the exact words')
    expect(await write($)).toContain(GATE)
    expect(seen.ran).toEqual([])
    expect(rule(seen, 'stopped')).toMatchObject([{ rule: ASK, file: SHORT, change: CHANGE, why: WHY, first: FIRST }])
    expect(rule(seen, 'foreseen')).toMatchObject([{ demands: 2, withoutList: 0, found: 1, dropped: 0 }])
    expect(seen.status).toEqual([expect.stringContaining('checking the change'), undefined])
  })

  test('without one the change is accepted, and no rule is named', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)

    const told = await claim($, GOOD)

    expect(told).toContain('Accepted')
    expect(told).not.toContain(ASK)
    expect(await write($)).toBeUndefined()
    expect(rule(seen, 'foreseen')).toMatchObject([{ found: 0 }])
  })

  test('is asked for together with the plan: both models read at the same time, and both answers come at once', async ($, on) => {
    const order: string[] = []
    const late: { open: () => void } = { open: () => undefined }
    const seen = world(
      on,
      setup({
        judge: () => {
          order.push('judge')
          late.open()
          return { plan: 'The user has not said how red.' }
        },
        stops: [new Promise(resolve => (late.open = () => resolve([STOP])))],
      }),
    )
    await painting($, seen)

    const told = await claim($, GOOD)

    expect(order).toEqual(['judge'])
    expect(told).toContain('The user has not said how red.')
    expect(told).toContain(FIRST)
  })

  test('costs no call when the order or the plan is not in the conversation', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]] }))
    await painting($, seen)

    expect(await claim($, { ...GOOD, order: 'paint the house' })).toContain('order: not in any message')
    expect(seen.foreseen).toHaveLength(0)
  })

  test('is not looked for again once the change passed, when only the plan was refused', async ($, on) => {
    const opinions = [{ plan: 'Which door?' }, {}]
    const seen = world(on, setup({ judge: () => opinions.shift() ?? {} }))
    await painting($, seen)

    expect(await claim($, GOOD)).toContain('Which door?')
    expect(await claim($, { ...GOOD, plan: 'small: the front door' })).toContain('Accepted')

    expect(seen.foreseen).toHaveLength(1)
  })

  test('a rule that is not on the list is dropped, one named by its words is not', async ($, on) => {
    const seen = world(on, setup({ stops: [[{ ...STOP, demand: 9 }], [{ ...STOP, demand: ASK }]] }))
    await painting($, seen)

    expect(await claim($, GOOD)).toContain('Accepted')
    await human($, 'paint the other door')
    expect(await claim($, { ...GOOD, order: 'paint the other door' })).toContain(FIRST)

    expect(rule(seen, 'foreseen')).toMatchObject([{ found: 0, dropped: 1 }, { found: 1, dropped: 0 }])
  })

  test('is looked for in the sentences of the files while there is no list', async ($, on) => {
    const seen = world(on, setup({ lists: () => new Promise(() => undefined), stops: [[{ ...STOP, demand: 3 }]] }))
    await painting($, seen)

    expect(await claim($, GOOD)).toContain(`"${ASK}"`)
    expect(rule(seen, 'foreseen')).toMatchObject([{ demands: 4, withoutList: 1 }])
  })
})

describe('after a plain go', () => {
  test('the rules are checked, order and plan are not', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]] }))
    await painting($, seen, 'yes')

    expect(await claim($, { change: CHANGE })).toContain(FIRST)

    expect(seen.asked).toEqual([])
    expect(await write($)).toContain(GATE)
  })
})

describe('what the check before a change reads', () => {
  test('is the lists, the words of the user, the actions so far, the repo now and the change', async ($, on) => {
    const states = ['## home', '## home\n?? pot.txt']
    const seen = world(on, setup({ folder: () => ({ ...REPO, status: states.length > 1 ? (states.shift() ?? '') : (states[0] ?? '') }), replies: [calls('Bash', { command: 'open the pot' })] }))
    await painting($, seen)
    await play($, { steps: 1 })

    await claim($, GOOD)

    const [asked] = seen.foreseen
    expect(asked).toMatchObject({ model: 'claude-sonnet-5-6', effort: 'medium', thinking: true, timeoutMs: 20_000 })
    expect(asked?.system).toContain(`In "A door is seen by everybody. ${ASK}":\n  1. "${ASK}" (when: painting a door)`)
    expect(part('user_said', prompt(seen))).toBe('- [this message started the turn] paint the door')
    expect(part('read_before', prompt(seen))).toBe(SHORT)
    expect(part('actions', prompt(seen))).toBe('1. Bash: open the pot')
    expect(part('repository_state', prompt(seen)).split('\n')).toEqual(['folder: /work/app', 'linked worktree: no', 'git status when the turn began:', '## home', 'git status now:', '## home', '?? pot.txt'])
    expect(part('next_change', prompt(seen))).toBe(`In the agent's words: ${CHANGE}`)
    expect(prompt(seen)).not.toContain('Closing message')
    expect(prompt(seen)).toMatch(/Hold all 2 demands against this change now\. Return only the JSON\.$/)
  })

  test('has one state when nothing changed in the turn, and says when nothing was done', async ($, on) => {
    const seen = world(on, setup({ replies: [says('Fine.'), BEGIN] }))
    await painting($, seen)
    await play($)
    await human($, 'paint the door now')
    await play($, { turnId: 'turn-2', steps: 1 })
    await claim($, { ...GOOD, order: 'paint the door now' })

    expect(part('repository_state', prompt(seen)).split('\n')).toEqual(['folder: /work/app', 'linked worktree: no', 'git status now:', '## home...far/home', ' M sink.txt'])
    expect(part('actions', prompt(seen))).toBe('(nothing yet)')
  })

  test('has the refused call as the change, with the words of the agent beside it, and needs no words then', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], []] }))
    await painting($, seen)
    await write($)

    await claim($, { ...GOOD, change: '' })
    await human($, 'paint the door red')
    await write($)
    await claim($, { ...GOOD, order: 'paint the door red' })

    expect(part('next_change', prompt(seen))).toBe('The call the agent tried to make, held back until this check: Write: door.txt')
    expect(part('next_change', prompt(seen, 1))).toBe(`The call the agent tried to make, held back until this check: Write: door.txt\nIn the agent's words: ${CHANGE}`)
  })

  test('has only the words of the agent when it did something after the refused call', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await write($)
    await bash($, 'move the door')

    expect(await claim($, { ...GOOD, change: '' })).toContain('- change: empty')
    await claim($, GOOD)

    expect(part('next_change', prompt(seen))).toBe(`In the agent's words: ${CHANGE}`)
  })

  test('has the files the agent read in this turn', async ($, on) => {
    const seen = world(on, setup({}))
    await painting($, seen)
    await $.tool.call({ tool: 'Read', file_path: '/home/t/colours.txt' })

    await claim($, GOOD)

    expect(part('read_before', prompt(seen))).toContain('~/colours.txt')
  })

  test('has the state of a folder the agent names in its words', async ($, on) => {
    const seen = world(on, setup({ folder: path => (path.startsWith('/work/other') ? { root: '/work/other', isLinked: true, status: '## side' } : path.startsWith('/home/t/third') ? { root: '/home/t/third', status: '## third' } : REPO) }))
    await painting($, seen)

    await claim($, { ...GOOD, change: 'change `/work/other/door.txt` and ~/third/door.txt' })

    expect(part('repository_state', prompt(seen))).toContain('folder: /work/other\nlinked worktree: yes\ngit status now:\n## side')
    expect(part('repository_state', prompt(seen))).toContain('folder: ~/third\n')
  })

  test('has the question of the agent beside the message that started the turn, however long that is', async ($, on) => {
    const seen = world(on, setup({ replies: [says('The hinge squeaks. Which colour do you want?'), says('The hinge squeaks. Which colour do you want?'), BEGIN] }))
    await painting($, seen, 'why does the door squeak?')
    await play($)
    const long = 'paint the door so that it stops squeaking, one coat on the outside will do for this summer'
    await human($, long)
    await play($, { turnId: 'turn-2', steps: 1 })
    await claim($, { ...GOOD, order: long })

    expect(part('user_said', prompt(seen))).toContain(`- [this message started the turn] ${long} (replying to the agent's message that ended: "The hinge squeaks. Which colour do you want?")`)
  })
})

describe('when the user answered what a rule wants asked', () => {
  test('in a dialog: the dialog is not returned, and the change passes', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], []], results: PICKED }))
    await painting($, seen)
    await claim($, GOOD)

    expect(refusal(await ask($))).toBeUndefined()
    expect(await claim($, GOOD)).toContain('Accepted')

    expect(part('user_said', prompt(seen, 1))).toContain("[answer to the agent's question] Which colour? -> Red")
    expect(await write($)).toBeUndefined()
    expect(seen.asked).toHaveLength(1)
  })

  test('in a message: the change passes, and the question was not held against the agent', async ($, on) => {
    const question = 'Do you want a red door, or which colour before I paint it?'
    const seen = world(on, setup({ stops: [[STOP], []], replies: [calls('Read', { file_path: '/a.ts' }), says(question), says(question)] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)
    const turn = await play($, { index: 1 })
    await human($, 'red please')

    expect(await claim($, GOOD)).toContain('Accepted')

    expect(turn.calls.map(c => c.told).join('\n')).not.toContain('which colour before I paint it')
    expect(part('user_said', prompt(seen, 1))).toContain('red please (replying to the agent')
    expect(await write($)).toBeUndefined()
  })

  test('not at all: the check decides anew about the next message', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], [STOP]] }))
    await painting($, seen)
    await claim($, GOOD)
    await human($, 'paint the door, only that')

    expect(await claim($, { ...GOOD, order: 'paint the door, only that' })).toContain(FIRST)
    expect(seen.foreseen).toHaveLength(2)
    expect(prompt(seen, 1)).not.toContain('<earlier_check>')
  })
})

describe('the same change again', () => {
  test('stays shut after an argument that the question was asked before', async ($, on) => {
    const question = 'Rust makes it squeak. Shall I paint the door, and in which colour?'
    const order = 'paint the door and leave the wall alone'
    const seen = world(on, setup({ stops: [[STOP], []], replies: [says(question), says(question), BEGIN], results: PICKED }))
    await painting($, seen, 'why does the door squeak?')
    await play($)
    await human($, order)
    await play($, { turnId: 'turn-2', steps: 1 })
    const again: Claim = { order, plan: 'small: they named the door', change: CHANGE }
    expect(await claim($, again)).toContain(FIRST)

    const reason = 'I asked for the colour at the end of my last message, and they ordered the paint without naming one.'
    const arguing: object = { disputes: [{ rule: ASK, reason }] }
    expect(await claim($, { ...again, ...arguing })).toContain(FIRST)
    expect(await claim($, { ...again, change: reason })).toContain(FIRST)

    expect(await write($)).toContain(GATE)
    expect(seen.ran).toEqual([])
    expect(seen.foreseen).toHaveLength(1)

    await ask($)
    expect(await claim($, again)).toContain('Accepted')
    expect(seen.foreseen).toHaveLength(2)
  })

  test('is not checked again for what the agent did or wrote when the user has to be asked', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], []], replies: [BEGIN, calls('Read', { file_path: '/a.ts' }, 'I look at the label.')] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)

    await play($, { index: 1, steps: 1 })
    await bash($, 'move the door')
    expect(await claim($, GOOD)).toContain(FIRST)

    expect(seen.foreseen).toHaveLength(1)
  })

  test('stays shut in a turn the user did not start, and is checked anew after their next message', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], []], replies: [says('Which colour do you want?'), says('Which colour do you want?'), BEGIN, BEGIN] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)
    await play($, { index: 1 })

    await $.prompt.submit({ text: 'A task has ended.', origin: { kind: 'task-notification' }, wait: false })
    await play($, { turnId: 'turn-2', steps: 1 })
    expect(await claim($, GOOD)).toContain(FIRST)
    expect(seen.foreseen).toHaveLength(1)

    await human($, 'red')
    await play($, { turnId: 'turn-3', steps: 1 })
    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('is checked again when a rule wants something else done, once something was done', async ($, on) => {
    const seen = world(on, setup({ stops: [[LOSS], [LOSS], []] }))
    await painting($, seen)
    await claim($, GOOD)

    expect(await claim($, { ...GOOD, change: 'a very small one' })).toContain(COPY)
    await write($)
    expect(await claim($, GOOD)).toContain(COPY)
    expect(seen.foreseen).toHaveLength(1)

    await $.tool.call({ tool: 'Read', file_path: '/home/t/colours.txt' })
    expect(await claim($, GOOD)).toContain(COPY)
    expect(seen.foreseen).toHaveLength(2)
    await bash($, 'copy the name')
    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('is checked again for what was done in an earlier turn', async ($, on) => {
    const seen = world(on, setup({ stops: [[LOSS], []], replies: [BEGIN, says('Copied.'), says('Copied.'), BEGIN] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)
    await bash($, 'copy the name')
    await play($, { index: 1 })
    await play($, { turnId: 'turn-2', steps: 1 })

    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('keeps the question when only the other rule is satisfied, whatever the check says', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP, LOSS], [], []], results: PICKED }))
    await painting($, seen)
    await claim($, GOOD)
    await bash($, 'copy the name')

    const told = await claim($, GOOD)
    expect(told).toContain(FIRST)
    expect(told).not.toContain(COPY)

    await ask($)
    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('names the question once when the check finds it again', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP, LOSS], [STOP, LOSS]] }))
    await painting($, seen)
    await claim($, GOOD)
    await bash($, 'look for the name')

    expect((await claim($, GOOD)).split(FIRST)).toHaveLength(2)
    expect(rule(seen, 'stopped').map(e => e['first'])).toEqual([FIRST, COPY, COPY])
  })

  test('is not checked again in a turn the user did not start when nothing was done', async ($, on) => {
    const seen = world(on, setup({ stops: [[LOSS], []], replies: [says('The name is lost.'), says('The name is lost.'), BEGIN] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)
    await play($, { index: 1 })
    await play($, { turnId: 'turn-2', steps: 1 })

    expect(await claim($, GOOD)).toContain(COPY)
    expect(seen.foreseen).toHaveLength(1)
  })

  test('leaves nothing behind for the next message: a dialog is returned once again', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP]], replies: [BEGIN, says('Which colour do you want?'), BEGIN] }))
    await painting($, seen)
    await play($, { steps: 1 })
    await claim($, GOOD)
    await play($, { index: 1 })
    await human($, 'red')
    await play($, { turnId: 'turn-2', steps: 1 })

    expect(refusal(await ask($))).toContain('decide yourself')
  })

  test('is checked anew in another conversation, however much was said in it', async ($, on) => {
    let id = 's1'
    const seen = world(on, setup({ stops: [[STOP], []], id: () => id, history: [{ role: 'user', text: 'hello' }] }))
    await painting($, seen)
    await claim($, GOOD)
    id = 's2'
    await human($, ORDER)

    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('is checked anew after the user approved a plan in plan mode', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP], []], results: { ExitPlanMode: { plan: 'Paint the door red.' } } }))
    await painting($, seen)
    await claim($, GOOD)

    await $.tool.call({ tool: 'ExitPlanMode' })

    expect(await claim($, GOOD)).toContain('Accepted')
  })

  test('keeps the question when the check after another step fails', async ($, on) => {
    const seen = world(on, setup({ stops: [[STOP, LOSS], { fails: 'overloaded' }] }))
    await painting($, seen)
    await claim($, GOOD)
    await bash($, 'copy the name')

    expect(await claim($, GOOD)).toContain(FIRST)
    expect(await write($)).toContain(GATE)
  })

  for (const [first, isQuestion] of [
    ['Stop here and ask the user which colour they want.', true],
    ['Have the user confirm the colour.', true],
    ["Wait for the user's answer about the colour.", true],
    ['Get their approval for the colour.', true],
    ['The question is out, so wait for the answer.', true],
    ['Copy the name the user approved, and add nothing unless asked.', false],
    ['Note beside the name that it is up to the user to ask about it.', false],
    ['Copy the name and confirm that the copy is there.', false],
    ['Do not ask the user again: copy the name.', false],
  ] as const) {
    test(`knows whether the user has to be asked: ${first}`, async ($, on) => {
      const seen = world(on, setup({ stops: [[{ ...LOSS, first }], []] }))
      await painting($, seen)
      await claim($, GOOD)
      await bash($, 'copy the name')

      expect((await claim($, GOOD)).includes('Accepted')).toBe(!isQuestion)
    })
  }
})

describe('when the check before a change gives no answer', () => {
  for (const [name, said, why] of [
    ['in time', { fails: 'late' }, 'no answer in 20 seconds'],
    ['because of an error', { fails: 'overloaded' }, 'overloaded (529)'],
    ['that can be read', 'I could not decide.', 'could not be read'],
  ] as const) {
    test(`${name}: the change is accepted, and one line on screen says so`, async ($, on) => {
      const seen = world(on, setup({ stops: [said, said] }))
      await painting($, seen)

      expect(await claim($, GOOD)).toContain('Accepted')
      expect(await write($)).toBeUndefined()
      await human($, 'yes')
      expect(await claim($, { change: CHANGE })).toContain('Accepted')

      expect(seen.notices).toEqual([expect.stringContaining(why)])
      expect(rule(seen, 'check-failed')).toHaveLength(2)
    })
  }

  test('because the user pressed Esc: nothing opens, and no line on screen', async ($, on) => {
    const seen = world(on, setup({ stops: [{ fails: 'aborted' }] }))
    await painting($, seen)

    expect(await claim($, GOOD)).not.toContain('Accepted')
    await interrupt($)

    expect(await write($)).toContain(GATE)
    expect(seen.notices).toEqual([])
    expect(rule(seen, 'check-failed')).toEqual([])
    expect(seen.entries.filter(e => e['action'] === 'proven' || e['action'] === 'not-accepted')).toEqual([])
  })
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

  test('gets the rules that apply and no other, from a workflow too', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [], apply: [2, 9] }] }))
    await painting($, seen)
    await claim($, GOOD)

    await spawn($)
    await spawn($, { workflow: { runId: 'wf_1', agentIndex: 1 } })

    expect(seen.prompts).toHaveLength(2)
    expect(seen.prompts.filter(p => p.startsWith('Paint it.\n\n') && p.includes(`- "${KEEP}" (${SHORT})`) && !p.includes(ASK))).toHaveLength(2)
  })

  for (const apply of [[2], [1, 2]]) {
    test(`gets a rule that stood in the way before, once, when ${apply.join(' and ')} apply`, async ($, on) => {
      const seen = world(on, setup({ stops: [[STOP], { findings: [], apply }], results: PICKED }))
      await painting($, seen)
      await claim($, GOOD)
      await ask($)
      await claim($, GOOD)
      await spawn($)

      expect(seen.prompts[0]?.split(ASK)).toHaveLength(2)
      expect(seen.prompts[0]).toContain(KEEP)
    })
  }

  test('gets eight rules at most', async ($, on) => {
    const rules = Array.from({ length: 10 }, (_, i) => `Paint door number ${i + 1} with the brush that belongs to it.`)
    const seen = world(on, setup({ lists: () => rules.map(quote => ({ quote, step: 'painting', broken: '', except: '' })), stops: [{ findings: [], apply: rules.map((_, i) => i + 1) }] }))
    await start($)
    await instruct($, { [FILE]: rules.map(line => `- ${line}`).join('\n') })
    await seen.settle()
    await human($, ORDER)
    await claim($, GOOD)
    await spawn($)

    expect(rules.filter(line => seen.prompts[0]?.includes(line))).toEqual(rules.slice(0, 8))
  })

  test('gets the rules of the last change only', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [], apply: [2] }, { findings: [], apply: [] }] }))
    await painting($, seen)
    await claim($, GOOD)
    await human($, 'yes')
    await claim($, { change: CHANGE })
    await spawn($)

    expect(seen.prompts).toEqual(['Paint it.'])
  })

  test('stays as it is before a check, for a reader, for a fork and for the agent of an agent', async ($, on) => {
    const seen = world(on, setup({ stops: [{ findings: [], apply: [2] }] }))
    await painting($, seen)
    await spawn($)
    await claim($, GOOD)
    await spawn($, { subagentType: 'Explore' })
    await spawn($, { fork: true, subagentType: 'fork' })
    await spawn($, { parentAgentId: 'a1' })

    expect(seen.prompts).toEqual(['Paint it.', 'Paint it.', 'Paint it.', 'Paint it.'])
  })
})
