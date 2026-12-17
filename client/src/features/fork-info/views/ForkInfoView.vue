<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink, Info } from '@lucide/vue'
import PageTitleRow from '@/components/page-header/PageTitleRow.vue'
import { useForkInfo } from '../composables/useForkInfo'

const { info, error } = useForkInfo()

const deployedAt = computed(() => {
  const raw = info.value?.deployment.deployedAt
  return raw ? new Date(raw).toLocaleString() : null
})
const commitShort = computed(() => info.value?.deployment.commit?.slice(0, 7) ?? null)
const commitUrl = computed(() => (info.value?.deployment.commit ? `${info.value.repository}/commit/${info.value.deployment.commit}` : null))
const compareUrl = computed(() => (info.value ? `${info.value.repository}/compare/${info.value.base.commit}...main` : null))

function pullUrl(n: number): string {
  return `${info.value?.repository ?? ''}/pull/${n}`
}
</script>

<template>
  <div class="w-full max-w-4xl pt-2 pb-6">
    <PageTitleRow class="mb-5" title="About this build" :icon="Info">
      <template #facts>
        <span class="truncate">What is running, what it is based on, and what this fork changed</span>
      </template>
    </PageTitleRow>

    <p v-if="error" class="text-sm text-destructive">{{ error }}</p>

    <template v-else-if="info">
      <dl class="mb-8 grid gap-x-6 gap-y-3 rounded-lg border border-border bg-card p-4 text-sm sm:grid-cols-[max-content_1fr]">
        <dt class="text-muted-foreground">Fork version</dt>
        <dd class="font-medium text-foreground" data-testid="fork-version">{{ info.forkVersion }}</dd>

        <dt class="text-muted-foreground">Based on</dt>
        <dd class="text-foreground">
          <a :href="info.base.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 hover:underline">
            {{ info.base.name }} {{ info.base.version }} <ExternalLink :size="12" aria-hidden="true" />
          </a>
          <span class="text-muted-foreground"> (commit {{ info.base.commit }})</span>
        </dd>

        <dt class="text-muted-foreground">Deployed commit</dt>
        <dd class="text-foreground">
          <a v-if="commitUrl" :href="commitUrl" target="_blank" rel="noopener noreferrer" class="font-mono hover:underline">{{ commitShort }}</a>
          <span v-else class="text-muted-foreground">Unknown. Turn on Heroku dyno metadata to show it.</span>
        </dd>

        <template v-if="info.deployment.release">
          <dt class="text-muted-foreground">Heroku release</dt>
          <dd class="text-foreground">
            {{ info.deployment.release }}<span v-if="deployedAt" class="text-muted-foreground">, {{ deployedAt }}</span>
          </dd>
        </template>

        <dt class="text-muted-foreground">All changes</dt>
        <dd>
          <a
            v-if="compareUrl"
            :href="compareUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-foreground hover:underline"
          >
            Compare with {{ info.base.name }} {{ info.base.version }} on GitHub <ExternalLink :size="12" aria-hidden="true" />
          </a>
        </dd>
      </dl>

      <h2 class="mb-3 text-base font-semibold text-foreground">Fork changelog</h2>
      <ol class="space-y-6">
        <li v-for="release in info.releases" :key="release.version" class="rounded-lg border border-border p-4">
          <h3 class="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-foreground">
            <span>{{ release.version }}</span>
            <span class="font-normal text-muted-foreground">{{ release.date }}</span>
            <span>{{ release.title }}</span>
          </h3>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-foreground">
            <li v-for="change in release.changes" :key="change">{{ change }}</li>
          </ul>
          <p class="mt-2 text-xs text-muted-foreground">
            Pull requests:
            <template v-for="(n, i) in release.pulls" :key="n">
              <a :href="pullUrl(n)" target="_blank" rel="noopener noreferrer" class="hover:underline">#{{ n }}</a
              ><span v-if="i < release.pulls.length - 1">, </span>
            </template>
          </p>
        </li>
      </ol>
    </template>
  </div>
</template>
