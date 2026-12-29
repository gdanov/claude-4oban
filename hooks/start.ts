import type { EngineInterface, TurnCompleteInput } from 'claude-code'

import { isAsking, isGo } from './order'
import { record } from './record'

export const GATE_TOOL = 'mcp__4oban__before_change'
export const CHECK_TOOL = 'mcp__4oban__closing_check'

/** What is still open before changes go through since the user's last message. */
export type Gate = {
  /** The order and the plan; not asked when the user only said to go on. */
  readonly needsOrder: boolean
  /** Whether the rules allow the change. */
  readonly needsRules: boolean
  readonly isAsking: boolean
  /** Whether the agent has read the questions. */
  readonly isTold: boolean
}

/** Before the user said anything there is no order to ask about. */
export const openGate = (): Gate => ({ needsOrder: false, needsRules: false, isAsking: false, isTold: false })

export const gateAfter = (prompt: string): Gate => ({ needsOrder: !isGo(prompt), needsRules: true, isAsking: isAsking(prompt), isTold: false })

/** The first refused change since a message of the user, and what the agent did after it in the turn. */
export type Denial = {
  readonly tool: string
  readonly isAsking: boolean
  /** The calls refused after it. */
  again: number
  changes: number
}

export const denialOf = (tool: string, { isAsking }: Gate): Denial => ({ tool, isAsking, again: 0, changes: 0 })

/** Writes what followed each refused change, once the turn is over. */
export async function logDenials($: EngineInterface, denials: ReadonlyArray<Denial>, ended: TurnCompleteInput['reason']): Promise<void> {
  for (const { tool, isAsking, ...followed } of denials) {
    await record($, { event: 'start', action: 'denied', tool, isAsking, ended, followed })
  }
}
