import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Plugin, Rolldown } from 'vite'
import { createGroupFinder, splitTextIntoGroups, type TextGroup, type TextTree } from './interface-text-groups'

/**
 * Splits the English interface text so a page downloads the text it can show instead of all of it.
 * Each module that mentions a message key gets an import of the group holding that message, so the
 * text travels with the code that needs it and is registered before that code runs.
 *
 * Development and tests keep the whole catalog, which is one local file there.
 */

const TEXT_MODULE = 'virtual:interface-text'
const RESOLVED_TEXT_MODULE = `\0${TEXT_MODULE}`
const ALL_GROUPS_MODULE = `${TEXT_MODULE}/all`
const GROUP_PREFIX = `${TEXT_MODULE}/group/`
const ENGLISH_CATALOG = fileURLToPath(new URL('../src/locales/en.json', import.meta.url))
const SOURCE_MODULE = /[\\/]client[\\/]src[\\/].*\.(?:ts|vue)(?:\?.*)?$/

type CodeSplittingGroup = Rolldown.CodeSplittingGroup

interface ModuleGraph {
  getModuleInfo(id: string): { importedIds: readonly string[] } | null
}

/** What every page starts with, then what every signed-in page adds. */
const TEXT_LAYERS = [
  { name: 'interface-text-start', root: /[\\/]client[\\/]src[\\/]main\.ts$/ },
  { name: 'interface-text-app', root: /[\\/]client[\\/]src[\\/]components[\\/]AppLayout\.vue$/ },
]

function textReachableFrom(roots: string[], graph: ModuleGraph): Set<string> {
  const seen = new Set<string>(roots)
  for (const id of seen) for (const imported of graph.getModuleInfo(id)?.importedIds ?? []) seen.add(imported)
  return new Set([...seen].filter(isTextGroup))
}

function isTextGroup(id: string): boolean {
  return id.startsWith(`\0${GROUP_PREFIX}`)
}

/**
 * Without these groups nearly every piece of text shared by two pages becomes its own small file, and a
 * first visit makes about 80 more requests.
 */
export function interfaceTextChunks(): CodeSplittingGroup[] {
  let layers: { name: string; text: Set<string> }[] | null = null
  const sourceIds = new Set<string>()

  return [
    // Every text file calls into this module, so it must not share a file with code that imports text:
    // the two files would import each other and text would register before the module is ready.
    { priority: 3, test: /[\\/]client[\\/]src[\\/]i18n[\\/]index\.ts$/, name: 'i18n' },
    {
      priority: 2,
      test: (id) => {
        sourceIds.add(id)
        return isTextGroup(id)
      },
      name: (id, graph) => {
        layers ??= TEXT_LAYERS.map(({ name, root }) => ({
          name,
          text: textReachableFrom(
            [...sourceIds].filter((source) => root.test(source)),
            graph,
          ),
        }))
        return layers.find((layer) => layer.text.has(id))?.name ?? null
      },
    },
    { priority: 1, test: isTextGroup, name: 'interface-text', entriesAware: true, entriesAwareMergeThreshold: 5_000 },
  ]
}

export function interfaceTextPlugin(): Plugin {
  let split = false
  let groups = new Map<string, TextGroup>()
  let findGroups: (code: string) => string[] = () => []

  return {
    name: 'bookorbit:interface-text',

    configResolved(config) {
      split = config.command === 'build'
    },

    async buildStart() {
      if (!split) return
      this.addWatchFile(ENGLISH_CATALOG)
      const list = splitTextIntoGroups(JSON.parse(await readFile(ENGLISH_CATALOG, 'utf8')) as TextTree)
      groups = new Map(list.map((group) => [group.id, group]))
      findGroups = createGroupFinder(list)
    },

    resolveId(id) {
      return id === TEXT_MODULE || id.startsWith(`${TEXT_MODULE}/`) ? `\0${id}` : undefined
    },

    load(id) {
      if (!id.startsWith(RESOLVED_TEXT_MODULE)) return undefined
      const name = id.slice(1)

      if (name === TEXT_MODULE) {
        return split
          ? `export const initialText = {}\nexport const loadAllText = () => import('${ALL_GROUPS_MODULE}')`
          : `export { default as initialText } from '/src/locales/en.json'\nexport const loadAllText = async () => {}`
      }

      if (name === ALL_GROUPS_MODULE) {
        return { code: [...groups.keys()].map((group) => `import '${GROUP_PREFIX}${group}'`).join('\n'), moduleSideEffects: true }
      }

      const group = groups.get(name.slice(GROUP_PREFIX.length))
      if (!group) throw new Error(`Unknown interface text group: ${name}`)
      return {
        code: `import { registerEnglishText } from '@/i18n'\nregisterEnglishText(${JSON.stringify(group.tree)})`,
        moduleSideEffects: true,
      }
    },

    transform(code, id) {
      if (!split || id.startsWith('\0') || !SOURCE_MODULE.test(id) || /[?&]type=style/.test(id)) return undefined
      const imports = findGroups(code).map((group) => `import '${GROUP_PREFIX}${group}';`)
      // On one line with the first statement, so existing source maps stay right.
      return imports.length > 0 ? { code: `${imports.join('')}${code}`, map: null } : undefined
    },
  }
}
