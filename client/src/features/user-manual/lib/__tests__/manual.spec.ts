import { describe, expect, it } from 'vitest'
import { parseManual, searchManual } from '../manual'
import manualSource from '../../user-manual.md?raw'

const SAMPLE = `## Read a book

Press **Read** to start.

> Ask first.

### Turn pages

- Swipe
- **Space** turns

1. Open
2. Read

## Get in

Sign in.
`

describe('parseManual', () => {
  it('reads sections and their blocks in order', () => {
    const [read, signIn] = parseManual(SAMPLE)

    expect(read?.id).toBe('read-a-book')
    expect(read?.blocks.map((block) => block.kind)).toEqual(['paragraph', 'note', 'heading', 'bullets', 'steps'])
    expect(read?.blocks[0]).toEqual({
      kind: 'paragraph',
      content: [
        { text: 'Press ', bold: false },
        { text: 'Read', bold: true },
        { text: ' to start.', bold: false },
      ],
    })
    expect(read?.blocks[3]).toMatchObject({ items: [[{ text: 'Swipe' }], [{ text: 'Space', bold: true }, { text: ' turns' }]] })
    expect(signIn?.title).toBe('Get in')
  })

  it('leaves no markup in the manual text and gives every section its own id', () => {
    const sections = parseManual(manualSource)
    const texts = sections.flatMap((section) =>
      section.blocks.flatMap((block) => ('items' in block ? block.items.flat() : block.content).map((part) => part.text)),
    )

    expect(sections.length).toBeGreaterThan(5)
    expect(new Set(sections.map((section) => section.id)).size).toBe(sections.length)
    expect(texts.filter((text) => /\*\*|^#|^> |^- |^\d+\. |`|\]\(/.test(text))).toEqual([])
  })
})

describe('searchManual', () => {
  it('keeps the sections that contain every word, also across bold text', () => {
    const sections = parseManual(SAMPLE)

    expect(searchManual(sections, 'PRESS READ').map((section) => section.id)).toEqual(['read-a-book'])
    expect(searchManual(sections, 'zebra')).toEqual([])
    expect(searchManual(sections, '  ')).toHaveLength(2)
  })
})
