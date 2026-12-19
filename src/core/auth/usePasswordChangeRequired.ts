import { useEffect, useState } from 'react'
import { PASSWORD_CHANGE_STATUS_EVENT, securityService } from './securityService'
import { useOnboardingPending } from '../../platform/Onboarding/onboardingState'

export function usePasswordChangeRequired(userId?: string): boolean {
  const [required, setRequired] = useState(false)
  const onboardingPending = useOnboardingPending(userId)

  useEffect(() => {
    let cancelled = false
    let eventReceived = false
    if (!userId) return

    securityService.getPasswordChangeRequired().then((value) => {
      if (!cancelled && !eventReceived) setRequired(value)
    }).catch(() => {
      if (!cancelled && !eventReceived) setRequired(false)
    })
    const handleStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ required: boolean }>).detail
      if (typeof detail?.required === 'boolean') {
        eventReceived = true
        setRequired(detail.required)
      }
    }
    window.addEventListener(PASSWORD_CHANGE_STATUS_EVENT, handleStatus)
    return () => {
      cancelled = true
      window.removeEventListener(PASSWORD_CHANGE_STATUS_EVENT, handleStatus)
    }
  }, [userId])

  return !!userId && required && !onboardingPending
}
