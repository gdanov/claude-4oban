import { expect, test } from 'claude-code/testing'

import { isHeavy } from '../hooks/load'

test('an eval file counts as a single test file', () => {
  const commands = ['bun test ./evals/judge.eval.ts', 'vitest run evals/judge.eval.ts', 'pnpm test src/judge.eval.ts']

  expect(commands.filter(isHeavy)).toEqual([])
})
