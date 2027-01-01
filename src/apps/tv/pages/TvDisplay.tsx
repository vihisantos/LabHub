import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Tv, Folder } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import './TvDisplay.css'
import { isKiosk } from '../utils/kiosk'
import { useProgramming, type PriorityQueueEntry } from '../contexts/ProgrammingContext'
import { useSignedTvUpdate } from '../hooks/useSignedTvUpdate'
import { toLocalUrl } from '../services/localProgramming'
import type { ProgrammingQueueItem } from '../types'
import { VideoPlayer } from '../components/VideoPlayer'
import { PhotoSlideshow } from '../components/PhotoSlideshow'
import { UpdateBadge } from '../components/UpdateBadge'
import { WeatherSlideEnhanced } from '../components/WeatherSlideEnhanced'
import { ClockSlide } from '../components/ClockSlide'
import { ScreenSaver } from '../components/ScreenSaver'
import { TvDiagnosticsPanel } from '../components/TvDiagnosticsPanel'

/**
 * Player de exibição da TV — modo LOCAL (Tauri Desktop).
 *
 * A sequência de fases é montada exclusivamente a partir dos arquivos
 * sincronizados do Google Drive (via ProgrammingContext local):
 *   [informativo?] → [fixo?] → conteúdo acadêmico (fila principal) →
 *   [galeria → clima]* → clima
 *
 * Fases que dependiam de tabelas administrativas (eventos, playlists do
 * banco, galerias do Storage) não existem mais aqui: sem dados locais, a
 * fase simplesmente não entra na sequência.
 *
 * SLIDES ESPECIAIS (ClockSlide e WeatherSlideEnhanced):
 * - ClockSlide: a cada 4 conteúdos, 12 segundos
 * - WeatherSlideEnhanced: a cada 8 conteúdos, 15 segundos
 * - Conta TODO conteúdo exibido: acadêmico, fixo e informativo. Slides
 *   especiais e galerias NÃO contam como conteúdo.
 * - O slide entra imediatamente depois do conteúdo que fecha o marco
 * - Quando coincidem (múltiplo de 8), ambos são exibidos sequencialmente
 * - Se um vídeo voltar a ficar elegível, a espera termina no limite do slide
 *   atual e a vinheta volta a abrir o conteúdo acadêmico.
 * - Se a fila acadêmica terminar, fixos/informativos pendentes são drenados
 *   antes do modo de espera; sem conteúdo elegível, só relógio e clima continuam.
 */

// Duration constants (in milliseconds)
export const CLOCK_DISPLAY_MS = 12_000
export const WEATHER_DISPLAY_MS = 15_000
export const CLOCK_WAIT_DISPLAY_MS = CLOCK_DISPLAY_MS
export const WEATHER_WAIT_DISPLAY_MS = WEATHER_DISPLAY_MS

