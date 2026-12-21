<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { X } from '@lucide/vue'
import { useCollections } from '../composables/useCollections'
import IconPicker from '@/components/IconPicker.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { useLibraries } from '@/features/library/composables/useLibraries'
import { useLibraryQueryParam } from '@/composables/useLibraryQueryParam'
import { api } from '@/lib/api'
import type { CollectionType } from '@bookorbit/types'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const { createCollection } = useCollections()
const { libraries, fetchLibraries } = useLibraries()
const selectedLibraryId = useLibraryQueryParam()
const { t } = useI18n()

const name = ref('')
const icon = ref('')
const isPublic = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const trimmedName = computed(() => name.value.trim())
const trimmedIcon = computed(() => icon.value.trim())
const collectionType = ref<CollectionType>('custom')
const sourceQuery = ref('')
const sourceItems = ref<Array<{ id: number; name: string }>>([])
const selectedSourceId = ref<number | null>(null)
const sourceLoading = ref(false)
const sourceError = ref<string | null>(null)

onMounted(() => {
  void fetchLibraries()
})

async function searchSource() {
  if (selectedLibraryId.value == null || sourceQuery.value.trim().length === 0) return
  sourceLoading.value = true
  sourceError.value = null
  sourceItems.value = []
  try {
    const endpoint =
      collectionType.value === 'author'
        ? `/api/v1/authors?libraryId=${selectedLibraryId.value}&q=${encodeURIComponent(sourceQuery.value.trim())}&size=20`
        : `/api/v1/series?libraryId=${selectedLibraryId.value}&q=${encodeURIComponent(sourceQuery.value.trim())}&size=20`
    const response = await api(endpoint)
    if (!response.ok) throw new Error('Source search failed')
    const data = (await response.json()) as { items: Array<{ id: number; name: string }> }
    sourceItems.value = data.items ?? []
  } catch {
    sourceError.value = t('collection.dialog.sourceSearchFailed')
  } finally {
    sourceLoading.value = false
  }
}

function selectSource(source: { id: number; name: string }) {
  selectedSourceId.value = source.id
  sourceQuery.value = source.name
  sourceItems.value = []
}

async function submit() {
  if (!trimmedName.value) {
    error.value = t('collection.dialog.nameRequired')
    return
  }
  if (!trimmedIcon.value) {
    error.value = t('collection.dialog.iconRequired')
    return
  }
  if (collectionType.value !== 'custom' && selectedSourceId.value == null) {
    error.value = t('collection.dialog.sourceRequired')
    return
  }
  saving.value = true
  error.value = null
  try {
    if (selectedLibraryId.value == null) {
      error.value = t('collection.dialog.libraryRequired')
      return
    }
    const collection = await createCollection(
      trimmedName.value,
      trimmedIcon.value,
      undefined,
      isPublic.value || undefined,
      selectedLibraryId.value,
      collectionType.value,
      collectionType.value === 'author' ? (selectedSourceId.value ?? undefined) : undefined,
      collectionType.value === 'series' ? (selectedSourceId.value ?? undefined) : undefined,
    )
    name.value = ''
    icon.value = ''
    isPublic.value = false
    collectionType.value = 'custom'
    sourceQuery.value = ''
    sourceItems.value = []
    selectedSourceId.value = null
    emit('close')
    router.push({ name: 'collection', params: { id: collection.id } })
  } catch {
    error.value = t('collection.dialog.createFailed')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center">
      <div class="absolute inset-0 bg-scrim" @click="emit('close')" />
      <div class="relative z-10 w-full max-w-md mx-4 bg-card border border-border rounded-lg shadow-2xl p-6">
        <div class="flex items-center justify-between mb-5">
          <h2 class="text-base font-semibold text-foreground">{{ t('collection.createDialog.title') }}</h2>
          <button @click="emit('close')" class="text-muted-foreground hover:text-foreground transition-colors">
            <X :size="18" />
          </button>
        </div>

        <form @submit.prevent="submit" class="flex flex-col gap-4">
          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium text-foreground">{{ t('collection.dialog.name') }}</label>
            <input
              v-model="name"
              type="text"
              :placeholder="t('collection.createDialog.namePlaceholder')"
              autofocus
              class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium text-foreground">{{ t('collection.dialog.icon') }}</label>
            <IconPicker v-model="icon" :placeholder="t('collection.dialog.iconPlaceholder')" />
          </div>

          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium text-foreground">{{ t('collection.dialog.library') }}</label>
            <select
              v-model="selectedLibraryId"
              class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option :value="null" disabled>{{ t('collection.dialog.selectLibrary') }}</option>
              <option v-for="library in libraries" :key="library.id" :value="library.id">{{ library.name }}</option>
            </select>
          </div>

          <div class="flex flex-col gap-1.5">
            <label class="text-sm font-medium text-foreground">{{ t('collection.dialog.type') }}</label>
            <select v-model="collectionType" class="h-9 rounded-md border border-input bg-background text-foreground text-sm px-3">
              <option value="custom">{{ t('collection.dialog.typeCustom') }}</option>
              <option value="author">{{ t('collection.dialog.typeAuthor') }}</option>
              <option value="series">{{ t('collection.dialog.typeSeries') }}</option>
            </select>
          </div>

          <div v-if="collectionType !== 'custom'" class="flex flex-col gap-2">
            <label class="text-sm font-medium text-foreground">
              {{ collectionType === 'author' ? t('collection.dialog.author') : t('collection.dialog.series') }}
            </label>
            <div class="flex gap-2">
              <input
                v-model="sourceQuery"
                type="search"
                class="h-9 flex-1 rounded-md border border-input bg-background text-foreground text-sm px-3"
              />
              <button
                type="button"
                :disabled="sourceLoading || selectedLibraryId == null || sourceQuery.trim().length === 0"
                class="h-9 px-3 rounded-md border border-input text-sm"
                @click="searchSource"
              >
                {{ t('collection.dialog.search') }}
              </button>
            </div>
            <div v-if="sourceItems.length > 0" class="max-h-40 overflow-y-auto rounded-md border border-border">
              <button
                v-for="source in sourceItems"
                :key="source.id"
                type="button"
                class="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                @click="selectSource(source)"
              >
                {{ source.name }}
              </button>
            </div>
            <p v-if="sourceError" class="text-xs text-destructive">{{ sourceError }}</p>
          </div>

          <div class="flex items-center justify-between py-1">
            <div>
              <p class="text-sm font-medium text-foreground">{{ t('collection.visibleToAll') }}</p>
              <p class="mt-0.5 text-xs text-muted-foreground">{{ t('collection.visibleToAllHint') }}</p>
            </div>
            <ToggleSwitch v-model="isPublic" :aria-label="t('collection.visibleToAll')" />
          </div>

          <p v-if="error" class="text-sm text-destructive">{{ error }}</p>

          <div class="flex justify-end gap-2 mt-1">
            <button
              type="button"
              @click="emit('close')"
              class="h-9 px-4 rounded-md border border-input bg-background text-sm text-foreground hover:bg-muted transition-colors"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="submit"
              :disabled="
                !trimmedName || !trimmedIcon || selectedLibraryId == null || (collectionType !== 'custom' && selectedSourceId == null) || saving
              "
              class="h-9 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {{ saving ? t('collection.dialog.creating') : t('collection.addToSheet.create') }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>
