import { describe, expect, test } from 'claude-code/testing'

import { flagging, isSameText, isStillIn } from '../hooks/detect'
import { calls, play, says, type Setup, start, world } from './world'

const MESSAGE = 'The bridge was up.\n\n- **Two** ferries were `late`.\n- It was probably the wind, should I ask?'
const WIND = 'It was probably the wind, should I ask?'

const readIn = (message: string, sentences: unknown) => flagging(message, '', false).read({ sentences })

describe('what is taken from the answer of the small model', () => {
  test('a sentence of the message with every habit it shows, in one order', () => {
    expect(readIn(MESSAGE, [{ quote: WIND, kinds: ['passive', 'guess'] }])).toEqual([{ quote: WIND, kinds: ['guess', 'passive'] }])
  })

  test('a sentence it copied without its markup, on one line, or cut', () => {
    expect(readIn(MESSAGE, [{ quote: 'Two ferries\nwere late.', kinds: ['guess'] }, { quote: 'It was probably the wind…', kinds: ['guess'] }])).toEqual([
      { quote: 'Two ferries were late.', kinds: ['guess'] },
      { quote: 'It was probably the wind', kinds: ['guess'] },
    ])
  })

  test('no sentence that is not in the message, has no known habit, or is empty', () => {
    expect(readIn(MESSAGE, [{ quote: 'The bridge may fall.', kinds: ['guess'] }, { quote: WIND, kinds: ['rude'] }, { quote: WIND }, { quote: '', kinds: ['guess'] }, { kinds: ['guess'] }, 'x'])).toEqual([])
  })

  test('six sentences at most, the first ones', () => {
    const stops = Array.from({ length: 8 }, (_, i) => `Stop ${i + 1} is probably shut.`)

    expect(readIn(stops.join(' '), stops.map(quote => ({ quote, kinds: ['guess'] })))?.map(f => f.quote)).toEqual(stops.slice(0, 6))
  })

  test('nothing when it has another shape', () => {
    expect([readIn(MESSAGE, undefined), readIn(MESSAGE, 'none'), flagging(MESSAGE, '', false).read(undefined)]).toEqual([undefined, undefined, undefined])
  })
})

describe('what the small model gets', () => {
  const asked = async ($: Parameters<typeof play>[0], on: Parameters<typeof world>[0], setup: Setup, order = 'draw the ferries') => {
    const seen = world(on, setup)
    await start($)
    await $.prompt.submit({ text: order, origin: { kind: 'composer' }, wait: false })
    await play($)
    return seen.searched
  }

  test('is the closing message and what the user said last, once in a turn', async ($, on) => {
    const searched = await asked($, on, { replies: [calls('Read', { file_path: '/a.ts' }, 'I look at the map.'), says(MESSAGE), says('They are drawn.')] })

    expect(searched).toHaveLength(1)
    expect(searched[0]).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low', timeoutMs: 10_000 })
    expect(searched[0]?.prompt).toBe(`<user_message>\ndraw the ferries\n</user_message>\n\n<closing_message>\n${MESSAGE}\n</closing_message>`)
  })

  test('is a long message without its middle', async ($, on) => {
    const [question] = await asked($, on, { replies: [says(`They are drawn. ${'A ferry is a boat. '.repeat(900)}Print it?`)] }, 'a ferry '.repeat(900))

    expect(question?.prompt.length).toBeLessThan(9_800)
    expect(question?.prompt).toContain('<closing_message>\nThey are drawn.')
    expect(question?.prompt).toContain('Print it?\n</closing_message>')
  })
})

describe('when the small model gives no answer', () => {
  for (const [name, said, why] of [
    ['in time', { fails: 'late' }, 'no answer in 10 seconds'],
    ['because of an error', { fails: 'overloaded' }, 'overloaded (529)'],
    ['that can be read', 'All is well.', 'could not be read'],
  ] as const) {
    test(`${name}: a message of a turn without tools goes out, and one line on screen says so once`, async ($, on) => {
      const seen = world(on, { flags: () => said, replies: [says(MESSAGE), says(MESSAGE)] })
      await start($)

      expect((await play($)).shown).toEqual([MESSAGE])
      expect((await play($, { turnId: 'turn-2' })).shown).toEqual([MESSAGE])

      expect(seen.notices).toEqual([expect.stringMatching(/^4oban: guesses, work left to you/)])
      expect(seen.notices[0]).toContain(why)
      expect(seen.entries.map(e => e['action'])).toEqual(['flag-failed', 'flag-failed'])
      expect(seen.status.at(-1)).toBeUndefined()
    })
  }

  test('a message of a turn that used a tool still comes back with the question about the order', async ($, on) => {
    world(on, { flags: () => ({ fails: 'overloaded' }), replies: [calls('Read', { file_path: '/a.ts' }), says(MESSAGE), says(MESSAGE)] })
    await start($)

    const told = (await play($)).calls.at(-1)?.told ?? ''

    expect(told).toContain('Did you do what they asked')
    expect(told).not.toContain('justified')
  })
})

describe('a sentence in a later message', () => {
  test('is found whatever its markup, spacing and case', () => {
    expect(isStillIn('**The** print job is\nstill `running`.', 'the print job is still running.')).toBe(true)
    expect(isStillIn('The print job finished.', 'The print job is still running.')).toBe(false)
  })

  test('is found when a key was cut out of it', () => {
    expect(isStillIn(`The code is ghp_${'a1'.repeat(15)}.`, 'The code is [redacted].')).toBe(true)
  })

  test('a message is the same whatever its markup, spacing and case', () => {
    expect(isSameText('**Done.** All `41` stops', 'done.\nall 41 stops ')).toBe(true)
    expect(isSameText('Done.', 'Done. One more thing.')).toBe(false)
  })
})
