<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, Check, LoaderCircle, Plus, RefreshCw, X } from '@lucide/vue'
import { useCollections } from '@/features/collection/composables/useCollections'
import type { Collection, CollectionDiscovery, CollectionDiscoveryConfirmation } from '@bookorbit/types'

const props = defineProps<{ collection: Collection }>()

const { t, locale } = useI18n()
const { updateCollectionFollowing, checkCollectionDiscoveries, fetchCollectionDiscoveries, processCollectionDiscoveries, refreshCollections } =
  useCollections()

const pending = ref<CollectionDiscovery[]>([])
const failed = ref<CollectionDiscovery[]>([])
const added = ref<CollectionDiscovery[]>([])
const selectedIds = ref<number[]>([])
const selectedExistingBookIds = ref<Record<number, number | undefined>>({})
const loading = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const success = ref<string | null>(null)

const reviewItems = computed(() => [...pending.value, ...failed.value, ...added.value])
const lastChecked = computed(() => {
  if (!props.collection.lastDiscoveryAt) return t('collection.following.neverChecked')
  const date = new Date(props.collection.lastDiscoveryAt)
  return Number.isNaN(date.getTime())
    ? t('collection.following.neverChecked')
    : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(date)
})

async function loadReviewItems() {
  loading.value = true
  error.value = null
  try {
    const [pendingPage, failedPage, addedPage] = await Promise.all([
      fetchCollectionDiscoveries(props.collection.id, 'pending', 50),
      fetchCollectionDiscoveries(props.collection.id, 'failed', 50),
      fetchCollectionDiscoveries(props.collection.id, 'added', 50),
    ])
    pending.value = pendingPage.items
    failed.value = failedPage.items
    added.value = addedPage.items
    const pendingIds = new Set(pending.value.map((item) => item.id))
    selectedIds.value = selectedIds.value.filter((id) => pendingIds.has(id))
    selectedExistingBookIds.value = Object.fromEntries(Object.entries(selectedExistingBookIds.value).filter(([id]) => pendingIds.has(Number(id))))
    return true
  } catch {
    error.value = t('collection.following.loadFailed')
    return false
  } finally {
    loading.value = false
  }
}

async function changeFollowing(enabled: boolean) {
  busy.value = true
  error.value = null
  try {
    await updateCollectionFollowing(props.collection.id, { followingEnabled: enabled })
  } catch {
    error.value = t('collection.following.updateFailed')
  } finally {
    busy.value = false
  }
}

async function changeAutoAdd(enabled: boolean) {
  busy.value = true
  error.value = null
  try {
    await updateCollectionFollowing(props.collection.id, { autoAddEnabled: enabled })
  } catch {
    error.value = t('collection.following.updateFailed')
  } finally {
    busy.value = false
  }
}

function handleToggleFollowing() {
  void changeFollowing(!props.collection.followingEnabled)
}

function handleToggleAutoAdd() {
  void changeAutoAdd(!props.collection.autoAddEnabled)
}

async function checkNow() {
  busy.value = true
  error.value = null
  try {
    await checkCollectionDiscoveries(props.collection.id)
    await Promise.all([loadReviewItems(), refreshCollections()])
  } catch {
    error.value = t('collection.following.checkFailed')
  } finally {
    busy.value = false
  }
}

async function processItems(action: 'approve' | 'dismiss' | 'retry', ids: number[], confirmations?: CollectionDiscoveryConfirmation[]) {
  if (ids.length === 0) return
  busy.value = true
  error.value = null
  success.value = null
  try {
    const result = await processCollectionDiscoveries(props.collection.id, action, ids, confirmations)
    selectedIds.value = selectedIds.value.filter((id) => !ids.includes(id))
    const [reloaded] = await Promise.all([loadReviewItems(), refreshCollections()])
    if (!reloaded) return
    if ((result.failed ?? 0) > 0 || (result.pending ?? 0) > 0) error.value = t('collection.following.reviewAgain')
    else success.value = t('collection.following.actionCompleted')
  } catch {
    error.value = t('collection.following.actionFailed')
  } finally {
    busy.value = false
  }
}

function confirmationFor(item: CollectionDiscovery): CollectionDiscoveryConfirmation | undefined {
  const choice = item.existingBookStatus === 'existing' ? item.existingBookId : selectedExistingBookIds.value[item.id]
  if (choice === 0) return { discoveryId: item.id, separateFromBookIds: item.existingBookIds }
  return choice == null ? undefined : { discoveryId: item.id, bookId: choice }
}

function selectedMatch(item: CollectionDiscovery) {
  return item.existingBookMatches.find((match) => match.bookId === selectedExistingBookIds.value[item.id])
}

