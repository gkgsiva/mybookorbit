<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FolderOpen, LibraryBig, Plus, UserRound } from '@lucide/vue'
import AppIcon from '@/components/AppIcon.vue'
import CreateCollectionDialog from '@/features/collection/components/CreateCollectionDialog.vue'
import { useCollections } from '@/features/collection/composables/useCollections'
import type { Collection, CollectionType } from '@bookorbit/types'

const props = defineProps<{ libraryId: number; canCreate: boolean }>()

const { t } = useI18n()
const { collections, loading, error, fetchCollections } = useCollections()
const createOpen = ref(false)

const libraryCollections = computed(() => collections.value.filter((collection) => collection.libraryId === props.libraryId))
const pendingDiscoveryCount = computed(() =>
  libraryCollections.value.reduce((total, collection) => total + (collection.pendingDiscoveryCount ?? 0), 0),
)

function collectionTypeLabel(type: CollectionType) {
  return t(`collection.dialog.typeLabels.${type}`)
}

function collectionTypeIcon(type: CollectionType) {
  if (type === 'author') return UserRound
  if (type === 'series') return LibraryBig
  return FolderOpen
}

function collectionCountText(collection: Collection) {
  return t('collection.libraryPanel.bookCount', { count: collection.bookCount })
}

function collectionAvailabilityText(collection: Collection) {
  if (collection.booksWithFiles === undefined || collection.metadataOnlyBooks === undefined || collection.missingPhysicalFileBooks === undefined) {
    return []
  }
  return [
    t('collection.libraryPanel.withFiles', { count: collection.booksWithFiles }),
    t('collection.libraryPanel.withoutFiles', {
      count: collection.metadataOnlyBooks + collection.missingPhysicalFileBooks,
    }),
    t('collection.libraryPanel.metadataOnly', { count: collection.metadataOnlyBooks }),
    t('collection.libraryPanel.missingFiles', { count: collection.missingPhysicalFileBooks }),
  ]
}

function openCreate() {
  createOpen.value = true
}

function closeCreate() {
  createOpen.value = false
}

function retry() {
  void fetchCollections()
}

onMounted(() => {
  void fetchCollections()
})
</script>

<template>
  <section class="mx-4 mt-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('collection.libraryPanel.title')">
    <CreateCollectionDialog :open="createOpen" :initial-library-id="libraryId" @close="closeCreate" />

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-sm font-semibold text-foreground">{{ t('collection.libraryPanel.title') }}</h2>
        <p class="mt-1 text-xs text-muted-foreground">{{ t('collection.libraryPanel.count', { count: libraryCollections.length }) }}</p>
      </div>
      <button
        v-if="canCreate"
        type="button"
        class="inline-flex min-h-11 items-center gap-2 rounded-md bg-foreground px-3 text-sm font-medium text-background hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="openCreate"
      >
        <Plus :size="14" aria-hidden="true" />
        {{ t('collection.libraryPanel.create') }}
      </button>
    </div>

    <p v-if="pendingDiscoveryCount > 0" class="mt-3 rounded-md bg-primary/10 px-3 py-2 text-sm text-foreground" role="status">
      {{ t('collection.libraryPanel.pendingDiscoveries', { count: pendingDiscoveryCount }) }}
    </p>

    <p v-if="error" role="alert" class="mt-3 text-sm text-destructive">
      {{ t('collection.libraryPanel.loadFailed') }}
      <button type="button" class="ml-1 underline underline-offset-2" @click="retry">{{ t('views.common.retry') }}</button>
    </p>
    <div v-else-if="loading && libraryCollections.length === 0" class="mt-3 h-12 animate-pulse rounded-md bg-muted/50" aria-hidden="true" />
    <div v-else-if="libraryCollections.length === 0" class="mt-3 rounded-md border border-dashed border-border px-3 py-4 text-center">
      <p class="text-sm text-muted-foreground">{{ t('collection.libraryPanel.empty') }}</p>
      <button
        v-if="canCreate"
        type="button"
        class="mt-2 min-h-11 text-sm font-medium text-foreground underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        @click="openCreate"
      >
        {{ t('collection.libraryPanel.create') }}
      </button>
    </div>
    <div v-else class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
      <RouterLink
        v-for="collection in libraryCollections"
        :key="collection.id"
        :to="{ name: 'collection', params: { id: collection.id } }"
        class="flex min-w-0 items-center gap-3 rounded-md border border-border bg-background p-3 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <AppIcon :icon="collection.icon" :fallback="collectionTypeIcon(collection.type)" :size="17" />
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-1">
          <span class="truncate text-sm font-medium text-foreground">{{ collection.name }}</span>
          <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span class="inline-flex items-center gap-1">
              <component :is="collectionTypeIcon(collection.type)" :size="12" aria-hidden="true" />
              {{ collectionTypeLabel(collection.type) }}
            </span>
            <span>{{ collectionCountText(collection) }}</span>
            <span v-for="availability in collectionAvailabilityText(collection)" :key="availability">{{ availability }}</span>
            <span v-if="collection.type !== 'custom' && collection.followingEnabled" class="text-foreground">
              {{ t('collection.libraryPanel.following') }}
            </span>
            <span v-if="collection.pendingDiscoveryCount" class="font-medium text-foreground">
              {{ t('collection.libraryPanel.pendingDiscoveries', { count: collection.pendingDiscoveryCount }) }}
            </span>
          </span>
        </span>
      </RouterLink>
    </div>
  </section>
</template>
