import { expect, test } from 'claude-code/testing'

import { LOAD_PROBE } from '../hooks/load'
import { world } from './world'

const BUSY = { stdout: '90.00 80.00 60.00 1/100 5\n8\n', exitCode: 0 }
const IDLE = { stdout: '1.00 1.00 1.00 1/100 5\n8\n', exitCode: 0 }
const HEAVY = { tool: 'Bash', command: 'bun test' } as const

test('a heavy command on an overloaded host is refused', async ($, on) => {
  const seen = world(on, { probe: BUSY })

  const result = await $.tool.call(HEAVY)

  expect(result.isError === true ? result.text : result.deny).toContain('Refused')
  expect(seen.ran).toHaveLength(0)
  expect(seen.probes).toEqual([LOAD_PROBE])
  expect(seen.entries).toMatchObject([{ event: 'bash', action: 'denied' }])
})

test('a heavy command on an idle host runs', async ($, on) => {
  const seen = world(on, { probe: IDLE })

  await $.tool.call(HEAVY)

  expect(seen.ran).toEqual(['Bash'])
})

test('a light command is not probed', async ($, on) => {
  const seen = world(on, { probe: BUSY })

  await $.tool.call({ tool: 'Bash', command: 'git status' })

  expect(seen.probes).toHaveLength(0)
  expect(seen.ran).toEqual(['Bash'])
})

test('a probe that cannot run lets the command run and is logged', async ($, on) => {
  const seen = world(on, { probe: 'throws' })

  await $.tool.call(HEAVY)
  await $.tool.call(HEAVY)

  expect(seen.ran).toEqual(['Bash', 'Bash'])
  expect(seen.entries).toMatchObject([{ event: 'bash', action: 'probe-failed' }, { event: 'bash', action: 'probe-failed' }])
  expect(seen.notices).toEqual([expect.stringMatching(/^4oban: heavy commands.*no such program/)])
})

test('a probe that exits non-zero lets the command run and is logged', async ($, on) => {
  const seen = world(on, { probe: { stdout: '', exitCode: 127 } })

  await $.tool.call(HEAVY)

  expect(seen.ran).toEqual(['Bash'])
  expect(seen.entries).toMatchObject([{ action: 'probe-failed', reason: 'exit 127: ' }])
})
