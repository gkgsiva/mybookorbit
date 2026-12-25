<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { MonitorDown } from '@lucide/vue'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useInstallPrompt } from '../composables/useInstallPrompt'
import { isInstalledApp, isIos } from '../lib/install-platform'

const props = defineProps<{
  /** An icon alone, for the sidebar footer. */
  compact?: boolean
}>()

const { t } = useI18n()
const { isInstallable, installApp } = useInstallPrompt()

const stepsOpen = ref(false)
const needsSteps = !isInstalledApp() && isIos()

const buttonClass = computed(() =>
  props.compact
    ? 'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors duration-150 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring'
    : 'inline-flex h-8 items-center gap-1.5 rounded-md border border-input px-3 text-sm hover:bg-muted',
)

function handleInstall(): void {
  void installApp()
}

function handleStepsOpenChange(open: boolean): void {
  stepsOpen.value = open
}
</script>

<template>
  <button
    v-if="isInstallable"
    type="button"
    :class="buttonClass"
    :title="t('installApp.description')"
    :aria-label="t('installApp.action')"
    data-testid="install-app"
    @click="handleInstall"
  >
    <MonitorDown class="size-3.5" aria-hidden="true" />
    <span v-if="!compact">{{ t('installApp.action') }}</span>
  </button>
  <Popover v-else-if="needsSteps" :open="stepsOpen" @update:open="handleStepsOpenChange">
    <PopoverTrigger as-child>
      <button type="button" :class="buttonClass" :title="t('installApp.description')" :aria-label="t('installApp.action')" data-testid="install-app">
        <MonitorDown class="size-3.5" aria-hidden="true" />
        <span v-if="!compact">{{ t('installApp.action') }}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" class="w-[min(20rem,calc(100vw-2rem))] space-y-2 text-sm" data-testid="install-app-steps">
      <p class="font-semibold text-foreground">{{ t('installApp.iosTitle') }}</p>
      <ol class="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>{{ t('installApp.iosShare') }}</li>
        <li>{{ t('installApp.iosAdd') }}</li>
        <li>{{ t('installApp.iosSignIn') }}</li>
      </ol>
    </PopoverContent>
  </Popover>
</template>
