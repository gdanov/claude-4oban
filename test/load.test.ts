import { describe, expect, test } from 'claude-code/testing'

import { isHeavy } from '../hooks/load'

const expectAll = (commands: ReadonlyArray<string>, heavy: boolean) =>
  expect(commands.filter(command => isHeavy(command) !== heavy)).toEqual([])

describe('isHeavy', () => {
  test('a whole suite started by a runner is heavy', () =>
    expectAll(
      [
        'vitest',
        'npx vitest run --reporter=dot',
        './node_modules/.bin/vitest run -c slow.config.ts',
        'pnpm exec jest --ci',
        'bunx playwright test --project chromium',
        'bun test',
        'bun test --timeout 20000',
        'bun test ./test/load',
        'bun run test',
        'pnpm test',
        'npm run test:unit',
        'yarn test',
        'pnpm --filter web test',
        'pnpm vitest run src/server',
        'bun --bun run vitest run',
      ],
      true,
    ))

  test('a build, typecheck or gate of all packages is heavy', () =>
    expectAll(
      [
        'pnpm -r build',
        'pnpm --recursive typecheck',
        'pnpm -r --workspace-concurrency=2 run test',
        "pnpm --filter './packages/*' build",
        'turbo run build',
        'pnpm turbo typecheck --force',
        'npx turbo gate',
        'pnpm gate',
        'bun run gate',
      ],
      true,
    ))

  test('a load test is heavy', () =>
    expectAll(
      [
        'k6 run load/smoke.js',
        'npx autocannon -c 100 http://localhost:3000',
        'wrk -t8 -c200 -d30s http://localhost:8080/',
        'stress --cpu 8 --timeout 60',
        'stress-ng --cpu 4',
      ],
      true,
    ))

  test('a heavy command behind wrappers and shell syntax is heavy', () =>
    expectAll(
      [
        'cd /srv/app && pnpm test 2>&1 | tail -5',
        'CI=1 NODE_OPTIONS="--max-old-space-size=4096" pnpm test',
        'timeout 300 bun test > out.txt 2>&1',
        'direnv exec /srv/app pnpm test:e2e',
        'nice -n 10 env FOO=1 vitest run',
        "bash -c 'pnpm -r test'",
        'for i in 1 2 3; do bun test; done',
        'out=$(pnpm test 2>&1); echo "$out"',
        'git status\npnpm test',
        'pnpm \\\n  -r test',
      ],
      true,
    ))

  test('a runner pointed at test files is not heavy', () =>
    expectAll(
      [
        'vitest run src/auth/login.test.ts',
        'npx jest src/a.spec.tsx -t "rejects"',
        'bun test test/load.test.ts',
        'bun test ./test/load.test.ts ./test/judge.test.ts --timeout 5000',
        'pnpm exec playwright test e2e/login.spec.ts:42 --project chromium',
        'pnpm test -- src/a.test.ts',
        'pnpm --filter web test src/a.test.ts',
        'vitest run tests/unit/parse.ts --maxWorkers 2',
      ],
      false,
    ))

  test('a runner started through node is heavy', () =>
    expectAll(
      [
        'node node_modules/vitest/vitest.mjs run -c config/ci.config.ts',
        'node --max-old-space-size=4096 ./node_modules/.bin/jest',
      ],
      true,
    ))

  test('a test file beside a whole directory is heavy', () =>
    expectAll(['vitest run src/api test/load.test.ts'], true))

  test('runs limited to what a change touches are not heavy', () =>
    expectAll(
      [
        'pnpm test:related src/auth/login.ts',
        'pnpm test:changed',
        'vitest related src/auth/login.ts --run',
        'vitest run --changed',
        'jest --onlyChanged',
        'node node_modules/vitest/vitest.mjs run src/a.test.ts',
        'vitest run -c config/small.config.ts src/a.test.ts',
      ],
      false,
    ))

  test('version, help and list calls are not heavy', () =>
    expectAll(
      [
        'vitest --version',
        'jest --help',
        'npx playwright test --list',
        'jest --listTests',
        'vitest list',
        'k6 version',
        'wrk -v',
        'bun test --help',
      ],
      false,
    ))

  test('a command that only mentions a runner is not heavy', () =>
    expectAll(
      [
        'grep -rn "bun test" docs/',
        'rg vitest package.json | head',
        'cat vitest.config.ts',
        "echo 'run pnpm test next'",
        'git commit -m "fix: make pnpm test pass; bun test too"',
        "git commit -F - <<'EOF'\nfix: oven\n\npnpm test\nEOF",
        'ls node_modules/.bin/jest',
        'pnpm add -D vitest',
        'which playwright k6',
        'ps -ef | grep "jest|vitest"',
        'pkill -f vitest',
        '# pnpm test\ngit log --oneline',
        'bun run scripts/seed.ts',
        'pnpm build',
        'bun install',
        'playwright install chromium',
        'toString vitest',
        'node constructor',
      ],
      false,
    ))
})

