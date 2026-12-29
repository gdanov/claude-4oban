import { describe, type Engine, expect, test } from 'claude-code/testing'

import { play, says, type Setup, world } from './world'

const typed = (text: string) => ({ text, origin: { kind: 'composer' as const }, wait: false })
const told = ({ context }: { readonly context?: ReadonlyArray<string> | undefined }): string => (context ?? []).join('\n')

const ORDERED = 'Do their words order it?'
const PLANNED = 'Have they seen your plan'
const RULED = 'What do their rules want to happen first?'
const asksIn = (context: ReadonlyArray<string> | undefined) => [ORDERED, PLANNED, RULED].filter(ask => context?.join('\n').includes(ask))

/** A world in which the small model hears the same in every message. */
const hearing = (mood: string, asks = 'work', more: Setup = {}): Setup => ({ hears: () => ({ mood, asks }), ...more })

test('an annoyed message gets a note and keeps its text', async ($, on) => {
  const seen = world(on, hearing('annoyed'))

  const result = await $.prompt.submit(typed('the hinge came off again'))

  expect(result.text).toBe('the hinge came off again')
  expect(told(result)).toContain('Start with the fix or the fact')
  expect(told(result)).toContain('no apology')
  expect(seen.entries).toMatchObject([{ event: 'prompt', mood: 'annoyed', asks: 'work', action: 'logged' }])
})

test('a confused message gets the note about a plain explanation', async ($, on) => {
  world(on, hearing('confused', 'answer'))

  const result = await $.prompt.submit(typed('what do these mean?'))

  expect(told(result)).toContain('at most four plain sentences')
  expect(told(result)).toContain('do that too')
})

test('every message a person typed brings the questions before a change, and keeps its text', async ($, on) => {
  const seen = world(on)

  const result = await $.prompt.submit(typed('add a timer to the oven page'))

  expect(result.text).toBe('add a timer to the oven page')
  expect(result.context).toHaveLength(1)
  expect(asksIn(result.context)).toEqual([ORDERED, PLANNED, RULED])
  expect(told(result)).not.toContain('reads like a question')
  expect(seen.entries).toMatchObject([{ mood: 'calm', asks: 'work', action: 'logged' }])
})

test('a question is said to read like one, and a plain go is asked only about the rules', async ($, on) => {
  world(on, { hears: prompt => ({ mood: 'calm', asks: prompt.includes('why') ? 'answer' : 'go' }) })

  expect(told(await $.prompt.submit(typed('why is the oven page slow?')))).toMatch(/^This message reads like a question/)
  expect(asksIn((await $.prompt.submit(typed('yes, go ahead'))).context)).toEqual([RULED])
})

describe('what the small model gets', () => {
  const part = (tag: string, text = '') => text.slice(text.indexOf(`<${tag}>`) + tag.length + 2, text.indexOf(`</${tag}>`)).trim()

  test('is the message and the end of what the agent said last, once for each message', async ($, on) => {
    const seen = world(on, { replies: [says(`The oven is warm. ${'It has a door. '.repeat(60)}Shall I close it?`)] })
    await $.prompt.submit(typed('is the oven warm?'))
    await play($)

    await $.prompt.submit(typed('yes'))

    expect(seen.heard).toHaveLength(2)
    expect(seen.heard[1]).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low', timeoutMs: 6_000 })
    expect(part('user_message', seen.heard[0]?.prompt)).toBe('is the oven warm?')
    expect(part('user_message', seen.heard[1]?.prompt)).toBe('yes')
    expect(part('agent_said', seen.heard[1]?.prompt)).toMatch(/^….*Shall I close it\?$/)
    expect(part('agent_said', seen.heard[1]?.prompt)).not.toContain('The oven is warm')
  })

  test('is a long message without its middle, and no key', async ($, on) => {
    const seen = world(on)

    await $.prompt.submit(typed(`paint it, the code is ghp_${'a1'.repeat(15)}. ${'A door is a door. '.repeat(400)}Then shut it.`))

    const message = part('user_message', seen.heard[0]?.prompt)
    expect(message.length).toBeLessThan(3_100)
    expect(message).toStartWith('paint it, the code is [redacted]')
    expect(message).toEndWith('Then shut it.')
  })
})

