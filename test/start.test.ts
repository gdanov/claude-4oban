import { describe, type Engine, expect, test } from 'claude-code/testing'

import { type Claim, claim, GATE, human, instruct, interrupt, play, refusal, says, start, world } from './world'

const ORDER = 'add a retry to the fetch in a.ts'
const QUESTION = 'why is the build slow?'
const FILES = {
  '/home/t/.claude/CLAUDE.md': 'Some words first.\n\n# House rules\n\nAnswer in two lines at most.\n',
  '/home/t/.claude/rules/zebra.md': '## Zebra crossings\n\n- **Always look left** before you\n  cross the road.\n',
}
const GOOD = { order: 'add a retry to the fetch', plan: 'small: one call', change: 'a.ts: a second try around the call' }

const edit = ($: Engine, file_path = '/work/app/a.ts', agentId?: string) =>
  $.tool.call({ tool: 'Edit', file_path, old_string: 'a', new_string: 'b', ...(agentId === undefined ? {} : { agentId }) }).then(refusal)
const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command }).then(refusal)
const agent = ($: Engine, subagent_type?: string) =>
  $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p', ...(subagent_type === undefined ? {} : { subagent_type }) }).then(refusal)

const end = ($: Engine, agentId?: string) =>
  $.turn.complete({ turnId: 'turn-1', reason: 'answer', answer: 'x', durationMs: 1, isAborted: false, ...(agentId === undefined ? {} : { agentId }) })
const compact = ($: Engine, extra: { trigger?: 'auto' | 'precompute'; agentId?: string } = {}) => $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'summary', toolUses: [] }], ...extra })
const PLAN = { planFilePath: '/home/t/.claude/plans/quiet-fox.md', hasPlan: true }
const planMode = ($: Engine, type: 'plan_mode' | 'plan_mode_exit') =>
  type === 'plan_mode'
    ? $.prompt.attachment({ type, text: 'plan', origin: { kind: 'engine' }, detail: { ...PLAN, reminder: 'full' } })
    : $.prompt.attachment({ type, text: 'plan', origin: { kind: 'engine' }, detail: PLAN })

/** A session with instruction files, in which the user typed one message. */
const session = async ($: Engine, on: Parameters<typeof world>[0], text = ORDER, setup: Parameters<typeof world>[1] = {}) => {
  const seen = world(on, setup)
  await start($)
  await instruct($, FILES)
  await human($, text)
  return seen
}
const lines = (entries: ReadonlyArray<Readonly<Record<string, unknown>>>) => entries.filter(e => e['event'] === 'start')

