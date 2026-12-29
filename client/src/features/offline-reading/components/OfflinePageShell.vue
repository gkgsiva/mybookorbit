<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useOnline } from '@vueuse/core'
import type { RouteLocationRaw } from 'vue-router'
import { ChevronLeft, CloudOff } from '@lucide/vue'

defineProps<{
  title?: string
  description?: string | null
  /** Where the arrow leads; the first offline page has none. */
  back?: RouteLocationRaw
  /** The page of the app this one stands in for, offered while there is a network. */
  fullPage: RouteLocationRaw
}>()

const { t } = useI18n()
const online = useOnline()
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
    <RouterLink v-if="back" :to="back" class="inline-flex h-8 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ChevronLeft class="size-4" aria-hidden="true" /> {{ t('offlineReading.page.title') }}
    </RouterLink>
    <header class="flex flex-wrap items-center gap-3">
      <div v-if="title" class="min-w-0 basis-full sm:flex-1 sm:basis-0">
        <h1 class="text-xl font-semibold wrap-break-word text-foreground">{{ title }}</h1>
        <p v-if="description" class="text-sm text-muted-foreground">{{ description }}</p>
      </div>
      <RouterLink v-if="online" :to="fullPage" class="inline-flex h-8 items-center rounded-md border border-input px-3 text-sm hover:bg-muted">
        {{ back ? t('offlineReading.library.fullPage') : t('offlineReading.page.back') }}
      </RouterLink>
      <slot name="actions" />
    </header>
    <p v-if="!online" class="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground" role="status">
      <CloudOff class="size-4 shrink-0" aria-hidden="true" /> {{ t('offlineReading.page.offline') }}
    </p>
    <slot />
  </div>
</template>
