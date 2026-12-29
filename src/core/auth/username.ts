/**
 * Regra canônica de login do LabHub: o "username" digitado na tela de login é
 * um e-mail determinístico no domínio institucional. Mantido em `core` para que
 * Login e resolução de ator de auditoria usem exatamente a mesma conversão —
 * sem duplicar dado pessoal no log imutável.
 */
export function buildUserEmail(username: string): string {
  return `${username.toLowerCase().replace(/[^a-z0-9.-]/g, '')}@labhub.com`
}
