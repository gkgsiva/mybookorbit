<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { BookMarked } from '@lucide/vue'
import { useHardcoverLibraryIds } from '../composables/useHardcoverLibraryIds'

const props = defineProps<{ libraryId: number }>()

const { ids, load } = useHardcoverLibraryIds()
const isHardcover = computed(() => ids.value.has(props.libraryId))

onMounted(() => void load())
</script>

<template>
  <RouterLink
    v-if="isHardcover"
    :to="{ name: 'hardcover-library', params: { id: libraryId } }"
    class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-input px-3 text-[13px] font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted"
  >
    <BookMarked :size="14" class="text-muted-foreground" aria-hidden="true" />
    Hardcover
  </RouterLink>
</template>