describe('the first change after a message of the user', () => {
  test('is refused until the tool accepts, however often it is repeated', async ($, on) => {
    const seen = await session($, on)

    const reason = await edit($)

    expect(reason).toContain('Nothing has run')
    expect(reason).toContain(GATE)
    expect(reason).toContain('order this change')
    expect(reason).toContain('approve a plan')
    expect(reason).toContain('Show a short plan with the choices you made for them, and stop')
    expect(reason).toContain('- change: ')
    expect(reason).not.toContain('.md')
    expect(reason).not.toContain('reads like a question')
    expect(await edit($)).toContain(GATE)
    expect(await bash($, 'git commit -m x')).toContain(GATE)
    expect(seen.ran).toEqual([])

    expect(await claim($, GOOD)).toContain('Accepted')
    expect(await edit($)).toBeUndefined()
    expect(await bash($, 'git commit -m x')).toBeUndefined()
    expect(seen.ran).toEqual(['Edit', 'Bash'])
  })

  test('the agent can answer before it tries a change', async ($, on) => {
    await session($, on)

    await claim($, GOOD)

    expect(await edit($)).toBeUndefined()
  })

  test('the long text comes once, for calls made together too', async ($, on) => {
    const seen = await session($, on)

    const reasons = await Promise.all([edit($), edit($, '/work/app/b.ts'), agent($)])

    expect(reasons.filter(r => r?.includes('approve a plan'))).toHaveLength(1)
    expect(reasons.filter(r => r === undefined)).toHaveLength(0)
    expect(seen.ran).toEqual([])
  })

  test('after a question the reason says so before anything else', async ($, on) => {
    await session($, on, QUESTION)

    const reason = (await edit($)) ?? ''

    expect(reason).toContain('reads like a question')
    expect(reason.indexOf('reads like a question')).toBeLessThan(reason.indexOf('approve a plan'))
  })

  const stopped: Readonly<Record<string, ($: Engine) => Promise<string | undefined>>> = {
    edit,
    'a new file in a new folder': $ => $.tool.call({ tool: 'Write', file_path: '/work/app/new/b.ts', content: 'x' }).then(refusal),
    notebook: $ => $.tool.call({ tool: 'NotebookEdit', notebook_path: '/work/app/n.ipynb', new_source: 'x' }).then(refusal),
    commit: $ => bash($, 'git commit -m x'),
    install: $ => bash($, 'pnpm add zod'),
    agent,
    workflow: $ => $.tool.call({ tool: 'Workflow', name: 'w' }).then(refusal),
  }
  for (const [name, call] of Object.entries(stopped)) {
    test(`${name}: refused, and not after the answer`, async ($, on) => {
      await session($, on)

      expect(await call($)).toContain('approve a plan')
      await claim($, GOOD)
      expect(await call($)).toBeUndefined()
    })
  }

  test('free files and reading need no answer', async ($, on) => {
    const seen = await session($, on, ORDER, { ignored: file => file.endsWith('.env') })
    await instruct($, ['/home/t/.claude/projects/-work-app/memory/MEMORY.md'])
    await planMode($, 'plan_mode')
    await planMode($, 'plan_mode_exit')

    const free = [
      '/work/app/.env',
      '/scratch/s1/x.ts',
      '/var/tmp-t/x.ts',
      '/home/t/.claude/plans/s1-drafts/draft.md',
      '/home/t/.claude/plans/quiet-fox.md',
      '/home/t/.claude/projects/-work-app/memory/note.md',
    ]
    for (const file of free) expect(await edit($, file)).toBeUndefined()
    expect(await bash($, 'git status')).toBeUndefined()
    expect(await agent($, 'Explore')).toBeUndefined()

    expect(await edit($)).toContain('approve a plan')
    expect(seen.ran).toHaveLength(free.length + 2)
  })

  test('is refused outside a repo, and when git fails, which is logged', async ($, on) => {
    const seen = await session($, on, ORDER, {
      ignored: file => (file.startsWith('/odd') ? 'fatal: detected dubious ownership' : 'fatal: not a git repository (or any parent)'),
    })
    expect(await edit($, '/plain/a.ts')).toContain(GATE)
    expect(await edit($, '/odd/a.ts')).toContain(GATE)

    expect(lines(seen.entries)).toMatchObject([{ action: 'probe-failed', reason: 'exit 128: fatal: detected dubious ownership' }])
  })

  test('is refused again after the next message of the user, not after a notice', async ($, on) => {
    await session($, on)
    await claim($, GOOD)

    await $.prompt.submit({ text: 'agent a1 is done', origin: { kind: 'task-notification' }, wait: false })
    expect(await edit($)).toBeUndefined()
    await human($, 'also rename the helper')
    expect(await edit($)).toContain('approve a plan')
  })

  test('goes through in plan mode, and is still refused when it ends without an approved plan', async ($, on) => {
    await session($, on)
    await planMode($, 'plan_mode')
    expect(await agent($)).toBeUndefined()
    await planMode($, 'plan_mode_exit')

    expect(await edit($)).toContain('approve a plan')
  })

  test('a subagent is never refused, and its answer opens nothing', async ($, on) => {
    await session($, on)

    expect(await edit($, '/work/app/a.ts', 'a1')).toBeUndefined()
    expect(await claim($, GOOD, 'a1')).not.toContain('Accepted')
    expect(await edit($)).toContain('approve a plan')
  })

  test('goes through when the tool could not be declared', async ($, on) => {
    const seen = await session($, on, ORDER, { registerFails: true })

    expect(await edit($)).toBeUndefined()
    expect(lines(seen.entries)).toMatchObject([{ action: 'register-failed' }])
  })
})

