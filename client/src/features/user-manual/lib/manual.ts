export interface ManualText {
  text: string
  bold: boolean
}

export type ManualBlock = { kind: 'heading' | 'paragraph' | 'note'; content: ManualText[] } | { kind: 'bullets' | 'steps'; items: ManualText[][] }

export interface ManualSection {
  id: string
  title: string
  blocks: ManualBlock[]
  searchText: string
}

function toId(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function parseText(source: string): ManualText[] {
  return source
    .split('**')
    .map((text, index) => ({ text, bold: index % 2 === 1 }))
    .filter((part) => part.text.length > 0)
}

function parseBlocks(lines: string[]): ManualBlock[] {
  const blocks: ManualBlock[] = []
  let open: ManualBlock | null = null

  const addItem = (kind: 'bullets' | 'steps', text: string) => {
    if (open?.kind !== kind) {
      open = { kind, items: [] }
      blocks.push(open)
    }
    if ('items' in open) open.items.push(parseText(text))
  }

  for (const line of lines) {
    const bullet = line.match(/^- (.+)$/)?.[1]
    const step = line.match(/^\d+\. (.+)$/)?.[1]
    if (bullet) {
      addItem('bullets', bullet)
      continue
    }
    if (step) {
      addItem('steps', step)
      continue
    }
    open = null
    if (line.startsWith('### ')) blocks.push({ kind: 'heading', content: parseText(line.slice(4)) })
    else if (line.startsWith('> ')) blocks.push({ kind: 'note', content: parseText(line.slice(2)) })
    else if (line.trim()) blocks.push({ kind: 'paragraph', content: parseText(line) })
  }
  return blocks
}

/** Reads the small part of Markdown the manual uses: headings, paragraphs, notes, lists and bold text. */
export function parseManual(markdown: string): ManualSection[] {
  return markdown
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const [title = '', ...lines] = part.split('\n')
      return {
        id: toId(title),
        title: title.trim(),
        blocks: parseBlocks(lines),
        searchText: part.replaceAll('**', '').toLowerCase(),
      }
    })
}

export function searchManual(sections: ManualSection[], query: string): ManualSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return sections.filter((section) => words.every((word) => section.searchText.includes(word)))
}
