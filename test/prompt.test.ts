import { describe, expect, test } from 'claude-code/testing'

import { type Mood, moodOf } from '../hooks/mood'
import { world } from './world'

const typed = (text: string) => ({ text, origin: { kind: 'composer' as const }, wait: false })

describe('the mood of a prompt', () => {
  const prompts: Readonly<Record<Mood, ReadonlyArray<string>>> = {
    angry: [
      'the fucking door is blue',
      'wtf, a blue door',
      'ffs, the other door',
      'what a load of crap',
      'damn, it is upside down',
      'only an idiot paints a map like that',
      'the map is garbage',
      'this is nonsense',
      'I already told you the door is blue',
      "I've asked you for one map",
      'I said to you that it is the left one',
      'how many times must I draw it',
      'I said it a million times',
      'every single time I open the door it squeaks',
      'once again the wrong colour',
      'blue, not green!!',
      'THAT DOOR IS BLUE',
    ],
    confused: [
      "I don't understand the second map",
      "I don't get it",
      'now I am confused',
      'the legend is confusing',
      'that makes no sense',
      'what does it mean',
      'what do these mean',
      'what are those',
      "what's this",
      'wtf is a legend',
      'huh, a second door',
      'two doors??',
      '"the hinge is seated" what',
      "'a stop without a line'?",
    ],
    calm: ['paint the door blue', 'tune the garbage collector', 'what is the time', 'the "blue" door, please', 'I told them it is blue', '/review this stupid door', `${'a long letter about doors, '.repeat(40)}damn`],
  }
  for (const [mood, texts] of Object.entries(prompts)) {
    test(`${mood} ones are read as ${mood}`, () => expect(texts.filter(text => moodOf(text) !== mood)).toEqual([]))
  }
})

test('an angry prompt gets context and keeps its text', async ($, on) => {
  const seen = world(on)

  const result = await $.prompt.submit(typed('the fucking hinge came off again'))

  expect(result.text).toBe('the fucking hinge came off again')
  expect(result.context?.join('\n')).toContain('Start with the fix or the fact')
  expect(result.context?.join('\n')).toContain('no apology')
  expect(seen.entries).toMatchObject([{ event: 'prompt', mood: 'angry', action: 'context-added' }])
})

test('a confused prompt gets the plain-explanation context', async ($, on) => {
  world(on)

  const result = await $.prompt.submit(typed('what do these mean?'))

  expect(result.context?.join('\n')).toContain('at most four plain sentences')
  expect(result.context?.join('\n')).toContain('do that too')
})

test('a calm prompt gets nothing', async ($, on) => {
  const seen = world(on)

  expect((await $.prompt.submit(typed('add a timer to the oven page'))).context).toBeUndefined()
  expect(seen.entries).toMatchObject([{ mood: 'calm', action: 'logged' }])
})

test('a slash command gets no context', async ($, on) => {
  world(on)

  const result = await $.prompt.submit({ ...typed('/review the fucking hinge'), command: { name: 'review', args: 'the fucking hinge' } })

  expect(result.context).toBeUndefined()
})

test('a prompt no person typed gets no context and no log', async ($, on) => {
  const seen = world(on)

  const result = await $.prompt.submit({ text: 'the fucking hinge came off', origin: { kind: 'task-notification' }, wait: false })

  expect(result.context).toBeUndefined()
  expect(seen.entries).toHaveLength(0)
})

test('the log holds the mood, never the prompt text', async ($, on) => {
  const seen = world(on)

  await $.prompt.submit(typed('who drew this fucking zebra'))

  expect(JSON.stringify(seen.entries)).not.toContain('zebra')
})

test('a failing log write breaks nothing and is shown once', async ($, on) => {
  const seen = world(on, { logFails: true })

  const first = await $.prompt.submit(typed('fuck, the lid is stuck'))
  await $.prompt.submit(typed('still stuck, you idiot'))

  expect(first.context).toHaveLength(1)
  expect(seen.notices).toHaveLength(1)
  expect(seen.notices[0]).toContain('disk full')
})
