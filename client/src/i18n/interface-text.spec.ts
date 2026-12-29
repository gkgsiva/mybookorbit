import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

const { loadAllText } = vi.hoisted(() => ({ loadAllText: vi.fn<() => Promise<unknown>>() }))

vi.mock('virtual:interface-text', () => ({ initialText: {}, loadAllText }))

describe('English text that arrives with the code using it', () => {
  beforeEach(() => {
    vi.resetModules()
    loadAllText.mockReset().mockResolvedValue(undefined)
  })

  it('adds a group without dropping the ones already there', async () => {
    const { i18n, registerEnglishText } = await import('@/i18n')
    registerEnglishText({ demo: { first: 'First' } })
    registerEnglishText({ demo: { count: '{count, plural, one {# book} other {# books}}' } })

    const t = i18n.global.t as (key: string, named?: Record<string, unknown>) => string
    expect(t('demo.first')).toBe('First')
    expect(t('demo.count', { count: 2 })).toBe('2 books')
    expect(loadAllText).not.toHaveBeenCalled()
  })

  it('fetches all text once for a key it does not know and then shows it', async () => {
    const { i18n, registerEnglishText } = await import('@/i18n')
    loadAllText.mockImplementation(async () => registerEnglishText({ demo: { late: 'Late text' } }))
    const t = i18n.global.t as (key: string) => string
    const label = computed(() => t('demo.late'))

    expect(label.value).toBe('demo.late')
    expect(t('demo.other')).toBe('demo.other')
    await vi.waitFor(() => expect(label.value).toBe('Late text'))
    expect(loadAllText).toHaveBeenCalledTimes(1)
  })

  it('tries again after a failed fetch', async () => {
    const { i18n } = await import('@/i18n')
    loadAllText.mockRejectedValueOnce(new Error('offline'))
    const t = i18n.global.t as (key: string) => string

    t('demo.missing')
    await vi.waitFor(() => {
      t('demo.missing')
      expect(loadAllText).toHaveBeenCalledTimes(2)
    })
  })

  it('leaves a gap in another language to the English fallback', async () => {
    const { i18n, registerEnglishText, activateI18nLocale } = await import('@/i18n')
    registerEnglishText({ demo: { first: 'First' } })
    i18n.global.setLocaleMessage('de', {} as never)
    activateI18nLocale('de')

    expect((i18n.global.t as (key: string) => string)('demo.first')).toBe('First')
    expect(loadAllText).not.toHaveBeenCalled()
  })
})
