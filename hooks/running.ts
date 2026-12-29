import type { AgentInfo, EngineInterface } from 'claude-code'

import { errorText, record } from './record'

const ACTIVE: ReadonlyArray<AgentInfo['status']> = ['pending', 'running', 'waiting']

/** Whether an agent, or one of the tasks the plugin saw start, is still at work. */
export async function isWorking($: EngineInterface, tasks: ReadonlyArray<string>): Promise<boolean> {
  try {
    return tasks.length > 0 || (await $.agent.list()).some(({ status }) => ACTIVE.includes(status))
  } catch (err) {
    await record($, { event: 'nudge', action: 'probe-failed', reason: errorText(err) })
    return false
  }
}

/** The id of the background task a tool's result names. */
export const taskIn = (result: unknown): ReadonlyArray<string> => {
  const isRecord = typeof result === 'object' && result !== null
  const id = isRecord && 'backgroundTaskId' in result ? result.backgroundTaskId : isRecord && 'taskId' in result ? result.taskId : undefined
  return typeof id === 'string' ? [id] : []
}
