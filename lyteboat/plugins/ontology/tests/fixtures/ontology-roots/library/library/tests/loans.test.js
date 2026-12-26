import { expect, test } from 'vitest'
import { loan_not_overdue } from '../src/loans.mjs'

test('an overdue loan is rejected', () => {
  expect(loan_not_overdue.decide({ overdue_days: 5 }).accepted).toBe(false)
})
