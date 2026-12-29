import type { EngineInterface, ToolSpec } from 'claude-code'

import { off } from './off'
import { errorText } from './record'

/** Declares the tool of the closing check; false when the session refuses it. */
export async function declared($: EngineInterface, spec: ToolSpec): Promise<boolean> {
  try {
    await $.tool.register(spec)
    return true
  } catch (err) {
    await off($, 'check', { event: 'nudge', action: 'register-failed', reason: errorText(err) })
    return false
  }
}
