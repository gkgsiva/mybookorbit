<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { BookMarked } from '@lucide/vue'
import type { HardcoverLibrarySummary } from '@bookorbit/types'
import { useHardcoverLibraryIds } from '../composables/useHardcoverLibraryIds'
import HardcoverLibraryCreateModal from './HardcoverLibraryCreateModal.vue'

const emit = defineEmits<{
  /** The new library exists; the caller closes its own dialog. */
  created: [libraryId: number]
}>()

const router = useRouter()
const { add } = useHardcoverLibraryIds()
const open = ref(false)

function handleOpen(): void {
  open.value = true
}

function handleClose(): void {
  open.value = false
}

async function handleCreated(summary: HardcoverLibrarySummary): Promise<void> {
  open.value = false
  add(summary.libraryId)
  emit('created', summary.libraryId)
  await router.push({ name: 'hardcover-library', params: { id: summary.libraryId } })
}
</script>

<template>
  <button
    type="button"
    class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-input px-2.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted"
    @click="handleOpen"
  >
    <BookMarked :size="14" aria-hidden="true" />
    <span class="hidden sm:inline">Create from Hardcover</span>
    <span class="sm:hidden">Hardcover</span>
  </button>
  <HardcoverLibraryCreateModal v-if="open" @close="handleClose" @created="handleCreated" />
</template>
