export type TextTree = { [key: string]: string | TextTree }

export interface TextGroup {
  id: string
  tree: TextTree
  keys: string[]
}

/** Raw JSON size under which a branch stays whole: smaller groups cost more in requests than they save in text. */
const MAX_GROUP_CHARS = 4000

const DOTTED_LITERAL = /(['"`])([\w-]+(?:\.[\w-]+)*\.?)(\1|\$\{)/g
const NAMESPACE_CONSTANT = /\b(?:const|let|var)\s+([\w$]+)\s*=\s*(['"`])([\w-]+)\2/g

function flattenKeys(tree: TextTree, prefix: string): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = `${prefix}.${key}`
    return typeof value === 'string' ? [path] : flattenKeys(value, path)
  })
}

function wrap(path: string[], tree: TextTree): TextTree {
  return path.reduceRight<TextTree>((child, key) => ({ [key]: child }), tree)
}

export function splitTextIntoGroups(catalog: TextTree, maxChars = MAX_GROUP_CHARS): TextGroup[] {
  const groups: TextGroup[] = []

  function addGroup(path: string[], tree: TextTree) {
    if (Object.keys(tree).length === 0) return
    const id = path.join('.')
    groups.push({ id, tree: wrap(path, tree), keys: flattenKeys(tree, id) })
  }

  function visit(path: string[], tree: TextTree) {
    if (JSON.stringify(tree).length <= maxChars) {
      addGroup(path, tree)
      return
    }
    const ownText: TextTree = {}
    for (const [key, value] of Object.entries(tree)) {
      if (typeof value === 'string') ownText[key] = value
      else visit([...path, key], value)
    }
    addGroup(path, ownText)
  }

  for (const [namespace, tree] of Object.entries(catalog)) {
    if (typeof tree === 'string') throw new Error(`Interface text "${namespace}" must sit inside a namespace`)
    visit([namespace], tree)
  }
  return groups
}

/**
 * Finds the groups a compiled module can ask for. Keys are read from every dotted string, not only from
 * `t()` calls, because many are kept in lookup tables or finished at runtime (`titles.email.${tab}`).
 * An unfinished key takes every group it could lead to, because taking too much only costs bytes.
 */
export function createGroupFinder(groups: TextGroup[]): (code: string) => string[] {
  const namespaces = new Set(groups.map((group) => group.id.split('.')[0]!))
  const groupByKey = new Map(groups.flatMap((group) => group.keys.map((key) => [key, group.id] as const)))
  const idsByPrefix = new Map<string, string[]>()

  function groupsStartingWith(prefix: string): string[] {
    let ids = idsByPrefix.get(prefix)
    if (!ids) {
      ids = groups.filter((group) => group.keys.some((key) => key.startsWith(prefix))).map((group) => group.id)
      idsByPrefix.set(prefix, ids)
    }
    return ids
  }

  return (code) => {
    const found = new Set<string>()

    for (const [, , text, end] of code.matchAll(DOTTED_LITERAL)) {
      const dot = text!.indexOf('.')
      if (dot === -1 || !namespaces.has(text!.slice(0, dot))) continue
      const exact = groupByKey.get(text!)
      if (exact) found.add(exact)
      else for (const id of groupsStartingWith(end === '${' || text!.endsWith('.') ? text! : `${text}.`)) found.add(id)
    }

    for (const [, name, , value] of code.matchAll(NAMESPACE_CONSTANT)) {
      if (namespaces.has(value!) && code.includes(`\${${name}}.`)) {
        for (const id of groupsStartingWith(`${value}.`)) found.add(id)
      }
    }

    return [...found].sort()
  }
}
