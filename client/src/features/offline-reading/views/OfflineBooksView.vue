<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import InstallAppButton from '@/features/pwa/components/InstallAppButton.vue'
import OfflineCollections from '../components/OfflineCollections.vue'
import OfflineKeptBooks from '../components/OfflineKeptBooks.vue'
import OfflinePageShell from '../components/OfflinePageShell.vue'

const TABS = ['books', 'collections'] as const
type Tab = (typeof TABS)[number]

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const tab = computed<Tab>(() => (route.query.tab === 'collections' ? 'collections' : 'books'))
const tabLabels = computed<Record<Tab, string>>(() => ({
  books: t('offlineReading.library.onDevice'),
  collections: t('titles.collections'),
}))

function selectTab(next: Tab): void {
  void router.replace({ query: next === 'books' ? {} : { tab: next } })
}
</script>

<template>
  <OfflinePageShell :title="t('offlineReading.page.title')" :description="t('offlineReading.page.description')" :full-page="{ path: '/' }">
    <template #actions><InstallAppButton /></template>
    <div class="flex gap-1 rounded-lg border border-border bg-muted p-1" role="group" :aria-label="t('offlineReading.page.title')">
      <button
        v-for="name in TABS"
        :key="name"
        type="button"
        class="h-8 flex-1 rounded-md px-3 text-sm font-medium"
        :class="tab === name ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
        :aria-pressed="tab === name"
        :data-testid="`offline-tab-${name}`"
        @click="selectTab(name)"
      >
        {{ tabLabels[name] }}
      </button>
    </div>
    <OfflineCollections v-if="tab === 'collections'" />
    <OfflineKeptBooks v-else />
  </OfflinePageShell>
</template>
