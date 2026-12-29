import { type Engine, expect, test } from 'claude-code/testing'

import { calls, play, says, world } from './world'

const ask = (question: string, agentId?: string) => ({
  tool: 'AskUserQuestion' as const,
  questions: [{ question, header: 'Library', options: [{ label: 'dayjs', description: 'small' }, { label: 'luxon', description: 'larger' }], multiSelect: false }],
  ...(agentId === undefined ? {} : { agentId }),
})
const LIBRARY = 'Which date library should we use?'

const denied = (r: Awaited<ReturnType<typeof attempt>>) => r.deny ?? (r.isError === true ? String(r.text) : undefined)
const attempt = ($: Engine, question: string, agentId?: string) => $.tool.call(ask(question, agentId))

const planMode = ($: Engine, type: 'plan_mode' | 'plan_mode_exit', agentId?: string) =>
  $.prompt.attachment({ type, text: 'plan', origin: { kind: 'engine' }, ...(agentId === undefined ? {} : { agentId }) })

test('the first question of a turn is returned, the second is asked', async ($, on) => {
  const seen = world(on)

  expect(denied(await attempt($, LIBRARY))).toContain('decide yourself')
  expect(denied(await attempt($, LIBRARY))).toBeUndefined()

  expect(seen.ran).toEqual(['AskUserQuestion'])
  expect(seen.entries).toMatchObject([
    { event: 'question', action: 'returned', sentences: [{ quote: LIBRARY }] },
    { event: 'question', action: 'asked' },
  ])
})

test('the first question of the next turn is returned again', async ($, on) => {
  const seen = world(on, { replies: [calls('Read', {}), says('Done.')] })

  await attempt($, LIBRARY)
  await play($, { turnId: 'turn-2', steps: 1 })

  expect(denied(await attempt($, LIBRARY))).toContain('decide yourself')
  expect(seen.ran).toEqual(['Read'])
})

test('the reason names an open choice in the plan, and leaves to the user what only they know', async ($, on) => {
  world(on)

  const reason = denied(await attempt($, 'Push the branch now?'))

  expect(reason).toContain('goes into the plan as your choice')
  expect(reason).toContain('If only they can know it, ask again')
  expect(reason).toContain('has not seen this question')
})

test('in plan mode every question is asked', async ($, on) => {
  const seen = world(on)

  await planMode($, 'plan_mode')
  expect(denied(await attempt($, LIBRARY))).toBeUndefined()
  await planMode($, 'plan_mode_exit', 'a1')
  expect(denied(await attempt($, LIBRARY))).toBeUndefined()
  await planMode($, 'plan_mode_exit')
  expect(denied(await attempt($, LIBRARY))).toContain('decide yourself')

  expect(seen.ran).toHaveLength(2)
  expect(seen.entries).toHaveLength(1)
})

test('a question of a subagent is left alone', async ($, on) => {
  const seen = world(on)

  expect(denied(await attempt($, LIBRARY, 'a1'))).toBeUndefined()
  expect(seen.entries).toEqual([])
})
