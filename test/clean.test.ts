import { describe, expect, test } from 'claude-code/testing'

import { redacted } from '../hooks/clean'

/** Every key is made up and put together here, so that no scanner takes this file for a leak. */
const made = (...parts: ReadonlyArray<string>) => parts.join('')
const letters = 'a1B2c3D4e5F6g7H8'
const hex = '0a1b2c3d4e5f6789'

const kept = (lines: ReadonlyArray<readonly [string, string]>) => lines.filter(([line, secret]) => redacted(line).includes(secret)).map(([line]) => line)
const inText = (secret: string): readonly [string, string] => [`The door opens with ${secret} today.`, secret]

describe('a key is cut out', () => {
  test('by its shape', () => {
    const keys = [
      made('sk', '-', letters, letters),
      made('sk', '_live_', letters, letters),
      made('rk', '_test_', letters, letters),
      made('whsec', '_', letters, letters),
      made('ghp', '_', letters, letters),
      made('glpat', '-', letters, letters),
      made('npm', '_', letters, letters, letters),
      made('hf', '_', letters, letters, letters),
      made('xoxb', '-', letters),
      made('hooks.slack', '.com/services/', letters, '/', letters),
      made('AK', 'IA', 'A1B2C3D4E5F6G7H8'),
      made('AS', 'IA', 'A1B2C3D4E5F6G7H8'),
      made('AI', 'za', letters, letters, 'a1b2c3'),
      made('ya29', '.', letters, letters),
      made('GOCSPX', '-', letters, letters),
      made('SG', '.', letters, 'a1b2', '.', letters, 'a1b2'),
      made('123456789', ':AA', letters, letters),
      made('ey', 'J', letters, letters, '.', letters),
      made(hex, hex),
    ]

    expect(kept(keys.map(inText))).toEqual([])
  })

  test('by the name before it', () => {
    const word = 'correcthorse'
    const mixed = 'horse7battery'

    expect(
      kept([
        [`password: ${mixed}`, mixed],
        [`**API key:** ${mixed}`, mixed],
        [`Authorization: Basic ${mixed}`, mixed],
        [`DB_PASS=${word}`, word],
        [`API_KEY="${word}"`, word],
        [`open --token ${word} door`, word],
        [`open --api-key=${word} door`, word],
        [`postgres://home:${word}@localhost/doors`, word],
      ]),
    ).toEqual([])
  })
})

test('text without a key stays as it is', () => {
  const lines = [
    'Never print a key, a token or a password.',
    'Pass the token with --token "$DOOR_TOKEN" or --token <token>.',
    'Set API_KEY=$DOOR_KEY first.',
    'Open https://example.com:8080/doors and read the key figures.',
    'The commit 1a2b3c4 paints the door.',
  ]

  expect(lines.map(redacted)).toEqual(lines)
})
