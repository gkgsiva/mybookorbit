<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { BucketBook, EditBucketBookPayload } from '@bookorbit/types'

import { formatBytes } from '@/lib/formatting'
import type { Choice } from '../lib/bucket-book-choice'
import BucketBookForm from './BucketBookForm.vue'

const SMALL_BUTTON = 'min-h-9 rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50'
const SHOWN_FILES = 3

const props = defineProps<{ book: BucketBook; disabled?: boolean }>()
const emit = defineEmits<{ edit: [workId: string, payload: EditBucketBookPayload]; hide: [workId: string, hidden: boolean] }>()
const selected = defineModel<boolean>('selected', { required: true })
const choice = defineModel<Choice>('choice', { required: true })
const { t } = useI18n()
const editing = ref(false)

const byline = computed(() => {
  const { authors, seriesName, seriesIndex } = props.book
  const series = seriesName && seriesIndex ? t('bookSources.match.series', { series: seriesName, number: seriesIndex }) : seriesName
  return [authors.join(', ') || t('bookSources.create.byUnknown'), series].filter(Boolean).join(' · ')
})
const certainty = computed(() => (props.book.clear ? 'clear' : props.book.pending ? 'pending' : 'check'))
const shownFiles = computed(() => props.book.files.slice(0, SHOWN_FILES))
const moreFiles = computed(() => props.book.files.length - shownFiles.value.length)
const needsChoice = computed(() => props.book.state === 'similar' || props.book.state === 'withFile')
const options = computed(() =>
  props.book.matches.map((match) => {
    const name = match.authors[0] ? `${match.title} (${match.authors[0]})` : match.title
    return { id: match.bookId, label: t(match.hasFiles ? 'bookSources.create.addToWithFile' : 'bookSources.create.addTo', { name }) }
  }),
)

function toggleEditing() {
  editing.value = !editing.value
}

function handleSave(payload: EditBucketBookPayload) {
  editing.value = false
  emit('edit', props.book.workId, payload)
}

function toggleHidden() {
  emit('hide', props.book.workId, !props.book.hidden)
}
</script>

<template>
  <li class="space-y-3 px-4 py-3" :class="selected ? 'bg-primary/5' : ''" data-test="bucket-book">
    <div class="flex items-start gap-3">
      <input
        v-if="!book.hidden"
        v-model="selected"
        type="checkbox"
        class="mt-0.5 size-5 shrink-0 accent-primary"
        :aria-label="t('bookSources.create.select', { title: book.title })"
      />
      <div class="min-w-0 flex-1">
        <p class="break-words text-sm font-medium text-foreground">
          <bdi>{{ book.title }}</bdi>
        </p>
        <p class="break-words text-xs text-muted-foreground">
          <bdi>{{ byline }}</bdi>
        </p>
        <p class="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-medium">
          <span class="rounded-full px-2 py-0.5" :class="book.clear ? 'bg-primary/15 text-primary' : 'bg-muted text-foreground'">
            {{ t(`bookSources.create.${certainty}`) }}
          </span>
          <span class="rounded-full bg-muted px-2 py-0.5 text-foreground">{{ t(`bookSources.create.state.${book.state}`) }}</span>
        </p>
        <ul class="mt-1.5 text-xs text-muted-foreground">
          <li v-for="file in shownFiles" :key="file.key" class="break-words" :title="file.key">
            <bdi>{{ file.name }}</bdi> · {{ formatBytes(file.sizeBytes) }}
          </li>
          <li v-if="moreFiles > 0">{{ t('bookSources.create.moreFiles', { count: moreFiles }) }}</li>
        </ul>
        <p v-if="book.error" class="mt-1 break-words text-xs text-destructive">{{ t('bookSources.create.error', { reason: book.error }) }}</p>
      </div>
      <div class="flex shrink-0 flex-col gap-1.5 sm:flex-row">
        <button
          type="button"
          :class="SMALL_BUTTON"
          :disabled="disabled"
          :aria-expanded="editing"
          :aria-label="t('bookSources.create.editNamed', { title: book.title })"
          @click="toggleEditing"
        >
          {{ t('bookSources.create.edit') }}
        </button>
        <button
          type="button"
          :class="SMALL_BUTTON"
          :disabled="disabled"
          :aria-label="t(book.hidden ? 'bookSources.create.unhideNamed' : 'bookSources.create.hideNamed', { title: book.title })"
          @click="toggleHidden"
        >
          {{ t(book.hidden ? 'bookSources.create.unhide' : 'bookSources.create.hide') }}
        </button>
      </div>
    </div>
    <select
      v-if="needsChoice && !book.hidden"
      v-model="choice"
      class="h-10 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
      :aria-label="t('bookSources.create.choice', { title: book.title })"
    >
      <option v-if="book.state === 'withFile'" value="auto">{{ t('bookSources.create.takeOff') }}</option>
      <option value="new">{{ t('bookSources.create.asNew') }}</option>
      <option v-for="option in options" :key="option.id" :value="option.id">{{ option.label }}</option>
    </select>
    <BucketBookForm v-if="editing" :book="book" :disabled="disabled" @save="handleSave" @cancel="toggleEditing" />
  </li>
</template>
