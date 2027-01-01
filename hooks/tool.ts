import type { EngineInterface, ToolSpec } from 'claude-code'

import { off } from './off'
import { errorText } from './record'

/** Declares a tool that a part of the plugin works with; false when the session refuses it. */
export async function declared($: EngineInterface, spec: ToolSpec, part: 'check' | 'room'): Promise<boolean> {
  try {
    await $.tool.register(spec)
    return true
  } catch (err) {
    await off($, part, { event: part === 'check' ? 'nudge' : 'session', action: 'register-failed', reason: errorText(err) })
    return false
  }
}
