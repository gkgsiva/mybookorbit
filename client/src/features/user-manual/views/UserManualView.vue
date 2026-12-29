<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { BookOpenText, Search } from '@lucide/vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import ManualSectionCard from '../components/ManualSectionCard.vue'
import { parseManual, searchManual } from '../lib/manual'
import manualSource from '../user-manual.md?raw'

const { t } = useI18n()
const route = useRoute()

const sections = parseManual(manualSource)
const query = ref('')
const visibleSections = computed(() => searchManual(sections, query.value))

onMounted(async () => {
  if (!route.hash) return
  await nextTick()
  document.getElementById(route.hash.slice(1))?.scrollIntoView()
})
</script>

<template>
  <div class="w-full max-w-6xl pt-2 pb-6">
    <PageTitleRow class="mb-5" :title="t('userManual.title')" :icon="BookOpenText">
      <template #facts>
        <span class="truncate max-sm:hidden">{{ t('userManual.subtitle') }}</span>
      </template>
    </PageTitleRow>

    <div class="lg:flex lg:gap-6">
      <nav v-if="visibleSections.length" class="mb-5 lg:order-last lg:mb-0 lg:w-60 lg:shrink-0" :aria-label="t('userManual.contents')">
        <div class="rounded-lg border border-border bg-card p-3 lg:sticky lg:top-2 lg:border-0 lg:bg-transparent lg:p-0">
          <p class="px-2 pb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{{ t('userManual.contents') }}</p>
          <ol class="sm:max-lg:columns-2">
            <li v-for="section in visibleSections" :key="section.id" class="break-inside-avoid">
              <a
                :href="`#${section.id}`"
                class="block rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                >{{ section.title }}</a
              >
            </li>
          </ol>
        </div>
      </nav>

      <div class="min-w-0 flex-1">
        <div class="relative mb-5">
          <Search :size="16" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            v-model="query"
            type="search"
            :placeholder="t('userManual.searchPlaceholder')"
            :aria-label="t('userManual.searchPlaceholder')"
            class="w-full rounded-md border border-input bg-background py-2 ps-9 pe-3 text-sm text-foreground focus:ring-2 focus:ring-primary/50 focus:outline-none"
          />
        </div>

        <p
          v-if="visibleSections.length === 0"
          class="rounded-lg border border-border bg-card p-6 text-center text-sm text-muted-foreground"
          role="status"
        >
          {{ t('userManual.noMatch') }}
        </p>
        <div v-else class="space-y-4">
          <ManualSectionCard v-for="section in visibleSections" :key="section.id" :section="section" />
        </div>
      </div>
    </div>
  </div>
</template>
