import { describe, expect, it } from 'vitest'
import type { GroupRule } from '@bookorbit/types'
import { getFileAvailabilitySelection, setFileAvailabilitySelection } from './attached-file-filter'

const titleFilter: GroupRule = {
  type: 'group',
  join: 'OR',
  rules: [{ type: 'rule', field: 'title', operator: 'contains', value: 'Dune' }],
}

describe('attached file filter selection', () => {
  it('adds an attachment filter without changing existing OR semantics', () => {
    const filter = setFileAvailabilitySelection(titleFilter, 'withFiles')

    expect(filter).toEqual({
      type: 'group',
      join: 'AND',
      rules: [titleFilter, { type: 'rule', field: 'attachedFile', operator: 'isPresent' }],
    })
  })

  it('switches attachment states and clears the attachment rule for all books', () => {
    const withFiles = setFileAvailabilitySelection(titleFilter, 'withFiles')
    const withoutFiles = setFileAvailabilitySelection(withFiles, 'withoutFiles')

    expect(getFileAvailabilitySelection(withoutFiles)).toBe('withoutFiles')
    expect(setFileAvailabilitySelection(withoutFiles, 'all')).toEqual(titleFilter)
  })

  it('removes nested attachment rules while preserving other nested filters', () => {
    const nested: GroupRule = {
      type: 'group',
      join: 'AND',
      rules: [titleFilter, { type: 'rule', field: 'attachedFile', operator: 'isMissing' }],
    }

    expect(setFileAvailabilitySelection(nested, 'all')).toEqual(titleFilter)
  })
})
