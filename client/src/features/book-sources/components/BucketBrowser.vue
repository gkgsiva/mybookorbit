<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight, Folder, FolderUp } from '@lucide/vue'
import type { BookFileStoreName, BucketFolderPage } from '@bookorbit/types'

import { fetchBucketFolder } from '../api/book-sources.api'
import BucketFileRow from './BucketFileRow.vue'

const props = defineProps<{ store: BookFileStoreName; disabled?: boolean }>()
const emit = defineEmits<{ pick: [key: string] }>()
const { t } = useI18n()

const prefix = ref('')
const listing = ref<BucketFolderPage | null>(null)
const failed = ref(false)
const isEmpty = computed(() => listing.value?.folders.length === 0 && listing.value.files.length === 0)

async function load() {
  const wanted = prefix.value
  listing.value = null
  failed.value = false
  try {
    const page = await fetchBucketFolder(wanted, props.store)
    if (wanted === prefix.value) listing.value = page
  } catch {
    if (wanted === prefix.value) failed.value = true
  }
}

function openFolder(name: string) {
  prefix.value = `${prefix.value}${name}/`
}

function goUp() {
  prefix.value = prefix.value.replace(/[^/]*\/$/, '')
}

function handlePick(key: string) {
  emit('pick', key)
}

watch(prefix, load, { immediate: true })
</script>

<template>
  <div class="space-y-1">
    <div class="flex items-center gap-1 text-xs text-muted-foreground">
      <button
        type="button"
        class="inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        :disabled="!prefix"
        :aria-label="t('bookSources.bucket.up')"
        @click="goUp"
      >
        <FolderUp class="size-4" aria-hidden="true" />
      </button>
      <bdi dir="ltr" class="min-w-0 flex-1 break-all font-mono">/{{ prefix }}</bdi>
    </div>
    <p v-if="failed" class="text-xs text-destructive" role="alert">{{ t(`bookSources.${store}.loadFailed`) }}</p>
    <p v-else-if="!listing" class="text-xs text-muted-foreground" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="isEmpty" class="text-xs text-muted-foreground">{{ t('bookSources.bucket.emptyFolder') }}</p>
    <ul v-else class="max-h-80 space-y-1 overflow-y-auto">
      <li v-for="name in listing.folders" :key="`folder:${name}`">
        <button
          type="button"
          class="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-start text-xs text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="openFolder(name)"
        >
          <Folder class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <bdi class="min-w-0 flex-1 truncate">{{ name }}</bdi>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
        </button>
      </li>
      <BucketFileRow v-for="file in listing.files" :key="file.key" :file="file" :disabled="disabled" @pick="handlePick" />
    </ul>
    <p v-if="listing?.truncated" class="text-[11px] text-muted-foreground">{{ t('bookSources.bucket.truncated') }}</p>
  </div>
</template>
