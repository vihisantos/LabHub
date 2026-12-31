import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { CalendarDays } from 'lucide-react'
import { useIsMobile } from '../hooks/useIsMobile'
import { useModuleLevel } from '../../../core/permissions/useModuleVisibility'
import { useAuth } from '../../../core/auth/AuthContext'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { membershipService } from '../../../core/memberships/service'
import { resolveActiveSlug } from '../../../core/permissions/moduleVisibility'
import { icons } from '../../../lib/icons'

interface NavbarProps {
  statusAPI?: string
}

const tabs = [
  { id: 'dashboard', label: 'Dashboard', icon: icons.nav.dashboard },
  { id: 'agenda', label: 'Agenda', icon: CalendarDays },
  { id: 'reservas', label: 'Reservas', icon: icons.ui.clock },
  { id: 'tablets', label: 'Tablets', icon: icons.nav.pcs },
]

export function Navbar({ statusAPI = 'online' }: NavbarProps) {
  const isMobile = useIsMobile()
  const location = useLocation()
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const tabPositionsRef = useRef<{ left: number, width: number }[]>([])
  const [hoveredTab, setHoveredTab] = useState<string | null>(null)
  const { level } = useModuleLevel('reservalab', { ignoreDisabledApps: true })
  const { user } = useAuth()
  const { workspace } = useWorkspace()
  const [canManage, setCanManage] = useState(false)
  const [roleSlug, setRoleSlug] = useState<string | null>(null)
  const [roleResolved, setRoleResolved] = useState(false)

  useEffect(() => {
    let active = true
    if (!user || !workspace?.id) {
      setCanManage(false)
      return
    }
    membershipService.can(user, 'reservelab.lab.manage', workspace.id)
      .then((allowed) => { if (active) setCanManage(allowed) })
      .catch(() => { if (active) setCanManage(false) })
    return () => { active = false }
  }, [user, workspace?.id])

  useEffect(() => {
    let active = true
    setRoleSlug(null)
    setRoleResolved(false)
    if (!user || !workspace?.id) { setRoleResolved(true); return }
    resolveActiveSlug(user, workspace.id)
      .then((slug) => { if (active) { setRoleSlug(slug); setRoleResolved(true) } })
      .catch(() => { if (active) { setRoleSlug(null); setRoleResolved(true) } })
    return () => { active = false }
  }, [user, workspace?.id])

  // Cargo com acesso 'dash' vê somente o dashboard
  const hideRestrictedTabs = roleSlug === 'apoio_academico' || (!roleSlug && !user?.is_super_admin)
  const supportTabs = hideRestrictedTabs ? tabs.filter((tab) => tab.id !== 'tablets' && tab.id !== 'reservas') : tabs
  const roleTabs = canManage
    ? [...supportTabs, { id: 'solicitacoes', label: 'Fila de Solicitações', icon: icons.ui.clock }]
    : supportTabs
  const visibleTabs = !roleResolved
    ? []
    : level === 'dash'
      ? roleTabs.filter((t) => t.id === 'dashboard')
      : roleTabs

  const currentPath = location.pathname
  const isRoot = currentPath === '/reservalab' || currentPath === '/reservalab/'
  const activeTab = isRoot ? 'agenda' : (currentPath.split('/').pop() || '')
  const displayTab = hoveredTab ?? activeTab

  const handleNavigate = (tabId: string) => {
    if (tabId === 'solicitacoes') {
      navigate('/reservalab/solicitacoes')
    } else if (tabId === 'agenda') {
      navigate('/reservalab')
    } else {
      navigate(`/reservalab/${tabId}`)
    }
  }

  const measureTabPositions = () => {
    if (!containerRef.current) return
    const children = containerRef.current.children
    const positions: { left: number, width: number }[] = []
    const containerRect = containerRef.current.getBoundingClientRect()
    for (let i = 0; i < visibleTabs.length; i++) {
      const btn = children[i + 1]
      if (!btn) continue
      const rect = btn.getBoundingClientRect()
      positions.push({ left: rect.left - containerRect.left, width: rect.width })
    }
    tabPositionsRef.current = positions
  }

  const handleTouchStart = () => {
    measureTabPositions()
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!containerRef.current) return
    const containerRect = containerRef.current.getBoundingClientRect()
    const relX = e.touches[0].clientX - containerRect.left
    const firstPos = tabPositionsRef.current[0]
    const lastPos = tabPositionsRef.current[visibleTabs.length - 1]
    if (!firstPos || !lastPos) return
    const areaStart = firstPos.left
    const areaWidth = (lastPos.left + lastPos.width) - areaStart
    if (areaWidth <= 0) return
    const proportion = Math.max(0, Math.min(1, (relX - areaStart) / areaWidth))
    const index = Math.min(Math.floor(proportion * visibleTabs.length), visibleTabs.length - 1)
    setHoveredTab(visibleTabs[index].id)
  }

  const handleTouchEnd = () => {
    if (hoveredTab && hoveredTab !== activeTab) {
      handleNavigate(hoveredTab)
    }
    setHoveredTab(null)
  }

  if (isMobile) {
    return (
      <div
        ref={containerRef}
        className="bottom-navbar"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{
          position: 'fixed',
          bottom: 'max(1rem, env(safe-area-inset-bottom))',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 100,
          display: 'flex',
          justifyContent: 'space-around',
          alignItems: 'center',
          padding: '4px 6px',
          maxWidth: '90vw',
          overflow: 'hidden',
          background: 'color-mix(in srgb, var(--bg-card) 78%, transparent)',
          backdropFilter: 'blur(32px) saturate(180%)',
          WebkitBackdropFilter: 'blur(32px) saturate(180%)',
          border: '1px solid var(--border)',
          borderRadius: '9999px',
          boxShadow: 'var(--shadow-elevated)',
          gap: '2px',
        }}
      >
        <button
          onClick={() => navigate('/')}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '2px',
                padding: '8px 8px',
                borderRadius: '9999px',
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                fontSize: '10px',
                fontWeight: 500,
                transition: 'color 0.2s',
                minHeight: '36px',
                flexShrink: 0,
              }}
              title="Início"
            >
              <icons.ui.home size={16} />
          <span>Início</span>
        </button>
        {visibleTabs.map((tab) => {
          const isActive = displayTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => handleNavigate(tab.id)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '1px',
                padding: '6px 10px',
                borderRadius: '9999px',
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
                fontSize: '10px',
                fontWeight: isActive ? 700 : 500,
                position: 'relative',
                transition: 'color 0.2s',
                minHeight: '36px',
                flexShrink: 0,
              }}
            >
              {isActive && (
                <motion.div
                  layoutId="activeTab"
                  transition={{ type: 'spring', stiffness: 800, damping: 50 }}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'var(--accent-soft)',
                    borderRadius: '9999px',
                  }}
                />
              )}
              <span style={{ position: 'relative', zIndex: 1 }}>
                <tab.icon size={16} />
              </span>
              <span style={{ position: 'relative', zIndex: 1 }}>{tab.label}</span>
            </button>
          )
        })}
      </div>
    )
  }

  // Desktop: top navbar
  return (
    <nav
      className="navbar-fixed"
      style={{
        position: 'fixed',
        top: 'max(0.75rem, env(safe-area-inset-top))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        padding: '6px 12px',
        background: 'color-mix(in srgb, var(--bg-card) 78%, transparent)',
        backdropFilter: 'blur(32px) saturate(180%)',
        WebkitBackdropFilter: 'blur(32px) saturate(180%)',
        border: '1px solid var(--border)',
        borderRadius: '9999px',
        boxShadow: 'var(--shadow-elevated)',
      }}
    >
      {/* Home */}
      <button
        onClick={() => navigate('/')}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '8px',
          borderRadius: '9999px',
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          color: 'var(--text-muted)',
          transition: 'color 0.2s',
          marginRight: '4px',
        }}
        title="Início"
      >
        <icons.ui.home size={18} />
      </button>

      {/* Logo */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '4px 12px',
        marginRight: '8px',
      }}>
        <span className="logo-text" style={{
          fontSize: '14px',
          fontWeight: 700,
          color: 'var(--text-primary)',
          letterSpacing: '-0.02em',
        }}>
          ReservasLab
        </span>
      </div>

      <div className="nav-separator" style={{ width: '1px', height: '24px', background: 'var(--border)' }} />

      {visibleTabs.map((tab) => {
        const isActive = activeTab === tab.id
        return (
          <button
            key={tab.id}
            onClick={() => handleNavigate(tab.id)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 16px',
              borderRadius: '9999px',
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: 'var(--text-primary)',
              fontSize: '13px',
              fontWeight: isActive ? 600 : 500,
              whiteSpace: 'nowrap',
              position: 'relative',
            }}
          >
            {isActive && (
              <motion.div
                layoutId="desktopActiveTab"
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'color-mix(in srgb, var(--accent) 25%, transparent)',
                  borderRadius: '9999px',
                }}
              />
            )}
            <span style={{ position: 'relative', zIndex: 1 }}>
              <tab.icon size={16} />
            </span>
            <span style={{ position: 'relative', zIndex: 1 }}>{tab.label}</span>
          </button>
        )
      })}

      {/* Status API indicator */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        marginLeft: '12px',
        padding: '4px 12px',
        borderRadius: '9999px',
        background: 'var(--bg-input)',
      }}>
        <span style={{
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          background: statusAPI === 'online' ? '#22c55e' : '#ef4444',
        }} />
        <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
          {statusAPI === 'online' ? 'Online' : statusAPI === 'offline' ? 'Offline' : '...'}
        </span>
      </div>
    </nav>
  )
}
