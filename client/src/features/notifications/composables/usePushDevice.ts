import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { disablePushDevice, enablePushDevice, readPushDevice, sendPushTest, type PushDeviceState } from '../lib/push-device'

export function usePushDevice() {
  const { t } = useI18n()
  /** Null until it is known. */
  const state = ref<PushDeviceState | null>(null)
  const busy = ref(false)

  onMounted(refresh)

  async function refresh(): Promise<void> {
    state.value = await readPushDevice().catch(() => 'unsupported' as const)
  }

  async function run(work: () => Promise<void>, failure: string): Promise<void> {
    if (busy.value) return
    busy.value = true
    try {
      await work()
    } catch {
      toast.error(t(`notifications.device.${failure}`))
      await refresh()
    } finally {
      busy.value = false
    }
  }

  const enable = () =>
    run(async () => {
      state.value = await enablePushDevice()
    }, 'enableFailed')

  const disable = () =>
    run(async () => {
      await disablePushDevice()
      state.value = 'off'
    }, 'disableFailed')

  const test = () =>
    run(async () => {
      await sendPushTest()
      toast.success(t('notifications.device.testSent'))
    }, 'testFailed')

  return { state, busy, enable, disable, test }
}
