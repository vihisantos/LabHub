/**
 * Base URL compartilhada para o contrato legado de exibição de Chamados na TV.
 * No Chamados Dashboard web, o padrão é same-origin (proxy Vite/Vercel).
 * VITE_TV_API_BASE permite apontar para o deploy quando o ambiente exigir.
 */
export const TV_API_BASE: string =
  (import.meta.env.VITE_TV_API_BASE as string | undefined)?.replace(/\/+$/, '') ?? ''

export function tvApi(path: string): string {
  return `${TV_API_BASE}${path}`
}
