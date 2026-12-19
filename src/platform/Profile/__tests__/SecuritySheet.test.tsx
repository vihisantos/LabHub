import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/helpers'

const mockSecurity = vi.hoisted(() => ({
  listPasskeys: vi.fn(),
  changePassword: vi.fn(),
  registerPasskey: vi.fn(),
  renamePasskey: vi.fn(),
  deletePasskey: vi.fn(),
  browserSupportsPasskey: vi.fn(),
}))

vi.mock('../../../core/auth/securityService', () => ({
  securityService: {
    listPasskeys: mockSecurity.listPasskeys,
    changePassword: mockSecurity.changePassword,
    registerPasskey: mockSecurity.registerPasskey,
    renamePasskey: mockSecurity.renamePasskey,
    deletePasskey: mockSecurity.deletePasskey,
  },
  browserSupportsPasskey: mockSecurity.browserSupportsPasskey,
}))

import { SecuritySheet } from '../SecuritySheet'

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  mockSecurity.browserSupportsPasskey.mockReturnValue(true)
  mockSecurity.listPasskeys.mockResolvedValue([])
  mockSecurity.changePassword.mockResolvedValue(undefined)
})

describe('SecuritySheet', () => {
  it('exibe a área de alteração de senha', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Nenhuma Passkey cadastrada nesta conta.')).toBeInTheDocument())
    expect(screen.getByText('Alterar senha')).toBeInTheDocument()
    expect(screen.getByLabelText('Senha atual')).toBeInTheDocument()
  })

  it('lista as passkeys cadastradas', async () => {
    mockSecurity.listPasskeys.mockResolvedValue([
      { id: 'pk-1', friendlyName: 'iPhone', createdAt: '2026-01-01T00:00:00Z' },
    ])
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    await waitFor(() => {
      expect(screen.getByText('iPhone')).toBeInTheDocument()
    })
  })

  it('cadastra uma nova passkey', async () => {
    mockSecurity.registerPasskey.mockResolvedValue({ ok: true })
    mockSecurity.listPasskeys.mockResolvedValue([
      { id: 'pk-1', friendlyName: 'iPhone', createdAt: '2026-01-01T00:00:00Z' },
    ])
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.click(screen.getByText('Cadastrar'))

    await waitFor(() => {
      expect(mockSecurity.registerPasskey).toHaveBeenCalled()
      expect(screen.getByText('iPhone')).toBeInTheDocument()
    })
  })

  it('remove uma passkey', async () => {
    mockSecurity.listPasskeys.mockResolvedValue([
      { id: 'pk-1', friendlyName: 'iPhone', createdAt: '2026-01-01T00:00:00Z' },
    ])
    mockSecurity.deletePasskey.mockResolvedValue({ ok: true })
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText('iPhone')).toBeInTheDocument()
    })

    fireEvent.click(screen.getAllByTitle('Remover')[0])

    await waitFor(() => {
      expect(mockSecurity.deletePasskey).toHaveBeenCalledWith('pk-1')
      expect(screen.queryByText('iPhone')).not.toBeInTheDocument()
    })
  })

})
