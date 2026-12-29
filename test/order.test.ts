import { describe, expect, test } from 'claude-code/testing'

import { isAsking, isGo } from '../hooks/order'

describe('isGo', () => {
  const go = [
    'go', 'yes', 'ok, do it', 'proceed', 'keep going, please', 'Yes, go ahead.', 'go go go', 'yes, all of that', 'fine with both', 'continue',
    'that looks fine, continue', 'approved', '1', 'do 3 and 4', 'sounds perfect!',
  ]
  for (const text of go) test(`a go: ${text}`, () => expect(isGo(text)).toBe(true))

  const other = ['', 'is it open?', 'ready?', 'ok, add a retry to the fetch', 'no', 'do not print', 'good enough reasons to rewrite it', 'fix the parser', 'and', 'it']
  for (const text of other) test(`not a go: ${text}`, () => expect(isGo(text)).toBe(false))
})

describe('isAsking', () => {
  const asking = [
    'why is the build slow?',
    'Analyze the seating plan and tell me what is wrong',
    'what do you think about a second door here',
    'only read the recipe, do not edit anything',
    'how does the oven timer work',
    'Research which flour keeps longest.',
    'explain the rising time',
    'is the recipe folder backed up?',
    'your opinion on rye flour',
  ]
  for (const text of asking) test(`asks: ${text}`, () => expect(isAsking(text)).toBe(true))

  const ordering = [
    'add a retry to the fetch',
    'can you fix the parser?',
    'why is the crust pale? fix it',
    'check the flour, then update the list',
    'the timer is broken',
    'rename foo to bar',
    'could you please add a test?',
    'do not use salted butter here',
    'the shelf has labels. do the drawer too',
  ]
  for (const text of ordering) test(`does not only ask: ${text}`, () => expect(isAsking(text)).toBe(false))
})
