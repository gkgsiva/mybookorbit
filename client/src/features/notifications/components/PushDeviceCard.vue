<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { BellRing } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import InstallAppButton from '@/features/pwa/components/InstallAppButton.vue'
import { usePushDevice } from '../composables/usePushDevice'

const { t } = useI18n()
const { state, busy, enable, disable, test } = usePushDevice()

const isOn = computed(() => state.value === 'on')
const canSwitch = computed(() => state.value === 'on' || state.value === 'off')
const hint = computed(() => {
  if (state.value === 'needsInstall' || state.value === 'unsupported' || state.value === 'blocked') return t(`notifications.device.${state.value}`)
  return t('notifications.device.hint')
})

function handleToggle() {
  void (isOn.value ? disable() : enable())
}

function handleTest() {
  void test()
}
</script>

<template>
  <section class="rounded-lg border border-border bg-card px-4 py-4 shadow-xs md:px-5 md:py-5" data-testid="push-device">
    <div class="flex items-center justify-between gap-4">
      <div class="flex min-w-0 max-w-2xl items-start gap-2.5">
        <BellRing :size="16" class="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div class="min-w-0">
          <p class="settings-label">{{ t('notifications.device.label') }}</p>
          <p class="settings-hint">{{ hint }}</p>
        </div>
      </div>
      <InstallAppButton v-if="state === 'needsInstall'" class="shrink-0" />
      <ToggleSwitch
        v-else-if="canSwitch"
        :model-value="isOn"
        :disabled="busy"
        :aria-label="t('notifications.device.label')"
        class="shrink-0"
        @update:model-value="handleToggle"
      />
    </div>
    <Button v-if="isOn" variant="outline" size="sm" type="button" class="mt-3 ms-6.5" :disabled="busy" @click="handleTest">
      {{ t('notifications.device.test') }}
    </Button>
  </section>
</template>
