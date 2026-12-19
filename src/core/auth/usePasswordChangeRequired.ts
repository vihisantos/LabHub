import { useEffect, useState } from 'react'
import { PASSWORD_CHANGE_STATUS_EVENT, securityService } from './securityService'
import { useOnboardingPending } from '../../platform/Onboarding/onboardingState'

interface PasswordChangeStatus {
  userId: string
  required: boolean
}

export function usePasswordChangeRequired(userId?: string): boolean {
  const [status, setStatus] = useState<PasswordChangeStatus | null>(null)
  const onboardingPending = useOnboardingPending(userId)

  useEffect(() => {
    let cancelled = false
    if (!userId) return
    let eventReceived = false
    const handleStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ required: boolean }>).detail
      if (typeof detail?.required === 'boolean') {
        eventReceived = true
        setStatus({ userId, required: detail.required })
      }
    }
    window.addEventListener(PASSWORD_CHANGE_STATUS_EVENT, handleStatus)
    securityService.getPasswordChangeRequired().then((required) => {
      if (!cancelled && !eventReceived) setStatus({ userId, required })
    }).catch(() => {
      if (!cancelled && !eventReceived) setStatus({ userId, required: false })
    })
    return () => {
      cancelled = true
      window.removeEventListener(PASSWORD_CHANGE_STATUS_EVENT, handleStatus)
    }
  }, [userId])

  return !!userId && status?.userId === userId && status.required && !onboardingPending
}