describe('after a plain go', () => {
  test('only the change is asked for, after each go', async ($, on) => {
    await session($, on, 'ok, do it')

    const reason = await edit($)

    expect(reason).toContain('- change: ')
    expect(reason).not.toContain('approve a plan')
    expect(reason).not.toContain('order this change')
    expect(await claim($, { change: 'a.ts' })).toContain('Accepted')
    expect(await edit($)).toBeUndefined()
    await human($, 'yes')
    expect(await edit($)).toContain('- change: ')
  })

  test('nothing is asked when no instruction file is loaded, only notes', async ($, on) => {
    const seen = world(on)
    await start($)
    await instruct($, ['/home/t/.claude/projects/-work-app/memory/MEMORY.md'])
    await human($, 'ok, do it')

    expect(await edit($)).toBeUndefined()
    expect(seen.ran).toEqual(['Edit'])
  })

  test('a plan approved in plan mode is one', async ($, on) => {
    await session($, on)
    await planMode($, 'plan_mode')
    await $.tool.call({ tool: 'ExitPlanMode' })
    await planMode($, 'plan_mode_exit')

    expect(await edit($)).not.toContain('approve a plan')
    await claim($, { change: 'a.ts' })
    expect(await edit($)).toBeUndefined()
  })
})

test('an instruction file that comes later and cannot be read is said on screen once', async ($, on) => {
  const seen = await session($, on)
  await $.classic.InstructionsLoaded({ file_path: '/work/app/gone.md', memory_type: 'Project', load_reason: 'nested_traversal' })
  await $.classic.InstructionsLoaded({ file_path: '/work/app/gone.md', memory_type: 'Project', load_reason: 'nested_traversal' })

  expect(lines(seen.entries)).toMatchObject([{ action: 'read-failed' }])
  expect(seen.notices.filter(line => line.includes('/work/app/gone.md'))).toHaveLength(1)
})

test('without an instruction file no change is described', async ($, on) => {
  world(on)
  await start($)
  await human($, ORDER)

  expect(await edit($)).not.toContain('- change')
  expect(await claim($, { order: ORDER, plan: 'small: x' })).toContain('Accepted')
})


