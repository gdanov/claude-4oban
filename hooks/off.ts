import type { EngineInterface } from 'claude-code'

import { type Entry, isAbort, record } from './record'
import { OFF, type Part } from './texts'

let shown: ReadonlyArray<Part> = []

/** Says on screen, once in a session, which part of the plugin does not work and why, and logs it each time. That the user stopped the turn is no failure. */
export async function off($: EngineInterface, part: Part, entry: Extract<Entry, { readonly reason: string; readonly action: `${string}-failed` | 'check-refused' }>): Promise<void> {
  const isFailure = !isAbort(entry.reason)
  if (isFailure && !shown.includes(part)) $.ui.log(`4oban: ${OFF[part]}: ${entry.reason}`)
  shown = isFailure ? [...shown, part] : shown
  if (isFailure) await record($, entry)
}
