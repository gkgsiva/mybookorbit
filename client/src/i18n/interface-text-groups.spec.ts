import { describe, expect, it } from 'vitest'
import en from '@/locales/en.json'
import { createGroupFinder, splitTextIntoGroups, type TextTree } from '../../build/interface-text-groups'

function merge(target: TextTree, source: TextTree): TextTree {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string') target[key] = value
    else target[key] = merge((target[key] as TextTree | undefined) ?? {}, value)
  }
  return target
}

describe('splitTextIntoGroups', () => {
  it('keeps every English message exactly once', () => {
    const groups = splitTextIntoGroups(en)
    const keys = groups.flatMap((group) => group.keys)

    expect(groups.reduce<TextTree>((all, group) => merge(all, group.tree), {})).toEqual(en)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('splits a large branch and keeps its own messages apart from its children', () => {
    const groups = splitTextIntoGroups({ book: { title: 'Book', detail: { a: 'x'.repeat(30) }, card: { b: 'y'.repeat(30) } } }, 50)

    expect(groups.map((group) => group.id).sort()).toEqual(['book', 'book.card', 'book.detail'])
    expect(groups.find((group) => group.id === 'book')?.tree).toEqual({ book: { title: 'Book' } })
  })

  it('rejects a message outside a namespace, which no group could hold', () => {
    expect(() => splitTextIntoGroups({ loose: 'text' })).toThrow('loose')
  })
})

describe('createGroupFinder', () => {
  const find = createGroupFinder(
    splitTextIntoGroups(
      { titles: { email: { sent: 'Sent' }, home: { a: 'Home' } }, notifications: { scan: { done: 'Done' } }, series: { name: 'Series' } },
      10,
    ),
  )

  it.each([
    ['a plain key', `t("titles.home.a")`, ['titles.home']],
    ['a key kept in a table', `const LABELS = { x: 'titles.home.a' }`, ['titles.home']],
    ['a key finished at runtime', 't(`titles.email.${tab}`)', ['titles.email']],
    ['a key cut inside a segment', 't(`titles.ema${rest}`)', ['titles.email']],
    ['a joined key', `t('titles.' + name)`, ['titles.email', 'titles.home']],
    ['a branch used as a prefix', "const COPY = 'titles.email'; t(`${COPY}.sent`)", ['titles.email']],
    ['a namespace used as a prefix', 'const KEY = "notifications"; t(`${KEY}.scan.done`)', ['notifications.scan']],
  ])('finds %s', (_name, code, expected) => {
    expect(find(code)).toEqual(expected)
  })

  it.each([
    ['a word that is also a namespace', `const kind = 'series'`],
    ['a dotted string that is no key', `log('titles.unknown'); log('book.delete')`],
  ])('ignores %s', (_name, code) => {
    expect(find(code)).toEqual([])
  })
})
