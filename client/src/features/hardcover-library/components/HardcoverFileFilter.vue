<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { GroupRule } from '@bookorbit/types'
import { useHardcoverLibraryIds } from '../composables/useHardcoverLibraryIds'
import { fileFilterMode, withFileFilter, type FileFilterMode } from '../lib/file-filter'

const props = defineProps<{ libraryId: number }>()
const filter = defineModel<GroupRule | undefined>({ required: true })

const { ids, load } = useHardcoverLibraryIds()
const isHardcover = computed(() => ids.value.has(props.libraryId))
const mode = computed(() => fileFilterMode(filter.value))

const OPTIONS: { mode: FileFilterMode; label: string }[] = [
  { mode: 'all', label: 'All' },
  { mode: 'has', label: 'Has file' },
  { mode: 'todo', label: 'To download' },
]

function choose(next: FileFilterMode): void {
  filter.value = withFileFilter(filter.value, next)
}

onMounted(() => void load())
</script>

<template>
  <div
    v-if="isHardcover"
    class="inline-flex h-8 shrink-0 items-center rounded-lg border border-input p-0.5"
    role="radiogroup"
    aria-label="Books by file"
  >
    <button
      v-for="option in OPTIONS"
      :key="option.mode"
      type="button"
      role="radio"
      class="h-full rounded-md px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors"
      :class="mode === option.mode ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'"
      :aria-checked="mode === option.mode"
      @click="choose(option.mode)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
