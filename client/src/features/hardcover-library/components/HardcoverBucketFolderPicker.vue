<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Folder, FolderUp, Loader2 } from '@lucide/vue'
import { fetchBucketFolders } from '../api/hardcover-library.api'

const model = defineModel<string>({ required: true })

const browsing = ref(model.value)
const folders = ref<string[]>([])
const loading = ref(false)
const error = ref<string | null>(null)

const crumbs = computed(() => browsing.value.split('/').filter(Boolean))
const label = computed(() => (model.value ? model.value : 'Whole bucket'))

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    folders.value = await fetchBucketFolders(browsing.value)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    folders.value = []
  } finally {
    loading.value = false
  }
}

function openFolder(name: string): void {
  browsing.value = `${browsing.value}${name}/`
}

function goUp(): void {
  browsing.value = crumbs.value.length > 1 ? `${crumbs.value.slice(0, -1).join('/')}/` : ''
}

function choose(): void {
  model.value = browsing.value
}

watch(browsing, () => void load(), { immediate: true })
</script>

<template>
  <div class="rounded-lg border border-border">
    <div class="flex items-center gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
      <span class="min-w-0 flex-1 truncate">
        Selected: <span class="font-medium text-foreground">{{ label }}</span>
      </span>
      <button
        type="button"
        class="h-7 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        :disabled="browsing === model"
        @click="choose"
      >
        Use {{ browsing || 'whole bucket' }}
      </button>
    </div>
    <div class="flex items-center gap-1 px-3 py-2 text-xs text-muted-foreground">
      <button
        type="button"
        class="inline-flex size-6 items-center justify-center rounded hover:bg-muted disabled:opacity-40"
        :disabled="!browsing"
        aria-label="Up one folder"
        @click="goUp"
      >
        <FolderUp :size="14" aria-hidden="true" />
      </button>
      <span class="truncate">/{{ browsing }}</span>
    </div>
    <ul class="max-h-48 overflow-y-auto px-1 pb-2">
      <li v-if="loading" class="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
        <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> Loading folders
      </li>
      <li v-else-if="error" class="px-2 py-1.5 text-sm text-destructive">{{ error }}</li>
      <li v-else-if="folders.length === 0" class="px-2 py-1.5 text-sm text-muted-foreground">No folders here</li>
      <li v-for="name in folders" v-else :key="name">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm text-foreground hover:bg-muted"
          @click="openFolder(name)"
        >
          <Folder :size="14" class="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ name }}</span>
          <ChevronRight :size="14" class="shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </div>
</template>
