<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { formatDate } from '@/i18n/formatters'
import { useAutoMatch } from '../composables/useAutoMatch'

const props = defineProps<{ libraryId: number }>()
const { t } = useI18n()
const { state, saving, error, load, save } = useAutoMatch(props.libraryId)

const when = (iso: string) => formatDate(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' })

onMounted(load)
</script>

<template>
  <section v-if="state" class="space-y-3 rounded-lg border border-border bg-card p-4" data-test="auto-match">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0 space-y-1">
        <label for="auto-match" class="text-sm font-medium text-foreground">{{ t('bookSources.match.auto.label') }}</label>
        <p class="text-xs text-muted-foreground">{{ t('bookSources.match.auto.hint') }}</p>
      </div>
      <ToggleSwitch id="auto-match" :model-value="state.enabled" :disabled="saving" @update:model-value="save" />
    </div>
    <p v-if="error" class="text-sm text-destructive" role="alert">{{ t('bookSources.match.auto.saveFailed', { reason: error }) }}</p>
    <template v-if="state.enabled">
      <p v-if="state.error" class="text-sm text-destructive">{{ t('bookSources.match.auto.checkFailed', { reason: state.error }) }}</p>
      <p class="text-xs text-muted-foreground">
        {{ state.checkedAt ? t('bookSources.match.auto.lastChecked', { date: when(state.checkedAt) }) : t('bookSources.match.auto.notChecked') }}
        <template v-if="state.checkedAt && state.recent.length === 0">{{ t('bookSources.match.auto.nothing') }}</template>
      </p>
    </template>
    <details v-if="state.recent.length > 0" class="text-sm" data-test="auto-match-recent">
      <summary class="flex min-h-11 cursor-pointer items-center font-medium text-foreground">
        {{ t('bookSources.match.auto.recent') }} ({{ state.recent.length }})
      </summary>
      <ul class="divide-y divide-border">
        <li v-for="file in state.recent" :key="`${file.bookId} ${file.folder}/${file.fileName}`" class="py-2">
          <RouterLink :to="{ name: 'book-detail', params: { bookId: file.bookId } }" class="font-medium text-foreground hover:underline">
            <bdi>{{ file.title || t('bookSources.match.untitled') }}</bdi>
          </RouterLink>
          <p class="break-words text-xs" :class="file.error ? 'text-destructive' : 'text-muted-foreground'">
            {{
              file.error
                ? t('bookSources.match.auto.failed', { file: file.fileName, reason: file.error })
                : t('bookSources.match.auto.added', { file: file.fileName, date: when(file.at) })
            }}
          </p>
        </li>
      </ul>
      <p class="pt-2 text-xs text-muted-foreground">{{ t('bookSources.match.auto.removeHint') }}</p>
    </details>
  </section>
</template>
