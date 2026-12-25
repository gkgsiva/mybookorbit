<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { BookOpen, CircleHelp, FileCheck, FileX, Plus } from '@lucide/vue'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'
import type { SourceBook } from '../lib/source-books'

const props = defineProps<{ book: SourceBook }>()
const selected = defineModel<boolean>('selected', { required: true })
/** For a similar book: the library book to use, or null to add it as a new one. */
const matchId = defineModel<number | null>('matchId', { required: true })

const STATUS_ICONS = { withFiles: FileCheck, withoutFiles: FileX, similar: CircleHelp, notInLibrary: Plus }

const { t } = useI18n()
const { coverUrl } = useCoverVersions()
const coverFailed = ref(false)

const title = computed(() => props.book.title || t('collection.preview.unknownTitle'))
const cover = computed(() => (props.book.bookId !== null ? coverUrl(props.book.bookId, 'thumbnail', props.book.coverVersion) : props.book.coverUrl))
const details = computed(() =>
  [
    props.book.authors.join(', '),
    props.book.seriesName ? `${props.book.seriesName}${props.book.seriesIndex ? ` #${props.book.seriesIndex}` : ''}` : '',
    props.book.publishedYear ? String(props.book.publishedYear) : '',
  ].filter(Boolean),
)
const matchOptions = computed(() =>
  props.book.matches.map((match) => {
    const about = [match.seriesIndex ? `#${match.seriesIndex}` : '', match.authors[0] ?? ''].filter(Boolean).join(', ')
    const name = about ? `${match.title} (${about})` : match.title
    return {
      id: match.bookId,
      label: match.hasFiles ? t('collection.sourceBooks.useWithFiles', { name }) : t('collection.sourceBooks.useWithoutFiles', { name }),
    }
  }),
)

function handleCoverError() {
  coverFailed.value = true
}
</script>

<template>
  <li class="rounded-md border border-border p-3" :class="selected ? 'bg-primary/5' : ''">
    <label class="flex cursor-pointer items-start gap-3">
      <input
        v-model="selected"
        type="checkbox"
        class="mt-1 size-4 shrink-0 accent-primary"
        :aria-label="t('collection.following.selectBook', { title })"
      />
      <img
        v-if="cover && !coverFailed"
        :src="cover"
        alt=""
        loading="lazy"
        class="h-16 w-11 shrink-0 rounded object-cover"
        @error="handleCoverError"
      />
      <span v-else class="flex h-16 w-11 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground" aria-hidden="true">
        <BookOpen :size="16" />
      </span>
      <span class="min-w-0 flex-1 text-xs text-muted-foreground">
        <span class="block break-words text-sm font-medium text-foreground">{{ title }}</span>
        <span v-for="detail in details" :key="detail" class="block break-words">{{ detail }}</span>
        <span
          class="mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
          :class="book.status === 'withFiles' ? 'bg-primary/10 text-primary' : 'bg-muted text-foreground'"
        >
          <component :is="STATUS_ICONS[book.status]" :size="12" aria-hidden="true" />
          {{ t(`collection.sourceBooks.status.${book.status}`) }}
        </span>
      </span>
    </label>
    <select
      v-if="book.status === 'similar'"
      v-model="matchId"
      :aria-label="t('collection.sourceBooks.matchLabel', { title })"
      class="mt-2 h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
    >
      <option v-for="option in matchOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
      <option :value="null">{{ t('collection.sourceBooks.addAsNew') }}</option>
    </select>
  </li>
</template>
