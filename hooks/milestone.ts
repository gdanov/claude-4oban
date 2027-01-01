import type { ToolCallArgs } from 'claude-code'

import { isShipping } from './changes'
import { testsIn } from './load'

/** A call that can finish a step of the work, or be part of one. */
export type StageCall = Extract<ToolCallArgs, { tool: 'Edit' | 'Write' | 'NotebookEdit' | 'Bash' | 'Agent' | 'Workflow' | 'TodoWrite' | 'TaskCreate' | 'TaskUpdate' }>

/** What the engine answered to a call. */
export type Done = { readonly deny?: string | undefined; readonly isError?: boolean | undefined; readonly result?: unknown; readonly text?: string | undefined }

/** What a call says about how far the work is. */
export type Progress = {
  /** How a test run ended, or that it goes on in the background. */
  readonly tests?: 'passed' | 'failed' | 'started' | undefined
  /** The tasks on the agent's list that are not done. */
  readonly open: ReadonlyArray<string>
  /** Whether the call began a new list. */
  readonly isBegun: boolean
  /** Whether it finished a step, if nothing speaks against it. */
  readonly isMilestone: boolean
}

const fieldOf = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? Object.entries(v).find(([name]) => name === key)?.[1] : undefined)

const textIn = (v: unknown, key: string): string => {
  const found = fieldOf(v, key)
  return typeof found === 'string' ? found : ''
}

/**
 * A summary that counts failures. Runs are often piped, and then the exit code
 * is the one of the last command.
 */
const FAILURES =
  /^[^\w\n]*(?:[Tt]ests?(?: Files| Suites)?:?\s+)?[1-9]\d*\s+(?:tests?\s+)?fail|^[^\w\n]*fail [1-9]|^\s*FAIL(?:ED)?\b|^test result: FAILED|^[^\w\n]*(?:exit|Exit|EXIT)(?: code)?[^\w\n]*[1-9]/m

const COLOURS = /\u001b\[[\d;]*m/g

const isBackground = (result: unknown): boolean => textIn(result, 'backgroundTaskId') !== ''

const testsAfter = (done: Done): 'passed' | 'failed' | 'started' | undefined => {
  const output = [textIn(done.result, 'stdout'), textIn(done.result, 'stderr')].join('\n').replace(COLOURS, '')
  return isBackground(done.result)
    ? 'started'
    : fieldOf(done.result, 'interrupted') === true
      ? undefined
      : done.isError === true
        ? /^Exit code \d/.test(done.text ?? '') ? 'failed' : undefined
        : FAILURES.test(output) ? 'failed' : 'passed'
}

const shellProgress = (command: string, done: Done, open: ReadonlyArray<string>): Progress => {
  const runs = testsIn(command)
  const tests = runs === undefined ? undefined : testsAfter(done)
  const isShipped = isShipping(command) && done.isError !== true && !isBackground(done.result)
  return { tests, open, isBegun: false, isMilestone: isShipped || (runs === 'all' && (tests === 'passed' || tests === 'started')) }
}

const listProgress = (open: ReadonlyArray<string>, left: ReadonlyArray<string>, isMilestone: boolean): Progress => ({
  open: left,
  isBegun: open.length === 0 && left.length > 0,
  isMilestone,
})

/** What a call that ran tells, given the tasks that were open before it. */
export const progressOf = (e: StageCall, done: Done, open: ReadonlyArray<string>): Progress => {
  const stays: Progress = { open, isBegun: false, isMilestone: false }
  switch (e.tool) {
    case 'Bash':
      return done.deny === undefined ? shellProgress(e.command, done, open) : stays
    case 'TodoWrite': {
      const left = e.todos.filter(({ status }) => status !== 'completed').map(({ content }) => content)
      return done.deny !== undefined || done.isError === true ? stays : listProgress(open, left, open.length > 0 && left.length === 0)
    }
    case 'TaskCreate': {
      const id = textIn(fieldOf(done.result, 'task'), 'id')
      return id === '' ? stays : listProgress(open, [...open, id], false)
    }
    case 'TaskUpdate': {
      const isOver = fieldOf(done.result, 'success') === true && (e.status === 'completed' || e.status === 'deleted')
      const left = open.filter(id => id !== e.taskId)
      return isOver ? listProgress(open, left, e.status === 'completed' && left.length < open.length && left.length === 0) : stays
    }
    default:
      return stays
  }
}
