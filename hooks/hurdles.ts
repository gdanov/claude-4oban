import type { EngineInterface } from 'claude-code'

import { asked } from './ask'
import { type Foreseen, foreseeing } from './breaches'
import type { Hurdle } from './brief'
import { type Checklist, checklistOf } from './demands'
import { rulesIn, sceneOf, type View, whereabouts, withoutList, type Work } from './inspect'
import { off } from './off'
import { record } from './record'
import { LOOKING_AHEAD } from './texts'

type Looked = Pick<Foreseen, 'hurdles' | 'apply'>

const NOTHING: Looked = { hurdles: [], apply: [] }

async function log($: EngineInterface, call: string, hurdles: ReadonlyArray<Hurdle>): Promise<void> {
  await hurdles.reduce(async (before, { rule, path, why, first }) => {
    await before
    await record($, { event: 'rule', action: 'named', rule, file: path, change: call, why, first })
  }, Promise.resolve())
}

async function look($: EngineInterface, work: Work, view: View, call: string, list: Checklist, home: string): Promise<Looked> {
  const scene = sceneOf(work, view, home, false)
  // The call is on the list of actions already.
  const own = scene.acts.lastIndexOf(call)
  const acts = scene.acts.filter((line, i) => i !== own && line !== '')
  const started = Date.now()
  $.ui.status(LOOKING_AHEAD)
  const { answer, failure } = await asked($, foreseeing(list, { ...scene, acts, call }))
  $.ui.status(undefined)
  if (answer === undefined) await off($, 'rules', { event: 'rule', action: 'check-failed', reason: failure })
  else {
    await record($, {
      event: 'rule',
      action: 'foreseen',
      ms: Date.now() - started,
      demands: list.demands.length,
      withoutList: withoutList(view.files),
      found: answer.hurdles.length,
      dropped: answer.dropped,
    })
    await log($, call, answer.hurdles)
  }
  return answer ?? NOTHING
}

/** The rules that speak against a call that changes something, and the others that apply to it. Nothing when the model gives no answer. */
export async function hurdlesOf($: EngineInterface, work: Work, view: View, call: string): Promise<Looked> {
  const { home } = await whereabouts($)
  const list = checklistOf(rulesIn(view.files, home))
  return list.demands.length === 0 ? NOTHING : look($, work, view, call, list, home)
}
