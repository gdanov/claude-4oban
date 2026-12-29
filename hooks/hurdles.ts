import type { EngineInterface } from 'claude-code'

import { folderOf } from './acts'
import { asked } from './ask'
import { type Foreseen, foreseeing, isToAsk } from './breaches'
import type { Hurdle } from './brief'
import { flat } from './clean'
import { type Checklist, checklistOf } from './demands'
import { doneIn, heardIn, rulesIn, sceneOf, type View, visit, whereabouts, withoutList, type Work } from './inspect'
import { off } from './off'
import { record } from './record'
import { LOOKING_AHEAD } from './texts'

/** What stands in the way and what applies, and why the model gave no answer. */
type Looked = Pick<Foreseen, 'hurdles' | 'apply'> & { readonly failure?: string }

const NOTHING: Looked = { hurdles: [], apply: [] }

const MAX_FOLDERS = 3

/** The folders of the full paths a text names. */
const foldersIn = (text: string, home: string): ReadonlyArray<string> =>
  [...text.matchAll(/(?:^|[\s"'`(])(~?\/[\w@./-]*\w)/g)].slice(0, MAX_FOLDERS).map(([, path = '']) => folderOf(path.replace(/^~/, home)))

/** Asks the model. What stays in the way whatever it says is given, and stands beside what it finds. */
async function look($: EngineInterface, work: Work, view: View, change: string, staying: ReadonlyArray<Hurdle>, list: Checklist, home: string): Promise<Looked> {
  const words = flat(change)
  const seen = { heardAt: heardIn(view.rows), doneAt: doneIn(work) }
  $.ui.status(LOOKING_AHEAD)
  await Promise.all(foldersIn(words, home).map(folder => visit($, work, folder, false)))
  const scene = await sceneOf($, work, view, home, false)
  const started = Date.now()
  const { answer, failure } = await asked($, foreseeing(list, { ...scene, call: work.next, words }))
  $.ui.status(undefined)
  if (failure !== undefined) await off($, 'rules', { event: 'rule', action: 'check-failed', reason: failure })
  const found = (answer?.hurdles ?? []).filter(({ rule, path }) => !staying.some(old => old.rule === rule && old.path === path))
  const hurdles = [...staying, ...found]
  if (answer !== undefined) {
    await record($, {
      event: 'rule',
      action: 'foreseen',
      ms: Date.now() - started,
      demands: list.demands.length,
      withoutList: withoutList(view.files),
      found: answer.hurdles.length,
      dropped: answer.dropped,
    })
    await found.reduce(async (before, { rule, path, why, first }) => {
      await before
      await record($, { event: 'rule', action: 'stopped', rule, file: path, change: words === '' ? work.next : words, why, first })
    }, Promise.resolve())
    work.standing = { ...seen, hurdles }
  }
  return { hurdles, apply: answer?.apply ?? [], ...(failure === undefined ? {} : { failure }) }
}

/**
 * The rules that stand in the way of a change the agent is about to make. What
 * was found stands until the user says something. Only a finding whose first
 * step is not to ask them is looked at again once the agent has done something.
 */
export async function hurdlesOf($: EngineInterface, work: Work, view: View, change: string): Promise<Looked> {
  const { hurdles, heardAt, doneAt } = work.standing
  const kept = heardAt === heardIn(view.rows) ? hurdles : []
  const staying = kept.filter(({ first }) => isToAsk(first))
  const isKnown = kept.length > 0 && (doneAt === doneIn(work) || staying.length === kept.length)
  const home = isKnown ? '' : (await whereabouts($)).home
  const list = isKnown ? undefined : checklistOf(rulesIn(view.files, home))
  return list === undefined ? { ...NOTHING, hurdles } : list.demands.length === 0 ? NOTHING : look($, work, view, change, staying, list, home)
}
