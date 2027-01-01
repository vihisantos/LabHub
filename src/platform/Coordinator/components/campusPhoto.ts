import piracicabaUrl from '../../../apps/chamados-publico/assets/campuses/piracicaba.webp?url'
import moocaUrl from '../../../apps/chamados-publico/assets/campuses/mooca.webp?url'
import sjcUrl from '../../../apps/chamados-publico/assets/campuses/sjc.webp?url'
import {
  campusArtworkKey,
  type CampusArtworkKey,
} from '../../../apps/chamados-publico/utils/campusArtwork'

/**
 * Fotos oficiais já usadas no formulário público de chamados.
 * O mapeamento é exclusivamente pelo nome normalizado da unidade, reaproveitando
 * `campusArtworkKey`: Anhembi Mooca -> mooca.webp, Anhembi São José (ou São
 * José dos Campos) -> sjc.webp e Anhembi Piracicaba -> piracicaba.webp.
 * Unidade sem correspondência retorna undefined e a UI mostra estado sem foto.
 */
const CAMPUS_PHOTOS: Record<CampusArtworkKey, string> = {
  piracicaba: piracicabaUrl,
  mooca: moocaUrl,
  sjc: sjcUrl,
}

export function campusPhotoFor(unitName?: string): string | undefined {
  const key = campusArtworkKey(unitName)
  return key ? CAMPUS_PHOTOS[key] : undefined
}
