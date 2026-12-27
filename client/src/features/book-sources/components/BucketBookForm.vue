<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseSeriesIndex, type BucketBook, type EditBucketBookPayload } from '@bookorbit/types'

const INPUT = 'mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground'

const props = defineProps<{ book: BucketBook; disabled?: boolean }>()
const emit = defineEmits<{ save: [payload: EditBucketBookPayload]; cancel: [] }>()
const { t } = useI18n()

const form = reactive({
  title: props.book.title,
  authors: props.book.authors.join('; '),
  seriesName: props.book.seriesName ?? '',
  seriesIndex: props.book.seriesIndex ?? '',
})
const numberValid = computed(() => form.seriesIndex.trim() === '' || parseSeriesIndex(form.seriesIndex) !== null)
const valid = computed(() => form.title.trim() !== '' && numberValid.value)

function handleSave() {
  if (!valid.value) return
  const seriesName = form.seriesName.trim() || null
  emit('save', {
    title: form.title.trim(),
    authors: form.authors
      .split(';')
      .map((name) => name.trim())
      .filter(Boolean),
    seriesName,
    seriesIndex: seriesName ? parseSeriesIndex(form.seriesIndex) : null,
  })
}

function handleCancel() {
  emit('cancel')
}
</script>

<template>
  <form class="grid gap-3 sm:grid-cols-[2fr_1fr]" data-test="bucket-book-form" @submit.prevent="handleSave">
    <label class="text-xs text-muted-foreground sm:col-span-2">
      {{ t('bookSources.create.fieldTitle') }}
      <input v-model="form.title" type="text" maxlength="1000" required :class="INPUT" />
    </label>
    <label class="text-xs text-muted-foreground sm:col-span-2">
      {{ t('bookSources.create.fieldAuthors') }}
      <input v-model="form.authors" type="text" :class="INPUT" />
    </label>
    <label class="text-xs text-muted-foreground">
      {{ t('bookSources.create.fieldSeries') }}
      <input v-model="form.seriesName" type="text" maxlength="500" :class="INPUT" />
    </label>
    <label class="text-xs text-muted-foreground">
      {{ t('bookSources.create.fieldNumber') }}
      <input v-model="form.seriesIndex" type="text" inputmode="decimal" maxlength="20" :aria-invalid="!numberValid" :class="INPUT" />
    </label>
    <div class="flex gap-2 sm:col-span-2">
      <button
        type="submit"
        class="min-h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        :disabled="disabled || !valid"
      >
        {{ t('common.save') }}
      </button>
      <button type="button" class="min-h-10 rounded-md border border-input px-4 text-sm text-foreground hover:bg-muted" @click="handleCancel">
        {{ t('common.cancel') }}
      </button>
    </div>
  </form>
</template>
