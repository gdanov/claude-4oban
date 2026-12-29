import type { EngineInterface, ToolSpec } from 'claude-code'

import { off } from './off'
import { errorText } from './record'

/** Declares a tool of the plugin; false when the session refuses it. */
export async function declared($: EngineInterface, part: 'gate' | 'check', spec: ToolSpec): Promise<boolean> {
  try {
    await $.tool.register(spec)
    return true
  } catch (err) {
    await off($, part, { event: part === 'gate' ? 'start' : 'nudge', action: 'register-failed', reason: errorText(err) })
    return false
  }
}
