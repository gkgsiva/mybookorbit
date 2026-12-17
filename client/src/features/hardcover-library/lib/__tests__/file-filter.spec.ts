import { describe, expect, it } from 'vitest'
import type { GroupRule } from '@bookorbit/types'
import { fileFilterMode, withFileFilter } from '../file-filter'

const author: GroupRule = { type: 'group', join: 'AND', rules: [{ type: 'rule', field: 'author', operator: 'contains', value: 'Sanderson' }] }

describe('file filter', () => {
  it('adds, switches and removes the file rule and keeps the others', () => {
    const todo = withFileFilter(author, 'todo')
    expect(fileFilterMode(todo)).toBe('todo')
    expect(todo?.rules).toHaveLength(2)
    const has = withFileFilter(todo, 'has')
    expect(fileFilterMode(has)).toBe('has')
    expect(has?.rules).toHaveLength(2)
    expect(withFileFilter(has, 'all')).toEqual(author)
  })

  it('starts from no filter and wraps an OR group instead of changing it', () => {
    expect(withFileFilter(undefined, 'all')).toBeUndefined()
    expect(fileFilterMode(withFileFilter(undefined, 'has'))).toBe('has')
    const or: GroupRule = { ...author, join: 'OR' }
    const wrapped = withFileFilter(or, 'todo')
    expect(wrapped?.rules[0]).toEqual(or)
    expect(fileFilterMode(wrapped)).toBe('todo')
  })
})
