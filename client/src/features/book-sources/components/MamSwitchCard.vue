<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import SettingsRow from '@/features/settings/components/SettingsRow.vue'
import { useMamSwitch } from '../composables/useMamSwitch'

const { t } = useI18n()
const { state, saving, error, load, save } = useMamSwitch()

onMounted(load)
</script>

<template>
  <section v-if="state?.available" class="settings-card" data-test="mam-switch">
    <div class="settings-card-header">
      <span class="settings-card-title">{{ t('bookSources.mam.switch.title') }}</span>
    </div>
    <SettingsRow :label="t('bookSources.mam.switch.label')" :hint="t('bookSources.mam.switch.hint')" control-id="mam-switch">
      <ToggleSwitch id="mam-switch" :model-value="state.enabled" :disabled="saving" @update:model-value="save" />
    </SettingsRow>
    <p v-if="error" class="bg-card px-4 pb-3 text-sm text-destructive md:px-5" role="alert">
      {{ t('bookSources.mam.switch.saveFailed', { reason: error }) }}
    </p>
  </section>
</template>
