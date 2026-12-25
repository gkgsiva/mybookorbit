<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Copy, Link2, RefreshCw, UserCheck, UserX } from '@lucide/vue'
import type { SignupRequest } from '@bookorbit/types'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import { formatDateTime } from '@/i18n/formatters'
import { copyToClipboard } from '@/lib/clipboard'
import { useSignupInvites } from '../composables/useSignupInvites'

const { t } = useI18n()
const emit = defineEmits<{ changed: [] }>()

const { url, requests, total, busy, busyUserId, error, load, resetLink, disableLink, decide } = useSignupInvites()
onMounted(load)

const copied = ref(false)
const confirmReset = ref(false)
const confirmDisable = ref(false)
const rejecting = ref<SignupRequest | null>(null)

const hiddenCount = computed(() => total.value - requests.value.length)
const rejectDescription = computed(() =>
  rejecting.value ? t('adminFeature.signupInvites.rejectDialog.description', { name: rejecting.value.name, username: rejecting.value.username }) : '',
)

async function handleCopy() {
  if (!url.value) return
  copied.value = await copyToClipboard(url.value)
  if (copied.value) setTimeout(() => (copied.value = false), 2000)
}

function handleCreate() {
  void resetLink()
}

function askReset() {
  confirmReset.value = true
}

function cancelReset() {
  confirmReset.value = false
}

async function handleReset() {
  await resetLink()
  confirmReset.value = false
}

function askDisable() {
  confirmDisable.value = true
}

function cancelDisable() {
  confirmDisable.value = false
}

async function handleDisable() {
  await disableLink()
  confirmDisable.value = false
}

async function handleApprove(request: SignupRequest) {
  if (await decide(request.userId, true)) emit('changed')
}

function askReject(request: SignupRequest) {
  rejecting.value = request
}

function cancelReject() {
  rejecting.value = null
}

async function handleReject() {
  if (!rejecting.value) return
  const done = await decide(rejecting.value.userId, false)
  rejecting.value = null
  if (done) emit('changed')
}
</script>

<template>
  <section class="space-y-4 rounded-lg border border-border bg-card p-4 shadow-xs" aria-labelledby="signup-invites-heading">
    <div>
      <h3 id="signup-invites-heading" class="settings-label">{{ t('adminFeature.signupInvites.title') }}</h3>
      <p class="settings-hint">
        {{ t('adminFeature.signupInvites.hint') }}
      </p>
    </div>

    <div v-if="url" class="space-y-2">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
        <code class="min-w-0 flex-1 truncate rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground" :title="url">{{ url }}</code>
        <div class="flex flex-wrap gap-2">
          <Button type="button" size="sm" :disabled="busy" @click="handleCopy">
            <Check v-if="copied" :size="14" aria-hidden="true" />
            <Copy v-else :size="14" aria-hidden="true" />
            {{ copied ? t('adminFeature.signupInvites.copied') : t('adminFeature.signupInvites.copyLink') }}
          </Button>
          <Button type="button" size="sm" variant="outline" :disabled="busy" @click="askReset">
            <RefreshCw :size="14" aria-hidden="true" />
            {{ t('adminFeature.signupInvites.newLink') }}
          </Button>
          <Button type="button" size="sm" variant="outline" :disabled="busy" @click="askDisable">{{
            t('adminFeature.signupInvites.turnOff')
          }}</Button>
        </div>
      </div>
    </div>
    <Button v-else type="button" size="sm" :disabled="busy" @click="handleCreate">
      <Link2 :size="14" aria-hidden="true" />
      {{ t('adminFeature.signupInvites.createLink') }}
    </Button>

    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>

    <div class="space-y-2">
      <h4 class="text-sm font-medium text-foreground">
        {{ t('adminFeature.signupInvites.pendingRequests') }}
        <span v-if="total > 0" class="ml-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">{{ total }}</span>
      </h4>
      <p v-if="requests.length === 0" class="text-sm text-muted-foreground">{{ t('adminFeature.signupInvites.noRequests') }}</p>
      <ul v-else class="divide-y divide-border rounded-md border border-border">
        <li v-for="request in requests" :key="request.userId" class="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-foreground">
              {{ request.name }} <span class="font-normal text-muted-foreground">@{{ request.username }}</span>
            </p>
            <p class="truncate text-xs text-muted-foreground">
              {{ request.email ?? t('adminFeature.signupInvites.noEmail') }} ·
              {{ t('adminFeature.signupInvites.requestedAt', { date: formatDateTime(new Date(request.requestedAt)) }) }}
            </p>
          </div>
          <div class="flex shrink-0 gap-2">
            <Button
              type="button"
              size="sm"
              :aria-label="t('adminFeature.signupInvites.approveUser', { name: request.name })"
              :disabled="busyUserId !== null"
              @click="handleApprove(request)"
            >
              <UserCheck :size="14" aria-hidden="true" />
              {{ t('adminFeature.signupInvites.approve') }}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              :aria-label="t('adminFeature.signupInvites.rejectUser', { name: request.name })"
              :disabled="busyUserId !== null"
              @click="askReject(request)"
            >
              <UserX :size="14" aria-hidden="true" />
              {{ t('adminFeature.signupInvites.reject') }}
            </Button>
          </div>
        </li>
      </ul>
      <p v-if="hiddenCount > 0" class="text-xs text-muted-foreground">
        {{ t('adminFeature.signupInvites.showingNewest', { shown: requests.length, total }) }}
      </p>
      <p class="text-xs text-muted-foreground">
        {{ t('adminFeature.signupInvites.approvedHint') }}
      </p>
    </div>

    <ConfirmDialog
      :open="confirmReset"
      :title="t('adminFeature.signupInvites.resetDialog.title')"
      :description="t('adminFeature.signupInvites.resetDialog.description')"
      :confirm-label="t('adminFeature.signupInvites.resetDialog.confirm')"
      :busy="busy"
      @confirm="handleReset"
      @cancel="cancelReset"
    />
    <ConfirmDialog
      :open="confirmDisable"
      :title="t('adminFeature.signupInvites.disableDialog.title')"
      :description="t('adminFeature.signupInvites.disableDialog.description')"
      :confirm-label="t('adminFeature.signupInvites.turnOff')"
      :busy="busy"
      @confirm="handleDisable"
      @cancel="cancelDisable"
    />
    <ConfirmDialog
      :open="rejecting !== null"
      :title="t('adminFeature.signupInvites.rejectDialog.title')"
      :description="rejectDescription"
      :confirm-label="t('adminFeature.signupInvites.rejectDialog.confirm')"
      :busy="busyUserId !== null"
      @confirm="handleReject"
      @cancel="cancelReject"
    />
  </section>
</template>
