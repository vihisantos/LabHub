import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/helpers'

const mockSecurity = vi.hoisted(() => ({
  listPasskeys: vi.fn(),
  registerPasskey: vi.fn(),
  renamePasskey: vi.fn(),
  deletePasskey: vi.fn(),
  browserSupportsPasskey: vi.fn(),
  changePassword: vi.fn(),
}))

vi.mock('../../../core/auth/securityService', () => ({
  securityService: {
    listPasskeys: mockSecurity.listPasskeys,
    registerPasskey: mockSecurity.registerPasskey,
    renamePasskey: mockSecurity.renamePasskey,
    deletePasskey: mockSecurity.deletePasskey,
    changePassword: mockSecurity.changePassword,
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
  it('valida e altera a senha com confirmação', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'NovaSenhaForte123!' } })
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: 'NovaSenhaForte123!' } })
    fireEvent.click(screen.getByText('Salvar nova senha'))
    await waitFor(() => expect(mockSecurity.changePassword).toHaveBeenCalledWith('SenhaAtual123!', 'NovaSenhaForte123!'))
    expect(await screen.findByText('Senha alterada com sucesso!')).toBeInTheDocument()
  })

  it('rejeita senha fraca antes de chamar o serviço', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'fraca' } })
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: 'fraca' } })
    fireEvent.click(screen.getByText('Salvar nova senha'))
    expect(await screen.findByText(/Use ao menos 12 caracteres/)).toBeInTheDocument()
    expect(mockSecurity.changePassword).not.toHaveBeenCalled()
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
