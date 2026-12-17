import type { GroupRule, Rule } from '@bookorbit/types'

export type FileFilterMode = 'all' | 'has' | 'todo'

const isFileRule = (rule: Rule | GroupRule): rule is Rule => rule.type === 'rule' && rule.field === 'fileAvailability'

/** Which top-level file availability rule the filter holds: has a file, to download, or neither. */
export function fileFilterMode(filter: GroupRule | undefined): FileFilterMode {
  if (!filter || filter.join !== 'AND') return 'all'
  const rule = filter.rules.find(isFileRule)
  if (!rule) return 'all'
  return rule.operator === 'isMissing' ? 'todo' : 'has'
}

/** The filter with its file availability rule set to the mode (or removed), other rules kept. */
export function withFileFilter(filter: GroupRule | undefined, mode: FileFilterMode): GroupRule | undefined {
  const others = filter && filter.join === 'AND' ? filter.rules.filter((rule) => !isFileRule(rule)) : filter ? [filter] : []
  if (mode === 'all') return others.length > 0 ? { type: 'group', join: 'AND', rules: others } : undefined
  const rule: Rule = { type: 'rule', field: 'fileAvailability', operator: mode === 'todo' ? 'isMissing' : 'isPresent' }
  return { type: 'group', join: 'AND', rules: [...others, rule] }
}
