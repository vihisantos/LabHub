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
  it('pergunta antes de abrir o formulário de alteração de senha', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('Nenhuma Passkey cadastrada nesta conta.')).toBeInTheDocument())
    expect(screen.getByText('Deseja alterar sua senha?')).toBeInTheDocument()
    expect(screen.queryByLabelText('Senha atual')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }))
    expect(screen.getByLabelText('Senha atual')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mostrar senha atual' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mostrar nova senha' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mostrar confirmar nova senha' })).toBeInTheDocument()
    expect(screen.queryByText('Biometria para login')).not.toBeInTheDocument()
  })

  it('fecha o formulário ao cancelar sem alterar a senha', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }))
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByLabelText('Senha atual')).not.toBeInTheDocument()
    expect(mockSecurity.changePassword).not.toHaveBeenCalled()
  })

  it('aceita senha forte com exatamente 8 caracteres', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }))
    expect(screen.queryByText('Biometria para login')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'Abc123!x' } })
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: 'Abc123!x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar nova senha' }))
    await waitFor(() => expect(mockSecurity.changePassword).toHaveBeenCalledWith('SenhaAtual123!', 'Abc123!x'))
    expect(await screen.findByRole('heading', { name: 'Senha alterada com sucesso!' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Concluir' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Senha atual')).not.toBeInTheDocument()
  })

  it('rejeita senha com menos de 8 caracteres', async () => {
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }))
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'Abc12!x' } })
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: 'Abc12!x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar nova senha' }))
    expect(mockSecurity.changePassword).not.toHaveBeenCalled()
    expect(screen.getByText(/Use ao menos 8 caracteres/)).toBeInTheDocument()
  })

  it('mantém as Passkeys visíveis após a troca de senha', async () => {
    mockSecurity.listPasskeys.mockResolvedValue([
      { id: 'pk-1', friendlyName: 'iPhone', createdAt: '2026-01-01T00:00:00Z' },
    ])
    renderWithProviders(<SecuritySheet open onClose={() => {}} />)

    expect(await screen.findByText('iPhone')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Alterar senha' }))
    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'SenhaAtual123!' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'Abc123!x' } })
    fireEvent.change(screen.getByLabelText('Confirmar nova senha'), { target: { value: 'Abc123!x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar nova senha' }))

    expect(await screen.findByRole('heading', { name: 'Senha alterada com sucesso!' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Concluir' }))

    expect(await screen.findByText('iPhone')).toBeInTheDocument()
    expect(screen.getByText('Biometria para login')).toBeInTheDocument()
    expect(mockSecurity.deletePasskey).not.toHaveBeenCalled()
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
