const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))

const GO = words(
  'go yes yep yeah y ok okay sure proceed continue keep approved approve agreed agree confirmed confirm good great excellent perfect fine do',
)
const BESIDE_GO = words('ahead going on it that this so all both to for with the a an and then please now sounds looks of course plan')
const MAX_GO_WORDS = 8

const isPick = (word: string): boolean => /^\d$/.test(word)

/** Whether a prompt only says to go on: a go, or a pick from numbered options. */
const isGo = (text: string): boolean => {
  const said = text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []
  return (
    !text.includes('?') &&
    said.length <= MAX_GO_WORDS &&
    said.some(word => GO.has(word) || isPick(word)) &&
    said.every(word => GO.has(word) || BESIDE_GO.has(word) || isPick(word))
  )
}

const ASKS =
  /\?\s*$|(^|[.!;\n]\s*)(why|what|how|who|where|when|which|is|are|was|were|do (you|we|i|they)|does|did|has|have|should)\b|\b(analy[sz]e|analysis|investigate|explain|review|evaluate|compare|research|opinion|thoughts|look into|find out|figure out|summari[sz]e|(tell|show|give) me|check (if|whether|why|how|what))\b/i
const FORBIDS = /\b(do not|don['’]?t|without|no) (chang\w*|edit\w*|touch\w*|implement\w*|fix\w*|build\w*|cod(e|ing)|writ\w+)\b/i
const ORDERS =
  /(^|[.!?;:,\n]\s*|\b(and|then|please|also|now|(can|could|will|would) you)\s+)(fix|add|implement|build|make|create|change|update|remove|delete|write|move|rename|refactor|replace|install|set|put|commit|push|merge|deploy|apply|migrate|rewrite|clean|convert|extract|split|revert|run)\b/i

/** Whether a prompt reads like a question or a request for analysis, with no order beside it. */
const isAsking = (text: string): boolean => (ASKS.test(text.trim()) || FORBIDS.test(text)) && !ORDERS.test(text.trim())

/** What a prompt asks for, as far as its words tell: to go on, an answer, or something else. */
export type Order = 'go' | 'answer' | 'other'

export const orderIn = (text: string): Order => (isGo(text) ? 'go' : isAsking(text) ? 'answer' : 'other')
