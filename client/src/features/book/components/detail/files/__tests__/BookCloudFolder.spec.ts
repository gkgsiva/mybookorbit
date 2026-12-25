import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppInfo } from '@/features/settings/composables/useAppInfo'
import { i18n } from '@/i18n'
import BookCloudFolder from '../BookCloudFolder.vue'

const apiMock = vi.hoisted(() => vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>())
const copyMock = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>())

vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: copyMock }))

const FOLDER = 'siva/data/libraries/Science Fiction/Dune - Frank Herbert [12]/'

describe('BookCloudFolder', () => {
  beforeEach(() => {
    apiMock.mockReset()
    copyMock.mockReset().mockResolvedValue(true)
    const info = useAppInfo()
    info.loaded.value = true
    info.cloudStorage.value = { librariesFolder: 'siva/data/libraries/' }
  })

  function mountFolder(bookId = 12) {
    return mount(BookCloudFolder, { props: { bookId }, global: { plugins: [i18n] } })
  }

  it('shows the folder of the book and copies it', async () => {
    apiMock.mockResolvedValue(new Response(JSON.stringify({ path: FOLDER })))
    const wrapper = mountFolder()
    await flushPromises()

    expect(apiMock).toHaveBeenCalledWith('/api/v1/cloud-storage/books/12/folder')
    expect(wrapper.text()).toContain(FOLDER)
    await wrapper.get('button').trigger('click')
    expect(copyMock).toHaveBeenCalledWith(FOLDER)
  })

  it('stays away when files are on the server disk', async () => {
    useAppInfo().cloudStorage.value = null
    const wrapper = mountFolder()
    await flushPromises()

    expect(apiMock).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="book-cloud-folder"]').exists()).toBe(false)
  })

  it('ignores a late answer for the book shown before', async () => {
    let answerFirst: (response: Response) => void = () => undefined
    apiMock.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
    apiMock.mockResolvedValueOnce(new Response(JSON.stringify({ path: 'second/' })))
    const wrapper = mountFolder(1)
    await flushPromises()
    await wrapper.setProps({ bookId: 2 })
    await flushPromises()
    answerFirst(new Response(JSON.stringify({ path: 'first/' })))
    await flushPromises()

    expect(wrapper.text()).toContain('second/')
    expect(wrapper.text()).not.toContain('first/')
  })
})
