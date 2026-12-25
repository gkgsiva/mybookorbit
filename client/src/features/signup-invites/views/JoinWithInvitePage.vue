<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { CircleAlert, CircleCheck } from '@lucide/vue'
import AuthAlert from '@/features/auth/components/AuthAlert.vue'
import AuthField from '@/features/auth/components/AuthField.vue'
import AuthShell from '@/features/auth/components/AuthShell.vue'
import AuthSubmit from '@/features/auth/components/AuthSubmit.vue'
import { checkIdentityText } from '@/features/auth/lib/identity-text'
import { SignupInviteError, signupInvitesApi } from '../api/signup-invites.api'

type Stage = 'checking' | 'unavailable' | 'invalid' | 'form' | 'sent'

const { t } = useI18n()
const route = useRoute()
const token = computed(() => String(route.params.token ?? ''))

const stage = ref<Stage>('checking')
const username = ref('')
const name = ref('')
const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const loading = ref(false)
const error = ref<string | null>(null)

const heading = computed(() => {
  if (stage.value === 'sent') return t('auth.join.sentTitle')
  if (stage.value === 'invalid') return t('auth.join.invalidTitle')
  if (stage.value === 'unavailable') return t('auth.join.checkFailedTitle')
  return t('auth.join.title')
})

onMounted(async () => {
  try {
    const { valid } = await signupInvitesApi.check(token.value)
    stage.value = valid ? 'form' : 'invalid'
  } catch {
    stage.value = 'unavailable'
  }
})

function describeError(err: unknown): string {
  if (err instanceof SignupInviteError) {
    if (err.status === 403) return t('auth.join.errors.linkInvalid')
    if (err.status === 409) return t('auth.register.errors.taken')
    if (err.status === 429) return t('auth.register.errors.tooManyAttempts')
    if (err.status === 400) return t('auth.register.errors.invalid')
  }
  return t('auth.join.errors.failed')
}

function validate(): string | null {
  const usernameProblem = checkIdentityText(username.value)
  if (usernameProblem) return t(`auth.register.errors.username.${usernameProblem}`)
  const nameProblem = checkIdentityText(name.value)
  if (nameProblem) return t(`auth.register.errors.name.${nameProblem}`)
  if (password.value !== confirmPassword.value) return t('auth.errors.passwordsDoNotMatch')
  return null
}

async function handleSubmit() {
  error.value = validate()
  if (error.value) return
  loading.value = true
  try {
    await signupInvitesApi.join({ token: token.value, username: username.value, name: name.value, email: email.value, password: password.value })
    stage.value = 'sent'
  } catch (err) {
    error.value = describeError(err)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <AuthShell :heading="heading" :description="stage === 'form' ? t('auth.join.subtitle') : undefined" wide>
    <p v-if="stage === 'checking'" role="status" class="text-sm text-muted-foreground">{{ t('auth.join.checking') }}</p>

    <AuthAlert v-else-if="stage === 'invalid'" :icon="CircleAlert">
      {{ t('auth.join.invalid') }}
    </AuthAlert>

    <AuthAlert v-else-if="stage === 'unavailable'" :icon="CircleAlert">{{ t('auth.join.checkFailed') }}</AuthAlert>

    <AuthAlert v-else-if="stage === 'sent'" tone="notice" :icon="CircleCheck">
      {{ t('auth.join.sent') }}
    </AuthAlert>

    <form v-else class="flex flex-col gap-4" @submit.prevent="handleSubmit">
      <AuthAlert v-if="error" :icon="CircleAlert">{{ error }}</AuthAlert>
      <div class="grid gap-4 sm:grid-cols-2">
        <AuthField
          id="join-username"
          v-model="username"
          :label="t('auth.fields.username')"
          autocomplete="username"
          required
          :minlength="3"
          :maxlength="100"
          :disabled="loading"
        />
        <AuthField
          id="join-name"
          v-model="name"
          :label="t('auth.fields.fullName')"
          autocomplete="name"
          required
          :maxlength="255"
          :disabled="loading"
        />
      </div>
      <AuthField id="join-email" v-model="email" :label="t('auth.fields.email')" type="email" autocomplete="email" required :disabled="loading" />
      <AuthField
        id="join-password"
        v-model="password"
        :label="t('auth.fields.password')"
        type="password"
        autocomplete="new-password"
        required
        :minlength="8"
        :hint="t('auth.fields.passwordHint')"
        :disabled="loading"
      />
      <AuthField
        id="join-confirm-password"
        v-model="confirmPassword"
        :label="t('auth.fields.confirmPassword')"
        type="password"
        autocomplete="new-password"
        required
        :disabled="loading"
      />
      <AuthSubmit :label="t('auth.join.submit')" :loading-label="t('auth.join.submitting')" :loading="loading" />
    </form>

    <p class="mt-6 text-sm text-muted-foreground">
      {{ t('auth.join.alreadyApproved') }}
      <RouterLink
        to="/login"
        class="font-medium text-primary hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >{{ t('auth.register.signIn') }}</RouterLink
      >
    </p>
  </AuthShell>
</template>