export function TvDisplay({ deviceId }: { deviceName?: string; deviceId?: string } = {}) {
  const programming = useProgramming()
  void deviceId // mantém para compatibilidade com chamadas existentes
  const {
    queue,
    currentItem,
    contentShown,
    markContentShown,
    fixedContent,
    nextFixedId,
    isFixedDue,
    nextInformativo,
    informativoDue,
    informativos,
    galleries,
    photosMap,
    ready,
    discoveryError,
    isWaitingForEligible = false,
    markCurrentCompleted,
    markSpecialContentCompleted,
    completePriorityItem,
    reportMediaFailure,
    failedIds = [],
  } = programming

  const [failedGalleries, setFailedGalleries] = useState(new Set<string>())
  const [mediaErrors, setMediaErrors] = useState<Array<{ id: string; name: string; category: string; reason: string; at: number }>>([])
  const pendingFailureDetailsRef = useRef(new Map<string, { name: string; category: string; reason: string }>())

  // Callback estável: uma galeria que falhou é removida da sequência uma única
  // vez, sem disparar novas chamadas a cada re-render do player.
  const handleGalleryAllFailed = useCallback(function(galleryId: string) {
    setFailedGalleries(function(prev) {
      if (prev.has(galleryId)) return prev
      const next = new Set(prev)
      next.add(galleryId)
      return next
    })
  }, [])

  useEffect(function() {
    if (!isKiosk()) return
    let offlineSince: number | null = null
    const onOffline = function() { offlineSince = Date.now(); console.warn('[TV kiosk] offline') }
    const onOnline = function() {
      if (offlineSince !== null) {
        console.info('[TV kiosk] reconnect after ' + Math.round((Date.now() - offlineSince) / 1000) + 's')
        offlineSince = null
      }
    }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return function() {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  /* ── Phase sequence (local) ── */
  interface PhaseInformative { type: 'informativo'; item: NonNullable<typeof nextInformativo> }
  interface PhasePriority { type: 'priority'; entry: PriorityQueueEntry }
  interface PhaseFixed { type: 'fixed'; item: ProgrammingQueueItem }
  interface PhaseTrailer { type: 'trailer'; trailerUrl: string; courseName: string }
  interface PhaseVideo { type: 'video'; item: ProgrammingQueueItem | null }
  interface PhaseGallery { type: 'gallery'; galleryId: string }
  interface PhaseClock { type: 'clock' }
  interface PhaseWeatherEnhanced { type: 'weather-enhanced' }
  type Phase = PhasePriority | PhaseInformative | PhaseFixed | PhaseTrailer | PhaseVideo | PhaseGallery | PhaseClock | PhaseWeatherEnhanced

  const priorityItem = programming.priorityQueue[0] ?? null

  const fixedItem = useMemo(function() {
    if (!isFixedDue || !nextFixedId) return null
    return fixedContent.find(function(f) { return f.id === nextFixedId && !failedIds.includes(f.id) }) ?? null
  }, [isFixedDue, nextFixedId, fixedContent, failedIds])

  // Quantos conteúdos já tinham sido exibidos quando o ciclo atual começou.
  // Serve de base para a cadência dos slides especiais dentro do ciclo.
  // Deve ser declarado antes do usePhaseSequence que o usa.
  const [cycleBaseContents, setCycleBaseContents] = useState(contentShown)

  // Gerar a sequência de fases incluindo vinhetas e slides especiais
  const phaseSequence = useMemo<Phase[]>(function() {
    if (priorityItem) return [{ type: 'priority', entry: priorityItem }]
    const seq: Phase[] = []
    // Todos os vídeos acadêmicos ainda em cooldown: espera com slides, sem
    // tocar vinhetas avulsas ou consumir os contadores acadêmicos.
    if (isWaitingForEligible) {
      return [{ type: 'clock' }, { type: 'weather-enhanced' }]
    }

    // Cadência dos slides especiais: todo conteúdo exibido conta (acadêmico,
    // fixo e informativo). `played` parte da base do ciclo para que a sequência
    // seja a mesma em toda regeração — inclusive quando ela acontece no meio do
    // ciclo (ex.: contador de informativo zerado ao exibir o informativo).
    let played = cycleBaseContents
    function pushContent(phase: PhaseInformative | PhaseFixed | PhaseVideo) {
      seq.push(phase)
      played += 1
      if (played % 8 === 0) {
        // Múltiplo de 8: clima e, na sequência, o relógio (durações adaptativas)
        seq.push({ type: 'weather-enhanced' })
        seq.push({ type: 'clock' })
      } else if (played % 4 === 0) {
        seq.push({ type: 'clock' })
      }
    }

    // 1. Conteúdo fixo/comercial (a cada 5 itens acadêmicos)
    if (fixedItem) {
      pushContent({ type: 'fixed', item: fixedItem })
    }

    // 2. Informativo do Drive (comunicados/avisos intercalados)
    if (informativoDue && nextInformativo) {
      pushContent({ type: 'informativo', item: nextInformativo })
    }

    // 3. Conteúdo acadêmico — fila principal do Drive
    if (currentItem) {
      // REGRA OBRIGATÓRIA DA VINHETA (Seção 4 do Plano):
      // Sempre que um conteúdo acadêmico for reproduzido, sua vinheta aparece imediatamente antes.
      // Cursos sem conteúdo acadêmico não entram na fila, garantindo que a vinheta nunca toca sozinha.
      if (currentItem.course_trailer) {
        seq.push({
          type: 'trailer',
          trailerUrl: currentItem.course_trailer,
          courseName: currentItem.course_name || 'Curso',
        })
      }

      // Conteúdo acadêmico em si (vídeo ou imagem) — também conta na cadência
      pushContent({ type: 'video', item: currentItem })
    }

    // 5. Galerias locais
    for (const g of galleries.filter(function(gItem) { return !failedGalleries.has(gItem.id) })) {
      seq.push({ type: 'gallery', galleryId: g.id })
    }

    return seq.length > 0 ? seq : ready ? [{ type: 'clock' }, { type: 'weather-enhanced' }] : [{ type: 'video', item: null }]
  }, [priorityItem, fixedItem, informativoDue, nextInformativo, currentItem, cycleBaseContents, galleries, failedGalleries, ready, queue.length, isWaitingForEligible])

  const [phaseIdx, setPhaseIdx] = useState(0)
  // Sinaliza quando um ciclo completo de fases terminou (para avançar a fila)
  const [cycleCompleted, setCycleCompleted] = useState(0)
  /** Chave da fase especial já concluída (evita registrar duas vezes). */
  const specialCompletedRef = useRef('')
  const currentPhase = phaseSequence[phaseIdx]
  const isVideoPhase = currentPhase?.type === 'video'

  const handleMediaFailure = useCallback(function(reason: string) {
    const item = currentPhase?.type === 'priority' ? currentPhase.entry.item
      : currentPhase?.type === 'fixed' || currentPhase?.type === 'informativo' || currentPhase?.type === 'video'
        ? currentPhase.item : null
    const name = item?.file_name ?? (currentPhase?.type === 'trailer' ? currentPhase.courseName : 'Mídia')
    const category = currentPhase?.type === 'priority' ? currentPhase.entry.category
      : currentPhase?.type === 'fixed' ? 'fixed'
      : currentPhase?.type === 'informativo' ? 'informativo'
      : currentPhase?.type === 'video' ? 'academic' : currentPhase?.type ?? 'other'
    const id = item?.id
    if (!id) return
    pendingFailureDetailsRef.current.set(id, { name, category, reason })
    reportMediaFailure(id)
  }, [currentPhase, reportMediaFailure])

  // Só exibe falhas confirmadas com o arquivo ainda presente. Remoções
  // confirmadas nunca entram em failedIds nem aparecem como erro.
  useEffect(function() {
    for (const id of failedIds) {
      const detail = pendingFailureDetailsRef.current.get(id)
      if (!detail) continue
      pendingFailureDetailsRef.current.delete(id)
      setMediaErrors(previous => [{ id, ...detail, at: Date.now() }, ...previous].slice(0, 30))
    }
  }, [failedIds])

  // A espera por cooldown e a programação normal têm sequências diferentes.
  // Ao trocar de uma para outra, recomeçamos no limite (nunca no meio de um
  // vídeo): a volta sempre começa pela vinheta do conteúdo elegível.
  const wasWaitingRef = useRef(isWaitingForEligible)
  useEffect(function() {
    if (wasWaitingRef.current === isWaitingForEligible) return
    wasWaitingRef.current = isWaitingForEligible
    setPhaseIdx(0)
    specialCompletedRef.current = ''
  }, [isWaitingForEligible])

  const PHOTO_DISPLAY_MS = 15000
  const installAtBoundary = useSignedTvUpdate(ready)

  // Separa o setState do efeito colateral (markCurrentCompleted)
  // para seguir o padrão correto do React — sem chamar funções externas
  // dentro de callbacks de setState.
  const advancePhase = useCallback(function() {
    const proceed = () => {
      setPhaseIdx(function(i) {
        const next = i + 1
        if (next >= phaseSequence.length) {
          setCycleCompleted(function(c) { return c + 1 })
          return 0
        }
        return next
      })
    }
    if (phaseIdx + 1 >= phaseSequence.length && installAtBoundary(proceed)) return
    proceed()
  }, [phaseSequence.length, phaseIdx, installAtBoundary])

  /** Registra a conclusão de fixo/informativo no fim real da mídia. */
  const markSpecialOnce = useCallback(function(phase: PhaseFixed | PhaseInformative) {
    const key = cycleCompleted + ':' + phaseIdx + ':' + phase.item.id
    if (specialCompletedRef.current === key) return
    specialCompletedRef.current = key
    markSpecialContentCompleted(phase.type, phase.item.id)
  }, [cycleCompleted, phaseIdx, markSpecialContentCompleted])

  // Reage ao fim de um ciclo: avança a fila de programação. Fixos e
  // informativos já foram registrados no fim de suas próprias fases.
  useEffect(function() {
    if (cycleCompleted === 0) return
    setCycleBaseContents(contentShown)
    markCurrentCompleted()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleCompleted])

  // Conta cada conteúdo exibido (acadêmico, fixo ou informativo) uma única vez.
  // A chave ciclo:índice evita contagem dupla quando o efeito reexecuta.
  const countedPhaseRef = useRef('')
  useEffect(function() {
    if (!currentPhase) return
    const isContent =
      currentPhase.type === 'priority' ||
      currentPhase.type === 'fixed' ||
      currentPhase.type === 'informativo' ||
      (currentPhase.type === 'video' && currentPhase.item !== null)
    if (!isContent) return
    const contentId = currentPhase.type === 'priority' ? currentPhase.entry.id
      : currentPhase.type === 'fixed' || currentPhase.type === 'informativo' || currentPhase.type === 'video'
        ? currentPhase.item?.id ?? '' : ''
    const key = cycleCompleted + ':' + phaseIdx + ':' + contentId
    if (countedPhaseRef.current === key) return
    countedPhaseRef.current = key
    markContentShown()
  }, [currentPhase, phaseIdx, cycleCompleted, markContentShown])

  const handleContentCompleted = useCallback(function(failed?: boolean) {
    if (currentPhase?.type === 'priority') {
      if (failed) reportMediaFailure(currentPhase.entry.id)
      completePriorityItem(currentPhase.entry.id, !failed)
      setPhaseIdx(0)
      return
    }
    // Fim real do vídeo: aqui sim o conteúdo entra no histórico da rodada.
    if (!failed && (currentPhase?.type === 'informativo' || currentPhase?.type === 'fixed')) {
      markSpecialOnce(currentPhase)
    }
    if (failed) {
      const failedId = currentPhase?.type === 'fixed' || currentPhase?.type === 'informativo'
        ? currentPhase.item.id
        : currentPhase?.type === 'video' ? currentPhase.item?.id : undefined
      if (failedId) reportMediaFailure(failedId)
    }
    advancePhase()
  }, [advancePhase, currentPhase, reportMediaFailure, markSpecialOnce, completePriorityItem])

  // Fila vazia: pula a fase de vídeo para não prender o ciclo.
  useEffect(function() {
    if (ready && isVideoPhase && !currentItem) {
      advancePhase()
    }
  }, [ready, isVideoPhase, currentItem, advancePhase])

  // Tela cheia: tenta no boot e, se o shell não ceder de primeira, insiste por
  // um tempo limitado. Não é re-disparada a cada fase: reentrar em fullscreen
  // no meio de um vídeo provoca reflow/redimensionamento visível na TV.
  useEffect(function() {
    if (document.fullscreenElement) return
    let attempts = 0
    const timer = setInterval(function() {
      if (document.fullscreenElement || attempts >= 6) {
        clearInterval(timer)
        return
      }
      attempts += 1
      document.documentElement.requestFullscreen().catch(function() {})
    }, 5000)
    // Primeira tentativa no boot (pode ser bloqueada sem gesto do usuário),
    // depois o intervalo tenta por até 30s.
    document.documentElement.requestFullscreen().catch(function() {})
    attempts = 1
    return function() { clearInterval(timer) }
  }, [])

  // Listener de teclado - F11 para tela cheia
  useEffect(function() {
    const onKeyDown = function(e: KeyboardEvent) {
      if (e.key === 'F11') {
        e.preventDefault()
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(function() {})
        } else {
          document.exitFullscreen().catch(function() {})
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return function() { window.removeEventListener('keydown', onKeyDown) }
  }, [])

  function isGalleryPhase(phase: Phase | undefined): phase is PhaseGallery {
    return phase?.type === 'gallery' && phase.galleryId !== undefined
  }

  const currentPhaseDurationMs = useMemo(function() {
    if (!currentPhase) return null
    if (currentPhase.type === 'priority') {
      return currentPhase.entry.item.file_type === 'image' ? PHOTO_DISPLAY_MS : null
    }
    if (currentPhase.type === 'weather-enhanced') {
      return isWaitingForEligible ? WEATHER_WAIT_DISPLAY_MS : WEATHER_DISPLAY_MS
    }
    if (currentPhase.type === 'clock') {
      return isWaitingForEligible ? CLOCK_WAIT_DISPLAY_MS : CLOCK_DISPLAY_MS
    }
    if (currentPhase.type === 'trailer') return null // Vídeo da vinheta: duração original (via onEnd)
    if (currentPhase.type === 'informativo') {
      return currentPhase.item.file_type === 'image' ? PHOTO_DISPLAY_MS : null
    }
    if (currentPhase.type === 'fixed') {
      return currentPhase.item.file_type === 'image' ? PHOTO_DISPLAY_MS : null
    }
    if (isVideoPhase) {
      const item = (currentPhase as PhaseVideo).item
      if (item && item.file_type === 'image') return PHOTO_DISPLAY_MS
      return null
    }
    if (isGalleryPhase(currentPhase)) {
      const photos = photosMap[currentPhase.galleryId]
      return photos && photos.length > 0 ? photos.length * PHOTO_DISPLAY_MS : 3000
    }
    return null
  }, [currentPhase, isVideoPhase, photosMap, PHOTO_DISPLAY_MS, WEATHER_DISPLAY_MS, CLOCK_DISPLAY_MS, WEATHER_WAIT_DISPLAY_MS, CLOCK_WAIT_DISPLAY_MS, isWaitingForEligible])

  useEffect(function() {
    if (currentPhaseDurationMs === null) return
    // Fixo/informativo em imagem terminam pelo timer; a conclusão é gravada
    // aqui, no fim efetivo da mídia — não no início nem no limite da sequência.
    const special = currentPhase?.type === 'informativo' || currentPhase?.type === 'fixed'
      ? currentPhase : null
    const priority = currentPhase?.type === 'priority' ? currentPhase.entry : null
    const timer = setTimeout(function() {
      if (special) markSpecialOnce(special)
      if (priority) {
        completePriorityItem(priority.id, true)
        setPhaseIdx(0)
        return
      }
      advancePhase()
    }, currentPhaseDurationMs)
    return function() { clearTimeout(timer) }
  }, [currentPhaseDurationMs, currentPhase, advancePhase, phaseIdx, markSpecialOnce, completePriorityItem])

  // Sequência mudou: preserva o índice atual. Se ela encolheu a ponto de não
  // haver mais fase nele (ex.: galeria removida por falha de carregamento),
  // encerra o ciclo em vez de voltar ao índice 0 — voltar repetiria o conteúdo
  // atual sem marcar o anterior como concluído.
  useEffect(function() {
    setPhaseIdx(function(i) {
      if (i < phaseSequence.length) return i
      setCycleCompleted(function(c) { return c + 1 })
      return 0
    })
  }, [phaseSequence.length])

  let wakeLock: WakeLockSentinel | null = null
  useEffect(function() {
    if ('wakeLock' in navigator) {
      (navigator.wakeLock as { request: (type: string) => Promise<WakeLockSentinel> }).request('screen')
        .then(function(wl) { wakeLock = wl })
        .catch(function() {})
    }
    return function() { wakeLock?.release().catch(function() {}) }
  }, [])

  const hasContent = queue.length > 0 || galleries.length > 0
    || fixedContent.length > 0 || informativos.length > 0
  const currentGallery = isGalleryPhase(currentPhase)
    ? galleries.find(function(g) { return g.id === (currentPhase as PhaseGallery).galleryId }) ?? null
    : null
  const currentGalleryPhotos = isGalleryPhase(currentPhase)
    ? photosMap[(currentPhase as PhaseGallery).galleryId] ?? []
    : []

  const mainItem = isVideoPhase ? (currentPhase as PhaseVideo).item : null
  const diagnosticItem = currentPhase?.type === 'priority' ? currentPhase.entry.item
    : currentPhase?.type === 'fixed' || currentPhase?.type === 'informativo'
      ? currentPhase.item
      : currentPhase?.type === 'video' ? currentPhase.item : null
  const diagnosticCategory = currentPhase?.type === 'priority' ? currentPhase.entry.category
    : currentPhase?.type === 'fixed' ? 'fixed'
    : currentPhase?.type === 'informativo' ? 'informativo'
    : currentPhase?.type === 'video' ? 'academic'
    : currentPhase?.type ?? 'idle'
  const diagnosticName = diagnosticItem?.file_name
    ?? (currentPhase?.type === 'trailer' ? currentPhase.courseName
      : currentPhase?.type === 'gallery' ? 'Galeria'
      : currentPhase?.type === 'clock' ? 'Relógio'
      : currentPhase?.type === 'weather-enhanced' ? 'Clima' : '')


  return (
    <div style={{
      width: '100vw', height: '100vh', overflow: 'hidden',
      background: '#000000',
      color: '#0f172a', position: 'relative', fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>
      {/* Vinheta do curso (imediatamente antes de cada conteúdo acadêmico) */}
      {currentPhase?.type === 'trailer' && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: 1,
          pointerEvents: 'auto',
          overflow: 'hidden',
          background: '#000000',
        }}>
          <VideoPlayer
            key={currentPhase.trailerUrl}
            url={toLocalUrl(currentPhase.trailerUrl)}
            source="local"
            contentType="video"
            isPlaying={true}
            onEnd={handleContentCompleted}
            onFailure={handleMediaFailure}
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      )}

      {/* First-play queue: novidades entram após a mídia atual, sem interrompê-la. */}
      {currentPhase?.type === 'priority' && (
        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#000000' }}>
          <VideoPlayer
            key={currentPhase.entry.id}
            url={toLocalUrl(currentPhase.entry.item.file_path)}
            source="local"
            contentType={currentPhase.entry.item.file_type}
            isPlaying={true}
            onEnd={handleContentCompleted}
            onFailure={handleMediaFailure}
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      )}

      {/* Academic content phase (fila principal do Drive) */}
      {mainItem && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: isVideoPhase ? 1 : 0,
          pointerEvents: isVideoPhase ? 'auto' : 'none',
          transition: 'opacity 0.5s',
          overflow: 'hidden',
          background: '#000000',
        }}>
          <VideoPlayer
            key={mainItem.id}
            url={toLocalUrl(mainItem.file_path)}
            source="local"
            contentType={mainItem.file_type}
            isPlaying={true}
            onEnd={handleContentCompleted}
            onFailure={handleMediaFailure}
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      )}

      {/* Fixed content phase (Fixos/) */}
      {currentPhase?.type === 'fixed' && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: 1,
          pointerEvents: 'auto',
          transition: 'opacity 0.5s',
          overflow: 'hidden',
          background: '#000000',
        }}>
          <VideoPlayer
            key={currentPhase.item.file_path}
            url={toLocalUrl(currentPhase.item.file_path)}
            source="local"
            contentType={currentPhase.item.file_type}
            isPlaying={true}
            onEnd={handleContentCompleted}
            onFailure={handleMediaFailure}
          />
        </div>
      )}

      {/* Informativo phase (Informativos/) */}
      {currentPhase?.type === 'informativo' && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: 1,
          pointerEvents: 'auto',
          transition: 'opacity 0.5s',
          overflow: 'hidden',
          background: '#000000',
        }}>
          <VideoPlayer
            key={currentPhase.item.file_path}
            url={toLocalUrl(currentPhase.item.file_path)}
            source="local"
            contentType={currentPhase.item.file_type}
            isPlaying={true}
            onEnd={handleContentCompleted}
            onFailure={handleMediaFailure}
          />
        </div>
      )}

      {/* Gallery phase (Galerias/) */}
      {isGalleryPhase(currentPhase) && currentGallery && currentGalleryPhotos.length > 0 && (
        <div style={{
          position: 'absolute', inset: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: '#000000',
          opacity: 1,
          pointerEvents: 'auto',
          transition: 'opacity 0.5s',
        }}>
          <PhotoSlideshow
            photos={currentGalleryPhotos}
            title={currentGallery.title}
            onAllFailed={() => handleGalleryAllFailed((currentPhase as PhaseGallery).galleryId)}
          />
        </div>
      )}

      {/* Weather slide (Piracicaba + detalhes, Open-Meteo) */}
      {currentPhase && currentPhase.type === 'weather-enhanced' && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: 1,
          pointerEvents: 'auto',
        }}>
          <WeatherSlideEnhanced />
        </div>
      )}

      {/* Clock slide */}
      {currentPhase && currentPhase.type === 'clock' && (
        <div style={{
          position: 'absolute', inset: 0,
          opacity: 1,
          pointerEvents: 'auto',
        }}>
          <ClockSlide />
        </div>
      )}

      {/* Aviso de descoberta vazia */}
      {ready && discoveryError && (
        <div style={{
          position: 'fixed', bottom: '6rem', left: '50%',
          transform: 'translateX(-50%)', zIndex: 40,
          background: 'rgba(245, 158, 11, 0.15)',
          border: '1px solid rgba(245, 158, 11, 0.3)',
          borderRadius: '8px',
          padding: '0.5rem 1rem',
          fontSize: '0.8rem', color: '#92400e',
          maxWidth: '80vw', textAlign: 'center',
        }}>
          {discoveryError}
        </div>
      )}

      {}

      {/* Branding */}
      <div style={{ position: 'fixed', bottom: '2rem', left: '3rem', zIndex: 10, display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#333333' }}>
        <Tv size={16} />
        <span style={{ fontSize: '0.8rem', fontWeight: 500 }}>LabHub TV</span>
      </div>

      {/* Botão de seleção da pasta do Google Drive */}
      <button onClick={async () => {
        try {
          const folderPath = await invoke<string>('open_folder_dialog')
          if (!folderPath) return
          await invoke('configure_drive_folder', { folderPath, accountConfirmed: true })
          await invoke('sync_drive_content').catch(() => {})
          // Recarrega para o ProgrammingProvider redescobrir a biblioteca local
          window.location.reload()
        } catch (err: any) {
          const msg = err?.message || String(err || '')
          if (msg.includes('User cancelled') || msg.includes('No folder selected') || msg.toLowerCase().includes('cancel')) return
          // Não registrar o erro bruto: mensagens do seletor podem conter caminhos.
          console.warn('[TV] falha ao selecionar pasta do Drive')
        }
      }} style={{ position: 'fixed', top: '1rem', right: '5rem', zIndex: 50, width: '40px', height: '40px', borderRadius: '50%', background: 'rgba(255,255,255,0.92)', border: '1px solid rgba(15,23,42,0.12)', boxShadow: '0 2px 8px rgba(15,23,42,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#334155', cursor: 'pointer', transition: 'all 0.2s' }} title="Selecionar pasta do Google Drive">
        <Folder size={18} />
      </button>

      <TvDiagnosticsPanel
        currentName={diagnosticName}
        currentCategory={diagnosticCategory}
        currentPhase={currentPhase?.type ?? 'idle'}
        mediaErrors={mediaErrors}
      />

      <UpdateBadge />

      {/* Empty state → screensaver */}
      {ready && !hasContent && <ScreenSaver />}
    </div>
  )
}