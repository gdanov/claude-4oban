import type { TurnStepChunk } from 'claude-code'
import { describe, type Engine, expect, test } from 'claude-code/testing'

import { callsAll, claim, GATE, human, instruct, read, request, start, textOf, world } from './world'

const ORDER = 'add a retry to the fetch in a.ts'
const EDIT = ['Edit', { file_path: '/work/app/a.ts', old_string: 'a', new_string: 'b' }] as const
const WRITE = ['Write', { file_path: '/work/app/b.ts', content: 'x' }] as const
const READ = ['Read', { file_path: '/a.ts' }] as const

const session = async ($: Engine, on: Parameters<typeof world>[0], reply: ReturnType<typeof callsAll>, setup: Parameters<typeof world>[1] = {}) => {
  const seen = world(on, { ...setup, replies: [reply] })
  await start($)
  await instruct($, { '/r/a.md': '# A\nAlways look left first.' })
  await human($, ORDER)
  return seen
}
const starts = (entries: ReadonlyArray<Readonly<Record<string, unknown>>>) => entries.filter(e => e['event'] === 'start')
const tools = (chunks: ReadonlyArray<TurnStepChunk>) => chunks.flatMap(c => (c.kind === 'tool' ? [c.name] : []))

describe('a reply with several calls while changes are refused', () => {
  test('ends after the first change, and the rest is never written', async ($, on) => {
    const seen = await session($, on, callsAll(READ, EDIT, WRITE, WRITE))

    const { chunks, result } = await read($.turn.step(request()))

    expect(tools(chunks)).toEqual(['Read', 'Edit'])
    expect(chunks.at(-1)).toEqual({ kind: 'stop', stopReason: 'tool_use', usage: null })
    expect(result).toEqual({
      turnId: 'turn-1',
      index: 0,
      answer: '',
      toolUses: [{ name: 'Read', input: READ[1] }, { name: 'Edit', input: EDIT[1] }],
      stopReason: 'tool_use',
      usage: null,
    })
    expect(tools(seen.written)).toEqual(['Read', 'Edit', 'Write'])
    expect(seen.written.at(-1)?.kind).toBe('tool')
    expect(seen.stopped).toEqual(['turn-1'])
    expect(starts(seen.entries)).toMatchObject([{ action: 'cut', tool: 'Edit' }])
  })

  test('text after the change ends it too, the text before stays', async ($, on) => {
    const { chunks } = callsAll(EDIT)
    const before: TurnStepChunk = { kind: 'text', index: 0, text: 'I start.' }
    const after: TurnStepChunk = { kind: 'text', index: 2, text: 'Done.' }
    await session($, on, { chunks: [before, ...chunks.slice(0, -1), after, ...chunks.slice(-1)] })

    const step = await read($.turn.step(request()))

    expect(textOf(step.chunks)).toBe('I start.')
    expect(step.result).toMatchObject({ answer: 'I start.', toolUses: [{ name: 'Edit' }] })
  })

  const whole: Readonly<Record<string, readonly [ReturnType<typeof callsAll>, Parameters<typeof world>[1]?]>> = {
    'the change comes last': [callsAll(READ, EDIT)],
    'the agent answers the questions in the same reply': [callsAll([GATE, { order: ORDER }], EDIT, WRITE)],
    'the changes are to ignored files': [callsAll(EDIT, WRITE), { ignored: () => true }],
    'nothing changes': [callsAll(READ, READ)],
    'a call has no readable input': [{ chunks: callsAll(EDIT, WRITE).chunks.map(c => (c.kind === 'input' ? { ...c, json: '{"file' } : c)) }],
  }
  for (const [name, [reply, setup]] of Object.entries(whole)) {
    test(`${name}: it stays whole`, async ($, on) => {
      const seen = await session($, on, reply, setup)

      const { chunks } = await read($.turn.step(request()))

      expect(chunks).toMatchObject(reply.chunks)
      expect(starts(seen.entries)).toEqual([])
    })
  }

  test('when something fails while the request is stopped, the model is not asked again', async ($, on) => {
    const seen = await session($, on, { ...callsAll(EDIT, WRITE), failsToStop: 'still open' })

    const { chunks } = await read($.turn.step(request()))

    expect(tools(chunks)).toEqual(['Edit'])
    expect(chunks.at(-1)).toMatchObject({ kind: 'stop', stopReason: 'tool_use' })
    expect(tools(seen.written)).toEqual(['Edit', 'Write'])
  })

  test('it stays whole once the way is open, and for a subagent', async ($, on) => {
    const reply = callsAll(EDIT, WRITE)
    const seen = world(on, { replies: [reply, reply] })
    await start($)
    await human($, ORDER)

    expect(tools((await read($.turn.step(request({ turnId: 'sub-1', agentId: 'a1' })))).chunks)).toHaveLength(2)
    await claim($, { order: ORDER, plan: 'small: x' })
    expect(tools((await read($.turn.step(request()))).chunks)).toHaveLength(2)
    expect(starts(seen.entries)).toMatchObject([{ action: 'proven' }])
  })
})
