<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useOnline } from '@vueuse/core'
import { ChevronRight, FolderOpen, Loader2, RefreshCw } from '@lucide/vue'
import AppIcon from '@/components/AppIcon.vue'
import { formatDate } from '@/i18n/formatters'
import { useAuth } from '@/features/auth/composables/useAuth'
import { useLibraryCache } from '../composables/useLibraryCache'
import { listCachedCollections, type CachedCollection } from '../lib/library-cache'

const { t } = useI18n()
const online = useOnline()
const { user } = useAuth()
const { cachedAt, updating, failed, revision, loadState, update } = useLibraryCache()

const collections = ref<CachedCollection[]>([])
const loading = ref(true)
const canUpdate = computed(() => online.value && user.value !== null)
const cachedLabel = computed(() =>
  cachedAt.value
    ? t('offlineReading.library.updatedAt', { time: formatDate(new Date(cachedAt.value), { dateStyle: 'medium', timeStyle: 'short' }) })
    : null,
)

async function load(): Promise<void> {
  collections.value = await listCachedCollections()
  loading.value = false
}

function collectionRoute(collection: CachedCollection) {
  return { name: 'offline-collection', params: { id: collection.id } }
}

function handleUpdate(): void {
  void update()
}

watch(revision, () => void load())
onMounted(async () => {
  await Promise.all([load(), loadState()])
  if (cachedAt.value === null && canUpdate.value) void update()
})
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span class="flex-1" role="status">
        <template v-if="updating">{{ t('offlineReading.library.updating') }}</template>
        <template v-else-if="failed">{{ t('offlineReading.library.updateFailed') }}</template>
        <template v-else>{{ cachedLabel }}</template>
      </span>
      <button
        v-if="canUpdate"
        type="button"
        class="inline-flex h-7 items-center gap-1.5 rounded-md border border-input px-2 text-xs text-foreground hover:bg-muted disabled:opacity-50"
        :disabled="updating"
        data-testid="offline-library-update"
        @click="handleUpdate"
      >
        <RefreshCw class="size-3.5" :class="updating ? 'motion-safe:animate-spin' : ''" aria-hidden="true" />
        {{ t('offlineReading.library.update') }}
      </button>
    </div>
    <p v-if="loading || (updating && collections.length === 0)" class="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <Loader2 class="size-4 motion-safe:animate-spin" aria-hidden="true" /> {{ t('common.loading') }}
    </p>
    <p v-else-if="collections.length === 0" class="py-6 text-sm text-muted-foreground">
      {{ cachedAt ? t('offlineReading.library.noCollections') : t('offlineReading.library.notCopied') }}
    </p>
    <ul v-else class="divide-y divide-border rounded-lg border border-border bg-card">
      <li v-for="collection in collections" :key="collection.id">
        <RouterLink
          :to="collectionRoute(collection)"
          class="flex items-center gap-3 px-3 py-3 outline-hidden hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="offline-collection-link"
        >
          <AppIcon :icon="collection.icon" :fallback="FolderOpen" :size="18" class="text-muted-foreground" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-foreground">{{ collection.name }}</span>
            <span class="block text-xs text-muted-foreground">{{ t('offlineReading.library.bookCount', { count: collection.totalBooks }) }}</span>
          </span>
          <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>
  </div>
</template>
