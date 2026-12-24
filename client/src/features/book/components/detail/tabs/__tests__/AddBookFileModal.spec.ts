import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { activateI18nLocale, i18n } from '@/i18n'
import AddBookFileModal from '../AddBookFileModal.vue'

vi.mock('@/features/settings/composables/useAppInfo', () => ({
  useAppInfo: () => ({ maxUploadSizeMb: { value: 500 } }),
}))

let wrapper: VueWrapper | undefined

beforeAll(() => activateI18nLocale('en'))
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('AddBookFileModal accessibility', () => {
  it('names the dialog and file-picker controls and exposes validation failures without a retry', async () => {
    wrapper = mount(AddBookFileModal, {
      attachTo: document.body,
      props: { bookId: 1, canRenameFiles: false },
      global: { plugins: [i18n] },
    })
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toContain('Add File')
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toContain('epub')
    expect(dialog.querySelector('button[aria-label="Close"]')).not.toBeNull()
    const picker = [...dialog.querySelectorAll('button')].find((button) => button.textContent?.includes('Drop files here'))
    expect(picker).toBeDefined()

    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input.getAttribute('aria-label')).toBe('Add File')
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['test'], 'invalid.txt')] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => expect(dialog.textContent).toContain('Unsupported type .txt'))
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toContain('Add File')
    expect(dialog.querySelector('[aria-live="polite"]')?.textContent).toContain('Unsupported type .txt')
    expect(dialog.querySelector('button[aria-label="Remove invalid.txt from upload"]')).not.toBeNull()
    expect(dialog.querySelector('button[aria-label="Retry"]')).toBeNull()
  })
})