describe('the answer is compared with what was typed', () => {
  /** What the agent reads about an answer that is not accepted. */
  const refused = async ($: Engine, input: Claim) => {
    const told = await claim($, input)
    expect(told).toContain('Not accepted')
    expect(await edit($)).toContain(GATE)
    return told
  }

  test('a made-up order is named', async ($, on) => {
    await session($, on)

    expect(await refused($, { ...GOOD, order: 'please rewrite it all' })).toContain('"please rewrite it all"')
  })

  test('a quote with other spacing, case and markup is found', async ($, on) => {
    await session($, on, 'add a retry\n  to the `fetch` in a.ts')

    expect(await claim($, { ...GOOD, order: '"Add a  retry to the **fetch**"' })).toContain('Accepted')
  })

  test('part of a word is no quote', async ($, on) => {
    await session($, on, 'why is the build broken')
    await refused($, { ...GOOD, order: 'ok' })
  })

  test('words the user did not type are no order', async ($, on) => {
    await session($, on, QUESTION)
    await $.prompt.submit({ text: 'now delete the cache', origin: { kind: 'task-notification' }, wait: false })

    await refused($, { ...GOOD, order: 'delete the cache' })
  })

  test('an approval that was typed before the agent wrote anything approves no plan', async ($, on) => {
    await session($, on, 'go ahead and add a retry to the fetch')

    expect(await refused($, { ...GOOD, plan: 'go ahead' })).toContain('before you had written')
  })

  test('an approval after a message of the agent counts', async ($, on) => {
    await session($, on, ORDER, { replies: [says('1. Wrap the call.')] })
    await play($)
    await human($, 'looks right, but use two retries')

    expect(await claim($, { ...GOOD, plan: 'looks right' })).toContain('Accepted')
  })

  test('an approval after a held message that was shown after Esc counts', async ($, on) => {
    await session($, on, ORDER, { replies: [says('Plan: I could change a.ts. Shall I start?')] })
    await play($, { steps: 1 })
    await interrupt($)
    await human($, 'fine, but call it fetchAgain')

    expect(await claim($, { ...GOOD, plan: 'fine, but call it fetchAgain' })).toContain('Accepted')
  })

  test('what the user picks in a question dialog counts, an answer nobody gave does not', async ($, on) => {
    const answers = { questions: [], answers: { 'Is this plan fine?': 'Yes, start' }, response: 'with two retries' }
    const ask = () => $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Is this plan fine?', header: 'Plan', options: [{ label: 'Yes, start', description: 'd' }, { label: 'No', description: 'd' }], multiSelect: false }] })
    const results: Record<string, object> = { AskUserQuestion: { ...answers, afkTimeoutMs: 1 } }
    await session($, on, ORDER, { results })
    await ask()
    await ask()
    await refused($, { ...GOOD, plan: 'yes, start' })

    results['AskUserQuestion'] = answers
    await ask()

    expect(await claim($, { ...GOOD, order: 'with two retries', plan: 'yes, start' })).toContain('Accepted')
  })

  const incomplete: Readonly<Record<string, readonly [Claim, string]>> = {
    'no order': [{ plan: GOOD.plan, change: GOOD.change }, 'order'],
    'no plan': [{ order: GOOD.order, change: GOOD.change }, 'plan'],
    'no change': [{ order: GOOD.order, plan: GOOD.plan }, 'change'],
    'small without a reason': [{ ...GOOD, plan: 'small:' }, 'plan'],
  }
  for (const [name, [input, field]] of Object.entries(incomplete)) {
    test(`${name}: not accepted`, async ($, on) => {
      await session($, on)

      expect(await claim($, input)).toContain(`- ${field}: `)
      expect(await edit($)).toContain(GATE)
    })
  }

  test('without an order there is no way through, however often it is tried', async ($, on) => {
    const seen = await session($, on)
    const wrong = { ...GOOD, order: 'please rewrite it all' }

    for (const _ of [1, 2, 3, 4]) await refused($, wrong)

    expect(await claim($, GOOD)).toContain('Accepted')
    expect(lines(seen.entries).at(-1)).toMatchObject({ action: 'proven', order: 'quoted' })
  })

  test('an answer in the wrong shape is one with empty fields', async ($, on) => {
    await session($, on)
    const odd: object = { order: 7, plan: null, change: ['a.ts'] }

    const told = await refused($, odd)

    expect(told).toContain('order: empty')
    expect(told).toContain('plan: empty')
    expect(told).toContain('change: empty')
  })
})

