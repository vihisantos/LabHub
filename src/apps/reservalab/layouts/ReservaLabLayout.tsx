import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { BackgroundAI } from '../components/BackgroundAI'
import { Navbar } from '../components/Navbar'
import { PushNotificationButton } from '../components/PushNotificationButton'
import { useModuleLevel } from '../../../core/permissions/useModuleVisibility'
import { useAuth } from '../../../core/auth/AuthContext'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { resolveActiveSlug } from '../../../core/permissions/moduleVisibility'
import { useEffect, useState } from 'react'

export function ReservaLabLayout() {
  const location = useLocation()
  // RBAC 2.0 (F2-D-L): nível do módulo pela nova fonte, com `dash` preservado
  // (`ignoreDisabledApps` mantém o `getLevel` puro do legado; dentro do app o
  // `AppGuard` já tratou módulo desabilitado).
  const { level } = useModuleLevel('reservalab', { ignoreDisabledApps: true })
  const { user } = useAuth()
  const { workspace } = useWorkspace()
  const [roleSlug, setRoleSlug] = useState<string | null>(null)
  const [roleResolved, setRoleResolved] = useState(false)

  useEffect(() => {
    let active = true
    setRoleResolved(false)
    if (!user || !workspace?.id) {
      setRoleSlug(null)
      setRoleResolved(true)
      return
    }
    resolveActiveSlug(user, workspace.id).then((slug) => {
      if (!active) return
      setRoleSlug(slug)
      setRoleResolved(true)
    })
    return () => { active = false }
  }, [user, workspace?.id])

  // Tema: o sub app NÃO manipula as classes do <html> — o tema escolhido no
  // perfil (dark/dim/light, gerido pelo themeStore no app principal) manda aqui.

  // Apoio Acadêmico não acessa as páginas de Tablets nem Reservas, mesmo por URL direta.
  const normalizedPath = location.pathname.replace(/\\/+$/, '')
  const restrictedSubPage = normalizedPath === '/reservalab/tablets' || normalizedPath === '/reservalab/reservas'
  if (restrictedSubPage && !roleResolved) {
    return <div style={{ minHeight: '100vh', background: 'var(--bg-primary)' }} />
  }
  if (restrictedSubPage && (roleSlug === 'apoio_academico' || (!roleSlug && !user?.is_super_admin))) return <Navigate to="/reservalab" replace />

  // Cargo com acesso 'dash' vê somente o dashboard (verificação de quantidades)
  if (
    level === 'dash'
    && (location.pathname === '/reservalab' || location.pathname === '/reservalab/')
  ) {
    return <Navigate to="/reservalab/dashboard" replace />
  }

  return (
    <>
      <BackgroundAI />
      <Navbar />
      <main style={{ position: 'relative', zIndex: 1, overflowX: 'hidden' }}>
        <Outlet />
      </main>
      <PushNotificationButton />
    </>
  )
}