function addSelected() {
  const ids = selectedIds.value.filter((id) => pending.value.some((item) => item.id === id))
  const confirmations = ids.flatMap((id) => {
    const item = pending.value.find((candidate) => candidate.id === id)
    if (!item) return []
    const confirmation = confirmationFor(item)
    return confirmation ? [confirmation] : []
  })
  if (
    ids.some((id) => {
      const item = pending.value.find((candidate) => candidate.id === id)
      return item?.existingBookStatus === 'ambiguous' && (item.existingMatchOverflow || selectedExistingBookIds.value[id] == null)
    })
  ) {
    error.value = t('collection.following.chooseMatch')
    return
  }
  void processItems('approve', ids, confirmations)
}

function retryOne(id: number) {
  void processItems('retry', [id])
}

function addOne(id: number) {
  const item = pending.value.find((candidate) => candidate.id === id)
  if (item?.existingBookStatus === 'ambiguous' && (item.existingMatchOverflow || selectedExistingBookIds.value[id] == null)) {
    error.value = t('collection.following.chooseMatch')
    return
  }
  const confirmation = item ? confirmationFor(item) : undefined
  void processItems('approve', [id], confirmation ? [confirmation] : undefined)
}

function dismissOne(id: number) {
  void processItems('dismiss', [id])
}

function formatDiscoveredAt(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? t('collection.following.unknown')
    : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(date)
}

function publication(candidate: CollectionDiscovery['candidate']) {
  return candidate.publishedDate ?? (candidate.publishedYear ? String(candidate.publishedYear) : t('collection.following.unknown'))
}

watch(
  () => props.collection.id,
  () => {
    selectedIds.value = []
    void loadReviewItems()
  },
)

onMounted(() => {
  void loadReviewItems()
})
</script>