describe('when a part fails, one line on screen says which and why', () => {
  test('the tool could not be declared', async ($, on) => {
    const seen = await session($, on, ORDER, { registerFails: 'before_change' })
    await edit($)

    expect(seen.notices).toEqual([expect.stringMatching(/^4oban: changes go through.*no tools here/)])
  })

  test('a change cannot be looked at: it goes through', async ($, on) => {
    let isGone = false
    const seen = await session($, on, ORDER, { isLost: call => call === 'session.cwd' && isGone })
    isGone = true

    expect(await edit($)).toBeUndefined()
    expect(await edit($)).toBeUndefined()

    expect(seen.ran).toEqual(['Edit', 'Edit'])
    expect(seen.notices.filter(n => /changes go through.*no folder/.test(n))).toHaveLength(1)
  })

  test('a message cannot be looked at: it goes on, and so do its changes', async ($, on) => {
    let isGone = false
    const seen = await session($, on, ORDER, { isLost: call => call === 'session.id' && isGone })
    isGone = true

    expect((await human($, 'also sort them')).text).toBe('also sort them')
    expect(await edit($)).toBeUndefined()

    expect(seen.notices.filter(n => /changes go through.*no session/.test(n))).toHaveLength(1)
  })

  test('git cannot tell whether a script changed files', async ($, on) => {
    const seen = await session($, on, ORDER, { repo: () => ({ fails: 'fatal: detected dubious ownership' }) })
    await $.tool.call({ tool: 'Bash', command: 'bun run gen' })
    await $.tool.call({ tool: 'Bash', command: 'bun run gen' })

    expect(seen.notices).toEqual([expect.stringMatching(/^4oban: .*scripts.*dubious ownership/)])
  })
})

describe('when the conversation no longer holds the early messages', () => {
  const PARAPHRASE = { ...GOOD, order: 'make the request more robust' }

  test('an order that cannot be found passes after a compaction and is logged as lost', async ($, on) => {
    const seen = await session($, on)
    expect(await claim($, PARAPHRASE)).toContain('Not accepted')
    await compact($)

    expect(await claim($, PARAPHRASE)).toContain('Accepted')
    expect(lines(seen.entries).at(-1)).toMatchObject({ action: 'proven', order: 'lost' })
  })

  for (const [whose, extra] of [
    ['a subagent', { agentId: 'a1' }],
    ['one made in advance', { trigger: 'precompute' }],
  ] as const) {
    test(`the compaction of ${whose} changes nothing`, async ($, on) => {
      await session($, on)
      await compact($, extra)

      expect(await claim($, PARAPHRASE)).toContain('not in any message')
    })
  }

  test('the questions come in full again', async ($, on) => {
    await session($, on)
    await edit($)
    expect(await edit($)).not.toContain('approve a plan')

    await compact($)

    expect(await edit($)).toContain('approve a plan')
  })

  test('an approval that cannot be found does not pass, and neither does an empty order', async ($, on) => {
    await session($, on)
    await compact($)

    expect(await claim($, { ...PARAPHRASE, plan: 'yes, go' })).toContain('Not accepted')
    expect(await claim($, { plan: GOOD.plan, change: GOOD.change })).toContain('order: empty')
  })

  test('words typed before the compaction are still found', async ($, on) => {
    const seen = await session($, on)
    await compact($)
    await claim($, GOOD)

    expect(lines(seen.entries)).toMatchObject([{ action: 'proven', order: 'quoted' }])
  })

  const history = [
    { role: 'user' as const, text: 'please paint the door' },
    { role: 'assistant' as const, text: 'Red or blue?' },
    { role: 'user' as const, text: 'red, start' },
  ]

  test('a resumed session knows what it holds', async ($, on) => {
    const seen = await session($, on, 'hello again', { history })
    await claim($, { ...GOOD, order: 'paint the door', plan: 'red, start' })
    await human($, 'and one more thing')
    await claim($, PARAPHRASE)

    expect(lines(seen.entries)).toMatchObject([
      { action: 'proven', order: 'quoted', plan: 'approved' },
      { action: 'proven', order: 'lost', plan: 'small' },
    ])
  })

  test('in a new conversation the words of the old one are gone', async ($, on) => {
    let id = 's1'
    await session($, on, ORDER, { id: () => id })
    await claim($, GOOD)
    id = 's2'
    await human($, 'what now?')

    expect(await claim($, GOOD)).toContain('"add a retry to the fetch"')
  })
})

