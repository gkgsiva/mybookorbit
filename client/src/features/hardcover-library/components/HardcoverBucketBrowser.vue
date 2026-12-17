<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Folder, FolderUp, Loader2 } from '@lucide/vue'
import type { HardcoverFolderFile } from '@bookorbit/types'
import { fetchBucketFolders, fetchFolderFiles } from '../api/hardcover-library.api'
import { formatSize } from '../lib/format'

const props = defineProps<{
  libraryId: number
  startPrefix: string
  actionLabel: string
}>()

const emit = defineEmits<{
  pick: [objectKey: string]
}>()

const browsing = ref(props.startPrefix)
const folders = ref<string[]>([])
const files = ref<HardcoverFolderFile[]>([])
const truncated = ref(false)
const filter = ref('')
const loading = ref(false)
const error = ref<string | null>(null)

const crumbs = computed(() => browsing.value.split('/').filter(Boolean))
const needle = computed(() => filter.value.trim().toLowerCase())
const shownFolders = computed(() => (needle.value ? folders.value.filter((f) => f.toLowerCase().includes(needle.value)) : folders.value))
const shownFiles = computed(() => (needle.value ? files.value.filter((f) => f.name.toLowerCase().includes(needle.value)) : files.value))

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const [subfolders, page] = await Promise.all([fetchBucketFolders(browsing.value), fetchFolderFiles(props.libraryId, browsing.value, true)])
    folders.value = subfolders
    files.value = page.files
    truncated.value = page.truncated
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    folders.value = []
    files.value = []
  } finally {
    loading.value = false
  }
}

function openFolder(name: string): void {
  filter.value = ''
  browsing.value = `${browsing.value}${name}/`
}

function goUp(): void {
  filter.value = ''
  browsing.value = crumbs.value.length > 1 ? `${crumbs.value.slice(0, -1).join('/')}/` : ''
}

function handlePick(key: string): void {
  emit('pick', key)
}

watch(browsing, () => void load(), { immediate: true })
</script>

<template>
  <div class="rounded-md border border-border">
    <div class="flex items-center gap-1 border-b border-border px-2 py-1.5 text-xs text-muted-foreground">
      <button
        type="button"
        class="inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted disabled:opacity-40"
        :disabled="!browsing"
        aria-label="Up one folder"
        @click="goUp"
      >
        <FolderUp :size="14" aria-hidden="true" />
      </button>
      <span class="min-w-0 flex-1 truncate" :title="browsing">/{{ browsing }}</span>
      <Loader2 v-if="loading" class="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
    </div>
    <div class="px-2 pt-2">
      <input
        v-model="filter"
        type="search"
        aria-label="Filter this folder"
        placeholder="Filter this folder"
        class="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
      />
    </div>
    <p v-if="error" class="px-3 py-2 text-xs text-destructive">{{ error }}</p>
    <ul class="max-h-72 space-y-0.5 overflow-y-auto p-2">
      <li v-for="name in shownFolders" :key="`d:${name}`">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-start text-xs text-foreground hover:bg-muted/60"
          @click="openFolder(name)"
        >
          <Folder :size="14" class="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ name }}</span>
          <ChevronRight :size="14" class="shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </li>
      <li v-for="file in shownFiles" :key="file.key" class="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted/60">
        <span class="min-w-0 flex-1">
          <span class="block truncate text-xs text-foreground" :title="file.key">{{ file.name }}</span>
          <span class="block truncate text-[11px] text-muted-foreground">
            {{ formatSize(file.sizeBytes) }}<template v-if="file.linked"> · already linked to a book</template>
          </span>
        </span>
        <button
          type="button"
          class="h-7 shrink-0 rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
          :disabled="file.linked"
          @click="handlePick(file.key)"
        >
          {{ actionLabel }}
        </button>
      </li>
      <li v-if="!loading && !error && shownFolders.length === 0 && shownFiles.length === 0" class="px-1.5 py-1 text-xs text-muted-foreground">
        {{ needle ? 'Nothing here matches the filter' : 'No folders or book files here' }}
      </li>
    </ul>
    <p v-if="truncated" class="px-3 pb-2 text-[11px] text-muted-foreground">
      Only the first files of this folder are shown. Use the filter or open a subfolder.
    </p>
  </div>
</template>
