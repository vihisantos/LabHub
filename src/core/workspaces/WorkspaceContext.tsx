import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import type { Workspace } from './types'
import { workspaceService } from './service'
import { workspaceStore } from './store'
import { WorkspaceGate } from '../../platform/WorkspaceGate/WorkspaceGate'
import { assignedWorkspaceIds, selectAssignedWorkspaces } from '../memberships/service'

interface WorkspaceContextValue {
  workspace: Workspace | null
  workspaces: Workspace[]
  assignedWorkspaces: Workspace[]
  loading: boolean
  pendingSelection: boolean
  setWorkspace: (workspace: Workspace, opts?: { persist?: boolean }) => void
  clearPreference: () => void
  reload: () => void
  loadError?: boolean
}

const STORAGE_KEY = 'labhub_active_workspace'

function getPreferenceKey(userId: string) {
  return `labhub_workspace_preference_${userId}`
}

const WorkspaceContext = createContext<WorkspaceContextValue>({
  workspace: null,
  workspaces: [],
  assignedWorkspaces: [],
  loading: true,
  pendingSelection: false,
  setWorkspace: () => {},
  clearPreference: () => {},
  reload: () => {},
  loadError: false,
})

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const location = useLocation()
  const [workspace, setWorkspaceState] = useState<Workspace | null>(null)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [pendingSelection, setPendingSelection] = useState(false)

  // Controla se o usuário já escolheu um workspace nesta sessão. Impede que o
  // gate reapareça quando o `load` roda de novo por mudança de identidade do
  // auth (ex.: refresh de token, USER_UPDATED) depois da escolha inicial.
  const selectionRef = useRef<{ userId: string | null; done: boolean }>({
    userId: null,
    done: false,
  })

  const assignedWorkspaces = useMemo(
    () => selectAssignedWorkspaces(workspaces, user),
    [workspaces, user],
  )

  const applySelection = useCallback((ws: Workspace, persist: boolean) => {
    setWorkspaceState(ws)
    try {
      localStorage.setItem(STORAGE_KEY, ws.slug)
      if (persist && user?.id) {
        localStorage.setItem(getPreferenceKey(user.id), ws.id)
      }
    } catch {
      /* localStorage unavailable — selection works in memory, won't persist across refreshes */
    }
    selectionRef.current.done = true
    setPendingSelection(false)
  }, [user])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      await workspaceService.syncFromSupabase()
      const all = workspaceService.getAll()
      setWorkspaces(all)

      const assigned = selectAssignedWorkspaces(all, user)

      if (user && user.status !== 'active') {
        // Usuário aguardando aprovação nunca chega ao gate de workspace.
        setWorkspaceState(null)
        setPendingSelection(false)
        return
      }

      if (user && user.membershipsLoaded !== true) {
        // Não decide acesso com memberships pendentes. O provider encerra o
        // próprio loading; AppGuard mantém o gate fechado e oferece retry após
        // o timeout de verificação do Auth.
        setWorkspaceState(null)
        setPendingSelection(false)
        return
      }

      if (user) {
        if (selectionRef.current.userId !== user.id) {
          selectionRef.current = { userId: user.id, done: false }
        }

        let prefId: string | null = null
        try {
          prefId = localStorage.getItem(getPreferenceKey(user.id))
        } catch {
          /* localStorage unavailable — no persisted preference */
        }
        const pref = prefId ? assigned.find((w) => w.id === prefId) : undefined
        if (pref) {
          selectionRef.current.done = true
          setWorkspaceState(pref)
          setPendingSelection(false)
        } else if (user.is_super_admin) {
          if (!selectionRef.current.done) {
            setWorkspaceState(null)
            setPendingSelection(true)
          }
        } else if (assigned.length === 1) {
          selectionRef.current.done = true
          setWorkspaceState(assigned[0])
          try {
            localStorage.setItem(STORAGE_KEY, assigned[0].slug)
          } catch {
            /* localStorage unavailable — auto-select works in memory */
          }
          setPendingSelection(false)
        } else if (assigned.length > 1) {
          setWorkspaceState(null)
          setPendingSelection(true)
        } else {
          setWorkspaceState(null)
          setPendingSelection(false)
        }
      } else {
        setWorkspaceState(null)
        setPendingSelection(false)
      }
    } catch {
      // Falha de rede/sincronização não pode deixar o provider em loading nem
      // reutilizar uma unidade possivelmente obsoleta. O acesso fica fechado.
      setWorkspaceState(null)
      setWorkspaces([])
      setPendingSelection(false)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    load()
  }, [load])

  // Sync workspace store (used by storage layer for filtering) — mesma fonte (§3.2)
  useEffect(() => {
    workspaceStore.set(
      workspace,
      user?.is_super_admin || false,
      assignedWorkspaceIds(user),
    )
  }, [workspace, user])

  const setWorkspace = useCallback((ws: Workspace, opts?: { persist?: boolean }) => {
    applySelection(ws, opts?.persist ?? false)
  }, [applySelection])

  const clearPreference = useCallback(() => {
    if (!user?.id) return
    try {
      localStorage.removeItem(getPreferenceKey(user.id))
    } catch {
      /* localStorage unavailable — preference remains in storage but is ignored */
    }
  }, [user])

  const refreshWorkspaces = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      await workspaceService.syncFromSupabase()
      const all = workspaceService.getAll()
      setWorkspaces(all)
      setWorkspaceState((prev) => (prev ? all.find((w) => w.id === prev.id) ?? prev : prev))
    } catch {
      setWorkspaceState(null)
      setWorkspaces([])
      setPendingSelection(false)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  const value: WorkspaceContextValue = {
    workspace,
    workspaces,
    assignedWorkspaces,
    loading,
    pendingSelection,
    setWorkspace,
    clearPreference,
    reload: load,
    loadError,
  }

  const isPublicChamados = location.pathname.startsWith('/chamados-publico')
  // A área administrativa é GLOBAL (AdminGuard = is_super_admin): a fila de
  // aprovação (/admin/requests) não pode exigir a escolha prévia de uma
  // unidade — o workspace segue como contexto opcional dentro do /admin.
  const isAdminArea = location.pathname.startsWith('/admin')

  const isAuthArea = /^\/(login|approval-pending)\/?$/i.test(location.pathname)

  if (loadError) {
    return (
      <WorkspaceContext.Provider value={value}>
        <div role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-surface px-6 text-center">
          <div>
            <p className="text-sm font-semibold text-fg">Não foi possível carregar as unidades</p>
            <p className="mt-1 max-w-md text-xs text-fg-muted">A sincronização com o Supabase falhou. Nenhum workspace será liberado até a validação ser concluída.</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="rounded-xl bg-blue-500 px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-60"
          >
            {loading ? 'Verificando...' : 'Tentar novamente'}
          </button>
        </div>
      </WorkspaceContext.Provider>
    )
  }

  if (user?.status === 'active' && pendingSelection && !loading && !isPublicChamados && !isAdminArea && !isAuthArea) {
    return (
      <WorkspaceContext.Provider value={value}>
        <WorkspaceGate
          workspaces={assignedWorkspaces}
          onSelect={(ws, persist) => applySelection(ws, persist)}
          canCreate={user?.is_super_admin ?? false}
          user={user}
          onCreated={refreshWorkspaces}
          onDeleted={refreshWorkspaces}
        />
      </WorkspaceContext.Provider>
    )
  }

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  )
}

// eslint-disable-next-line react/only-export-components
export function useWorkspace() {
  return useContext(WorkspaceContext)
}