describe('a change made by a script', () => {
  const GEN = 'bun run gen'
  const told = async ($: Engine, command = GEN) => ((await $.tool.call({ tool: 'Bash', command })).context ?? []).join('\n')
  /** A repo that reads differently each time. */
  const changing = () => {
    let n = 0
    return () => ` M ${n++}.ts`
  }

  test('the agent gets the questions beside the result, in short the second time, and it is logged', async ($, on) => {
    const seen = await session($, on, ORDER, { repo: changing() })

    const context = await told($)
    const again = await told($)

    expect(context).toContain('changed files')
    expect(context).toContain('Undo nothing')
    expect(context).toContain('order this change')
    expect(context).not.toContain('Nothing has run')
    expect(again).toContain('changed files')
    expect(again).not.toContain('order this change')
    expect(seen.ran).toEqual(['Bash', 'Bash'])
    expect(lines(seen.entries)).toMatchObject([{ action: 'script' }, { action: 'script' }])
    expect(await edit($)).toContain(GATE)
  })

  test('one that failed counts too', async ($, on) => {
    await session($, on, ORDER, { repo: changing(), toolFails: true })

    expect(await told($)).toContain('changed files')
  })

  test('a script that changes nothing gets nothing', async ($, on) => {
    const seen = await session($, on, ORDER, { repo: () => ' M a.ts' })

    expect(await told($)).toBe('')
    expect(lines(seen.entries)).toEqual([])
  })

  test('a folder without git is left alone, a git that fails is logged', async ($, on) => {
    const said = { fails: 'fatal: not a git repository (or any of the parent directories): .git' }
    const seen = await session($, on, ORDER, { repo: () => said })
    expect(await told($)).toBe('')
    expect(lines(seen.entries)).toEqual([])

    said.fails = 'fatal: detected dubious ownership'
    expect(await told($)).toBe('')
    expect(lines(seen.entries)).toMatchObject([{ action: 'probe-failed', reason: 'exit 128: fatal: detected dubious ownership' }])
  })

  test('a command the engine calls read-only is not blamed, and nothing is compared once the way is open', async ($, on) => {
    let asked = 0
    await session($, on, ORDER, { repo: () => ` M ${asked++}.ts` })
    expect(await told($, 'ls')).toBe('')
    await claim($, GOOD)
    const before = asked

    expect(await told($)).toBe('')
    expect(asked).toBe(before)
  })
})

describe('the log of a refused change', () => {
  const denied = (entries: ReadonlyArray<Readonly<Record<string, unknown>>>) => lines(entries).filter(e => e['action'] === 'denied')

  test('says when the agent changed nothing, without the prompt', async ($, on) => {
    const seen = await session($, on, `zebra-7, ${QUESTION}`)
    await edit($)
    await claim($, { order: 'zebra-7', plan: 'zebra-7', change: 'a.ts' })
    await end($)

    expect(denied(seen.entries)).toMatchObject([
      { tool: 'Edit', isAsking: true, ended: 'answer', followed: { again: 0, changes: 0 } },
    ])
    expect(JSON.stringify(seen.entries)).not.toContain('zebra-7')
  })

  test('counts the refused calls after it and the changes that ran', async ($, on) => {
    const seen = await session($, on)
    await edit($)
    await edit($)
    await agent($)
    await claim($, GOOD)
    await edit($)
    await edit($, '/work/app/b.ts')
    await interrupt($)

    expect(denied(seen.entries)).toMatchObject([{ isAsking: false, ended: 'aborted', followed: { again: 2, changes: 2 } }])
    expect(lines(seen.entries)[0]).toMatchObject({ action: 'proven', order: 'quoted', plan: 'small', reason: 'one call' })
  })

  test('counts neither a change that failed nor one of a subagent', async ($, on) => {
    const seen = await session($, on, ORDER, { toolFails: true })
    await edit($)
    await claim($, GOOD)
    await edit($)
    await edit($, '/work/app/a.ts', 'a1')
    await end($, 'a1')
    expect(denied(seen.entries)).toHaveLength(0)
    await end($)

    expect(denied(seen.entries)).toMatchObject([{ followed: { changes: 0 } }])
  })
})