describe('when the small model gives no answer', () => {
  for (const [name, said, why] of [
    ['in time', { fails: 'late' }, 'no answer in 6 seconds'],
    ['because of an error', { fails: 'overloaded' }, 'overloaded (529)'],
    ['because it is blocked', { fails: 'refused' }, 'blocked'],
    ['that can be read', 'They sound fine.', 'could not be read'],
    ['with a mood it was given', { mood: 'hungry', asks: 'work' }, 'could not be read'],
    ['about what is asked', { mood: 'annoyed' }, 'could not be read'],
  ] as const) {
    test(`${name}: all the questions come, no note, and one line on screen says so once`, async ($, on) => {
      const seen = world(on, { hears: () => said })

      const first = await $.prompt.submit(typed('yes'))
      await $.prompt.submit(typed('yes'))

      expect(first.context).toHaveLength(1)
      expect(asksIn(first.context)).toEqual([ORDERED, PLANNED, RULED])
      expect(seen.notices).toEqual([expect.stringContaining(why)])
      expect(seen.entries.filter(e => e['action'] === 'hear-failed')).toHaveLength(2)
      expect(seen.entries.filter(e => e['action'] === 'logged').map(e => e['mood'])).toEqual([undefined, undefined])
    })
  }

  test('because the user pressed Esc: no line on screen', async ($, on) => {
    const seen = world(on, { hears: () => ({ fails: 'aborted' }) })

    expect(asksIn((await $.prompt.submit(typed('yes'))).context)).toEqual([ORDERED, PLANNED, RULED])
    expect(seen.notices).toEqual([])
  })
})

test('the status line says that the message is read, and is empty afterwards', async ($, on) => {
  const seen = world(on)

  await $.prompt.submit(typed('add a timer'))

  expect(seen.status).toEqual([expect.stringContaining('reading your message'), undefined])
})

const planMode = ($: Engine) => $.prompt.attachment({ type: 'plan_mode', text: 'plan', origin: { kind: 'engine' } })

test('in plan mode there are no questions', async ($, on) => {
  world(on)
  await planMode($)

  expect((await $.prompt.submit(typed('add a timer to the oven page'))).context).toBeUndefined()
})

test('in plan mode a note about the mood still comes', async ($, on) => {
  world(on, hearing('annoyed'))
  await planMode($)

  const result = await $.prompt.submit(typed('the other oven'))

  expect(result.context).toHaveLength(1)
  expect(told(result)).toContain('Start with the fix')
})

test('a slash command brings all the questions, and no model reads it', async ($, on) => {
  const seen = world(on, hearing('annoyed', 'go'))

  const result = await $.prompt.submit({ ...typed('/review the hinge'), command: { name: 'review', args: 'the hinge' } })

  expect(result.context).toHaveLength(1)
  expect(asksIn(result.context)).toEqual([ORDERED, PLANNED, RULED])
  expect(seen.heard).toHaveLength(0)
})

test('a prompt that cannot be looked at goes on, and one line on screen says so', async ($, on) => {
  const seen = world(on, { isLost: call => call === 'session.id' })

  const result = await $.prompt.submit(typed('add a timer to the oven page'))

  expect(result.text).toBe('add a timer to the oven page')
  expect(seen.notices.filter(n => /without the questions.*no session/.test(n))).toHaveLength(1)
})

test('a prompt no person typed gets no context and no log', async ($, on) => {
  const seen = world(on)

  const result = await $.prompt.submit({ text: 'the fucking hinge came off', origin: { kind: 'task-notification' }, wait: false })

  expect(result.context).toBeUndefined()
  expect(seen.entries).toHaveLength(0)
  expect(seen.heard).toHaveLength(0)
})

test('the log holds the mood, never the prompt text', async ($, on) => {
  const seen = world(on, hearing('annoyed'))

  await $.prompt.submit(typed('who drew this fucking zebra'))

  expect(JSON.stringify(seen.entries)).not.toContain('zebra')
})

test('a failing log write breaks nothing and is shown once', async ($, on) => {
  const seen = world(on, hearing('annoyed', 'work', { logFails: true }))

  const first = await $.prompt.submit(typed('fuck, the lid is stuck'))
  await $.prompt.submit(typed('still stuck, you idiot'))

  expect(first.context).toHaveLength(2)
  expect(seen.notices).toHaveLength(1)
  expect(seen.notices[0]).toContain('disk full')
})

describe('the log file', () => {
  const old = `${JSON.stringify({ event: 'prompt', action: 'logged', mood: 'calm' })}\n`

  test('keeps what an earlier run of the session wrote', async ($, on) => {
    const seen = world(on, { log: old })

    await $.prompt.submit(typed('add a timer'))
    await $.prompt.submit(typed('add a bell'))

    expect(seen.log().startsWith(old)).toBe(true)
    expect(seen.log().trimEnd().split('\n')).toHaveLength(3)
  })

  test('gets every line when several are written at the same time', async ($, on) => {
    const seen = world(on)

    await Promise.all(['a', 'b', 'c', 'd'].map(name => $.prompt.submit(typed(`add ${name}`))))

    expect(seen.log().trimEnd().split('\n')).toHaveLength(4)
  })
})
