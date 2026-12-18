<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { CircleAlert, CircleCheck } from '@lucide/vue'
import AuthAlert from '@/features/auth/components/AuthAlert.vue'
import AuthField from '@/features/auth/components/AuthField.vue'
import AuthShell from '@/features/auth/components/AuthShell.vue'
import AuthSubmit from '@/features/auth/components/AuthSubmit.vue'
import { checkIdentityText } from '@/features/auth/lib/identity-text'
import { SignupInviteError, signupInvitesApi } from '../api/signup-invites.api'

type Stage = 'checking' | 'invalid' | 'form' | 'sent'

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
  if (stage.value === 'sent') return 'Request sent'
  if (stage.value === 'invalid') return 'Invite link not valid'
  return 'Request an account'
})

onMounted(async () => {
  try {
    const { valid } = await signupInvitesApi.check(token.value)
    stage.value = valid ? 'form' : 'invalid'
  } catch {
    stage.value = 'invalid'
  }
})

function describeError(err: unknown): string {
  if (err instanceof SignupInviteError) {
    if (err.status === 403) return 'This invite link is no longer valid. Ask for a new one.'
    if (err.status === 409) return 'That username or email is already taken.'
    if (err.status === 429) return 'Too many attempts. Wait a minute and try again.'
    if (err.status === 400) return err.message
  }
  return 'The request could not be sent. Try again.'
}

function validate(): string | null {
  if (checkIdentityText(username.value)) return 'Choose a username without leading or trailing spaces or special characters.'
  if (checkIdentityText(name.value)) return 'Enter your name without leading or trailing spaces or special characters.'
  if (password.value !== confirmPassword.value) return 'The passwords do not match.'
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
  <AuthShell :heading="heading" :description="stage === 'form' ? 'An admin reviews every request before you can sign in.' : undefined" wide>
    <p v-if="stage === 'checking'" role="status" class="text-sm text-muted-foreground">Checking your invite link…</p>

    <AuthAlert v-else-if="stage === 'invalid'" :icon="CircleAlert">
      This invite link has expired or was turned off. Ask the person who invited you for a new link.
    </AuthAlert>

    <AuthAlert v-else-if="stage === 'sent'" tone="notice" :icon="CircleCheck">
      Thanks. Your request is waiting for approval. You can sign in with your username and password once an admin approves it.
    </AuthAlert>

    <form v-else class="flex flex-col gap-4" @submit.prevent="handleSubmit">
      <AuthAlert v-if="error" :icon="CircleAlert">{{ error }}</AuthAlert>
      <div class="grid gap-4 sm:grid-cols-2">
        <AuthField
          id="join-username"
          v-model="username"
          label="Username"
          autocomplete="username"
          required
          :minlength="3"
          :maxlength="100"
          :disabled="loading"
        />
        <AuthField id="join-name" v-model="name" label="Full name" autocomplete="name" required :maxlength="255" :disabled="loading" />
      </div>
      <AuthField id="join-email" v-model="email" label="Email" type="email" autocomplete="email" required :disabled="loading" />
      <AuthField
        id="join-password"
        v-model="password"
        label="Password"
        type="password"
        autocomplete="new-password"
        required
        :minlength="8"
        hint="At least 8 characters, with an uppercase letter, a lowercase letter and a digit."
        :disabled="loading"
      />
      <AuthField
        id="join-confirm-password"
        v-model="confirmPassword"
        label="Confirm password"
        type="password"
        autocomplete="new-password"
        required
        :disabled="loading"
      />
      <AuthSubmit label="Send request" loading-label="Sending…" :loading="loading" />
    </form>

    <p class="mt-6 text-sm text-muted-foreground">
      Already approved?
      <RouterLink
        to="/login"
        class="font-medium text-primary hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >Sign in</RouterLink
      >
    </p>
  </AuthShell>
</template>
