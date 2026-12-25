<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Cloud, Copy } from '@lucide/vue'

import { useBookCloudFolder } from '@/features/book/composables/useBookCloudFolder'
import { copyToClipboard } from '@/lib/clipboard'

const COPIED_FOR_MS = 2000

const props = defineProps<{ bookId: number }>()

const { t } = useI18n()
const { path } = useBookCloudFolder(() => props.bookId)
const copied = ref(false)

async function copyPath() {
  if (!path.value || !(await copyToClipboard(path.value))) return
  copied.value = true
  window.setTimeout(() => {
    copied.value = false
  }, COPIED_FOR_MS)
}
</script>

<template>
  <section v-if="path" class="flex shrink-0 items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5" data-test="book-cloud-folder">
    <Cloud class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      <p class="text-xs font-medium text-muted-foreground">{{ t('book.detail.files.cloudFolder.title') }}</p>
      <p class="mt-0.5 break-all font-mono text-xs text-foreground">
        <bdi dir="ltr">{{ path }}</bdi>
      </p>
      <p class="mt-1 text-xs text-muted-foreground">{{ t('book.detail.files.cloudFolder.hint') }}</p>
    </div>
    <button
      type="button"
      class="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :aria-label="copied ? t('book.detail.files.cloudFolder.copied') : t('book.detail.files.cloudFolder.copy')"
      @click="copyPath"
    >
      <Check v-if="copied" class="size-4 text-success" aria-hidden="true" />
      <Copy v-else class="size-4" aria-hidden="true" />
    </button>
  </section>
</template>
