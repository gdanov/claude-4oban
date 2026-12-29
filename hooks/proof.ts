/** A message of the user, or an answer they gave in a dialog. */
export type Said = {
  readonly text: string
  /** Whether the agent had written to them before it. */
  readonly isReply: boolean
}

/** What the agent answers before its first change. */
export type Claim = {
  readonly order: string
  readonly plan: string
  /** What it is going to change, and where. */
  readonly change: string
}

const textIn = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The answer in a call's input; what has another shape counts as empty. */
export const claimIn = ({ order, plan, change }: { readonly order?: unknown; readonly plan?: unknown; readonly change?: unknown }): Claim => ({
  order: textIn(order),
  plan: textIn(plan),
  change: textIn(change),
})

/** What has to be answered. */
export type Needs = {
  /** The order and the plan. */
  readonly order: boolean
  readonly change: boolean
}

export type Known = {
  readonly said: ReadonlyArray<Said>
  /** Whether the user may have typed something that is not in `said`. */
  readonly isCut: boolean
}

export const GAP_KINDS = ['no-order', 'unknown-order', 'no-plan', 'unknown-plan', 'early-plan', 'refused-order', 'refused-plan', 'no-change'] as const

/** Something the agent did not answer, a quote that was not found, or a claim that was judged untrue and why. */
export type Gap = { readonly kind: (typeof GAP_KINDS)[number]; readonly quote: string; readonly why?: string }

export type Proof = {
  readonly gaps: ReadonlyArray<Gap>
  readonly order: 'quoted' | 'lost' | 'missing' | 'not-asked'
  readonly plan: 'approved' | 'small' | 'missing' | 'not-asked'
  /** Why no plan is needed, in the agent's words. */
  readonly reason?: string
}

const words = (text: string): ReadonlyArray<string> => text.toLowerCase().match(/[\p{L}\p{N}\p{Extended_Pictographic}]+/gu) ?? []

const spaced = (text: string): string => ` ${words(text).join(' ')} `

/** Whether a text holds the words of a quote in a row, whatever the case, spacing, markup and punctuation. */
export const isQuoteOf = (quote: string, text: string): boolean => words(quote).length > 0 && spaced(text).includes(spaced(quote))

const SMALL = /^\W*small\s*:\s*(\S.*)$/is

/** Whether the agent claims that a change needs no plan. */
export const isSmall = (plan: string): boolean => SMALL.test(plan)

const orderOf = (quote: string, { said, isCut }: Known): Pick<Proof, 'gaps' | 'order'> =>
  words(quote).length === 0
    ? { gaps: [{ kind: 'no-order', quote }], order: 'missing' }
    : said.some(({ text }) => isQuoteOf(quote, text))
      ? { gaps: [], order: 'quoted' }
      : isCut
        ? { gaps: [], order: 'lost' }
        : { gaps: [{ kind: 'unknown-order', quote }], order: 'missing' }

const planOf = (answer: string, { said }: Known): Pick<Proof, 'gaps' | 'plan' | 'reason'> => {
  const reason = SMALL.exec(answer)?.[1]
  const quoted = said.filter(({ text }) => isQuoteOf(answer, text))
  const kind = words(answer).length === 0 ? 'no-plan' : quoted.length > 0 ? 'early-plan' : 'unknown-plan'
  return reason !== undefined
    ? { gaps: [], plan: 'small', reason }
    : quoted.some(({ isReply }) => isReply)
      ? { gaps: [], plan: 'approved' }
      : { gaps: [{ kind, quote: answer }], plan: 'missing' }
}

/** Compares what the agent says about a change with what the user typed. */
export const prove = ({ order, plan, change }: Claim, needs: Needs, known: Known): Proof => {
  const ordered = needs.order ? orderOf(order, known) : { gaps: [], order: 'not-asked' as const }
  const planned = needs.order ? planOf(plan, known) : { gaps: [], plan: 'not-asked' as const }
  const none: ReadonlyArray<Gap> = needs.change && change === '' ? [{ kind: 'no-change', quote: '' }] : []
  return { ...ordered, ...planned, gaps: [...ordered.gaps, ...planned.gaps, ...none] }
}
