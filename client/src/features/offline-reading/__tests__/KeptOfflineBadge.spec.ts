import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import KeptOfflineBadge from '../components/KeptOfflineBadge.vue'
import { announceOfflineBooksChange, listOfflineFileIds } from '../lib/offline-books'

vi.mock('../lib/offline-books', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/offline-books')>()),
  listOfflineFileIds: vi.fn<typeof listOfflineFileIds>(),
}))

it('marks a book as soon as one of its files is kept on the device', async () => {
  vi.mocked(listOfflineFileIds).mockResolvedValue([])
  const wrapper = mount(KeptOfflineBadge, { props: { files: [{ id: 3 }, { id: 4 }] } })
  await flushPromises()
  expect(wrapper.find('[data-testid="kept-offline-badge"]').exists()).toBe(false)

  vi.mocked(listOfflineFileIds).mockResolvedValue([4])
  announceOfflineBooksChange()
  await flushPromises()
  expect(wrapper.get('[data-testid="kept-offline-badge"]').attributes('aria-label')).toBe('On this device')
})