<template>
  <section class="mx-4 mb-4 rounded-lg border border-border bg-card p-4 md:mx-6" :aria-label="t('collection.following.title')">
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-sm font-semibold text-foreground">{{ t('collection.following.title') }}</h2>
          <p class="mt-1 max-w-2xl text-xs text-muted-foreground">{{ t('collection.following.explanation') }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="min-h-11 rounded-md border border-input px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            :disabled="busy"
            @click="handleToggleFollowing"
          >
            {{ collection.followingEnabled ? t('collection.following.unfollow') : t('collection.following.follow') }}
          </button>
          <button
            type="button"
            class="min-h-11 rounded-md border border-input px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            :disabled="busy"
            :aria-pressed="collection.autoAddEnabled"
            @click="handleToggleAutoAdd"
          >
            {{ collection.autoAddEnabled ? t('collection.following.disableAutoAdd') : t('collection.following.enableAutoAdd') }}
          </button>
          <button
            type="button"
            class="inline-flex min-h-11 items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            :disabled="busy"
            @click="checkNow"
          >
            <RefreshCw :size="14" aria-hidden="true" />
            {{ t('collection.following.checkNow') }}
          </button>
        </div>
      </div>

      <div class="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <span>{{ t('collection.following.lastChecked', { date: lastChecked }) }}</span>
        <span>{{
          t('collection.following.status', { status: t(`collection.following.statuses.${collection.lastDiscoveryStatus ?? 'never'}`) })
        }}</span>
      </div>
      <p class="text-xs text-muted-foreground">{{ t('collection.following.autoAddHint') }}</p>

      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <p v-if="success" role="status" class="text-sm text-foreground">{{ success }}</p>
      <div v-if="loading" class="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle :size="16" class="animate-spin" aria-hidden="true" />
        {{ t('common.loading') }}
      </div>
      <div v-else-if="reviewItems.length" class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-medium text-foreground">{{ t('collection.following.reviewTitle', { count: pending.length }) }}</h3>
          <button
            v-if="selectedIds.some((id) => pending.some((item) => item.id === id))"
            type="button"
            class="min-h-11 rounded-md border border-input px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            :disabled="busy"
            @click="addSelected"
          >
            {{ t('collection.following.addSelected') }}
          </button>
        </div>
        <article v-for="item in reviewItems" :key="item.id" class="flex gap-3 rounded-md border border-border p-3">
          <input
            v-if="item.status === 'pending'"
            v-model="selectedIds"
            type="checkbox"
            :value="item.id"
            :aria-label="t('collection.following.selectBook', { title: item.candidate.title ?? item.candidate.displayTitle ?? '' })"
            :disabled="busy || item.existingMatchOverflow"
            class="mt-1 size-6 shrink-0 self-start accent-primary"
          />
          <img
            v-if="item.candidate.coverUrl"
            :src="item.candidate.coverUrl"
            alt=""
            class="h-20 w-14 shrink-0 rounded object-cover bg-muted"
            loading="lazy"
          />
          <div v-else class="flex h-20 w-14 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
            <BookOpen :size="20" aria-hidden="true" />
          </div>
          <div class="min-w-0 flex-1">
            <h4 class="truncate text-sm font-medium text-foreground">{{ item.candidate.title ?? item.candidate.displayTitle }}</h4>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ item.candidate.authors?.join(', ') || t('collection.following.unknown') }}
              <span v-if="item.candidate.seriesName"> · {{ item.candidate.seriesName }}</span>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ t('collection.following.publication', { date: publication(item.candidate) }) }}
              · {{ t('collection.following.discovered', { date: formatDiscoveredAt(item.discoveredAt) }) }}
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ t(`collection.following.discoveryStates.${item.status}`) }}
              <span v-if="item.status === 'added' && item.autoAdded"> · {{ t('collection.following.addedAutomatically') }}</span>
            </p>
            <p class="mt-1 text-xs text-muted-foreground">
              {{ t(`collection.following.existing.${item.existingBookStatus}`) }}
              <span v-if="item.existingHasFiles !== null">
                · {{ item.existingHasFiles ? t('collection.following.filesAvailable') : t('collection.following.noFiles') }}
              </span>
            </p>
            <label
              v-if="
                item.status === 'pending' && item.existingBookStatus === 'ambiguous' && item.existingBookIds.length && !item.existingMatchOverflow
              "
              class="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
            >
              {{ t('collection.following.chooseResolution') }}
              <select
                v-model.number="selectedExistingBookIds[item.id]"
                :disabled="busy"
                class="min-h-11 w-full max-w-full rounded border border-input bg-background px-2 py-1 text-foreground sm:w-auto sm:max-w-48"
              >
                <option :value="undefined">{{ t('collection.following.chooseMatch') }}</option>
                <option v-for="match in item.existingBookMatches" :key="match.bookId" :value="match.bookId">
                  {{ match.title || t('collection.following.bookId', { id: match.bookId }) }}
                  · {{ match.authors.join(', ') || t('collection.following.unknown') }}
                  <template v-if="match.seriesName"> · {{ match.seriesName }} {{ match.seriesIndex }}</template>
                  <template v-if="match.publishedYear"> · {{ match.publishedYear }}</template>
                  · {{ match.hasFiles ? t('collection.following.filesAvailable') : t('collection.following.noFiles') }} ·
                  {{ match.reasons.map((reason) => t(`collection.following.matchReasons.${reason}`)).join(', ') }}
                </option>
                <option v-if="!item.existingBookMatches.some((match) => match.confirmed)" :value="0">
                  {{ t('collection.following.createSeparate') }}
                </option>
              </select>
            </label>
            <p v-if="selectedMatch(item)" class="mt-1 break-words text-xs text-muted-foreground">
              {{ selectedMatch(item)?.title }} · {{ selectedMatch(item)?.authors.join(', ') || t('collection.following.unknown') }}
              <template v-if="selectedMatch(item)?.seriesName">
                · {{ selectedMatch(item)?.seriesName }} {{ selectedMatch(item)?.seriesIndex }}
              </template>
              <template v-if="selectedMatch(item)?.publishedYear"> · {{ selectedMatch(item)?.publishedYear }}</template>
              · {{ selectedMatch(item)?.hasFiles ? t('collection.following.filesAvailable') : t('collection.following.noFiles') }} ·
              {{
                selectedMatch(item)
                  ?.reasons.map((reason) => t(`collection.following.matchReasons.${reason}`))
                  .join(', ')
              }}
            </p>
            <p v-if="item.existingMatchOverflow" class="mt-1 text-xs text-destructive">{{ t('collection.following.tooManyMatches') }}</p>
            <p v-if="item.error" class="mt-1 text-xs text-destructive">{{ item.error }}</p>
            <div class="mt-2 flex flex-wrap gap-2">
              <button
                v-if="item.status === 'pending'"
                type="button"
                class="inline-flex min-h-11 items-center gap-1 rounded-md border border-input px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                :disabled="busy || item.existingMatchOverflow"
                @click="addOne(item.id)"
              >
                <Plus :size="13" aria-hidden="true" />
                {{ t('collection.following.add') }}
              </button>
              <button
                v-if="item.status === 'failed'"
                type="button"
                class="inline-flex min-h-11 items-center gap-1 rounded-md border border-input px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                :disabled="busy"
                @click="retryOne(item.id)"
              >
                <RefreshCw :size="13" aria-hidden="true" />
                {{ t('common.retry') }}
              </button>
              <button
                v-if="item.status === 'pending' || item.status === 'failed'"
                type="button"
                class="inline-flex min-h-11 items-center gap-1 rounded-md border border-input px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                :disabled="busy"
                @click="dismissOne(item.id)"
              >
                <X :size="13" aria-hidden="true" />
                {{ t('collection.following.dismiss') }}
              </button>
              <span v-if="item.status === 'added'" class="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Check :size="13" aria-hidden="true" />
                {{ t(item.autoAdded ? 'collection.following.addedAutomatically' : 'collection.following.added') }}
              </span>
            </div>
          </div>
        </article>
      </div>
      <p v-else class="text-sm text-muted-foreground">{{ t('collection.following.empty') }}</p>
    </div>
  </section>
</template>
