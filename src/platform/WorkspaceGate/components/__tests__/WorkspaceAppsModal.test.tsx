import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'
import type { Workspace } from '../../../../core/workspaces/types'

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
  useDragControls: () => ({ start: () => {} }),
}))

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }))

vi.mock('../../../../core/workspaces/useWorkspaces', () => ({
  useWorkspaces: () => ({ update: mockUpdate }),
}))

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-1',
    name: 'Campus A',
    slug: 'campus-a',
    location: 'São Paulo',
    color: '',
    disabled_apps: [],
    created_at: '',
    updated_at: '',
    ...overrides,
  }
}

let WorkspaceAppsModal: ComponentType<any>

beforeAll(async () => {
  ;({ WorkspaceAppsModal } = await import('../WorkspaceAppsModal'))
})

describe('WorkspaceAppsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUpdate.mockResolvedValue(undefined)
  })

  it('mostra a configuração de apps sem campos legados de planilha', () => {
    render(
      <WorkspaceAppsModal
        workspace={makeWorkspace({ disabled_apps: ['stock'] })}
        open
        onClose={() => {}}
      />,
    )

    expect(screen.getByText('Apps do workspace')).toBeInTheDocument()
    expect(screen.queryByText(/planilha|sharepoint|quantidade de labs/i)).toBeNull()
    expect(screen.getByRole('button', { name: /Salvar/ })).toBeInTheDocument()
  })

  it('preserva os apps já desativados ao salvar', async () => {
    render(
      <WorkspaceAppsModal
        workspace={makeWorkspace({ disabled_apps: ['stock'] })}
        open
        onClose={() => {}}
      />,
    )

    fireEvent.click(screen.getByText('Salvar'))

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith('ws-1', {
        disabled_apps: ['stock'],
      })
    })
  })

  it('reflete os apps desativados do workspace selecionado', async () => {
    const { rerender } = render(
      <WorkspaceAppsModal
        workspace={makeWorkspace({ id: 'ws-1' })}
        open
        onClose={() => {}}
      />,
    )

    rerender(
      <WorkspaceAppsModal
        workspace={makeWorkspace({ id: 'ws-2', disabled_apps: ['stock'] })}
        open
        onClose={() => {}}
      />,
    )

    fireEvent.click(screen.getByText('Salvar'))

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith('ws-2', {
        disabled_apps: ['stock'],
      })
    })
  })
})
