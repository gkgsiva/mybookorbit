import type { GroupRule, Rule } from '@bookorbit/types'

export type FileAvailabilitySelection = 'all' | 'withFiles' | 'withoutFiles'
type FilterNode = GroupRule | Rule

function stripAttachedFileRules(node: FilterNode): FilterNode | undefined {
  if (node.type === 'rule') return node.field === 'attachedFile' ? undefined : node

  const rules = node.rules.map(stripAttachedFileRules).filter((rule): rule is FilterNode => rule !== undefined)
  if (rules.length === 0) return undefined
  if (rules.length === 1 && rules[0]?.type === 'group') return rules[0]
  return { ...node, rules }
}

function attachedFileRules(node: FilterNode): Rule[] {
  if (node.type === 'rule') return node.field === 'attachedFile' ? [node] : []
  return node.rules.flatMap(attachedFileRules)
}

export function getFileAvailabilitySelection(filter?: GroupRule): FileAvailabilitySelection {
  if (!filter) return 'all'
  const rules = attachedFileRules(filter)
  if (rules.length === 0 || !rules.every((rule) => rule.operator === rules[0]?.operator)) return 'all'
  if (rules[0]?.operator === 'isPresent') return 'withFiles'
  if (rules[0]?.operator === 'isMissing') return 'withoutFiles'
  return 'all'
}

export function setFileAvailabilitySelection(filter: GroupRule | undefined, selection: FileAvailabilitySelection): GroupRule | undefined {
  const remaining = filter ? stripAttachedFileRules(filter) : undefined
  if (selection === 'all') return remaining?.type === 'group' ? remaining : undefined

  const rule: Rule = {
    type: 'rule',
    field: 'attachedFile',
    operator: selection === 'withFiles' ? 'isPresent' : 'isMissing',
  }
  if (!remaining) return { type: 'group', join: 'AND', rules: [rule] }
  if (remaining.type === 'group' && remaining.join === 'AND') {
    return { ...remaining, rules: [...remaining.rules, rule] }
  }
  return { type: 'group', join: 'AND', rules: [remaining, rule] }
}
