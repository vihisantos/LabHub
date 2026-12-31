import { describe, expect, it } from 'vitest'
import inventoryJson from './fixtures/production-library-2026-12-31.json?raw'
import { nextEligiblePosition } from '../../contexts/ProgrammingContext'
import {
  buildLocalQueue,
  discoverLocalStructure,
  type LocalMediaFile,
} from '../localProgramming'
import {
  completeRotationItem,
  emptyRotationState,
  reconcileRotation,
  recordPlayback,
  selectRotationItem,
  type RotationCandidate,
} from '../specialRotation'

const inventory = JSON.parse(inventoryJson) as {
  files: Array<{
    relativePath: string
    name: string
    size: number
    fileType: 'video' | 'image'
  }>
}
const VIDEO_COOLDOWN_MS = 10 * 60_000
const TEST_NOW = Date.parse('2026-12-31T18:00:00.000Z')

const files: LocalMediaFile[] = inventory.files.map((file) => ({
  name: file.name,
  path: `G:/LabHub-TV/${file.relativePath}`,
  relativePath: file.relativePath,
  fileType: file.fileType,
  size: file.size,
}))

const discovery = discoverLocalStructure(files)
const academicQueue = buildLocalQueue(discovery.courses, [])
const fixedCandidates: RotationCandidate[] = discovery.fixed.map((item) => ({
  id: item.id,
  name: item.file_name,
  path: item.file_path,
  type: item.file_type,
}))
const infoCandidates: RotationCandidate[] = discovery.informativos.map((item) => ({
  id: item.id,
  name: item.file_name,
  path: item.file_path,
  type: item.file_type,
}))

function completeOneFullRound(candidates: RotationCandidate[]) {
  let state = reconcileRotation(emptyRotationState(), candidates)
  let history: Record<string, number> = {}
  const shown: string[] = []

  for (let index = 0; index < candidates.length; index += 1) {
    const selection = selectRotationItem(
      state, candidates, history, [], TEST_NOW, VIDEO_COOLDOWN_MS,
    )
    expect(selection.id, `selection ${index + 1} should exist`).not.toBeNull()
    const id = selection.id!
    const candidate = candidates.find((item) => item.id === id)!
    state = completeRotationItem(selection.state, id)
    history = recordPlayback(history, id, candidate.type, TEST_NOW, VIDEO_COOLDOWN_MS)
    shown.push(id)
  }

  expect(new Set(shown).size).toBe(candidates.length)
  return { history, shown }
}

describe('LabHub TV — biblioteca real exportada (31/12/2026)', () => {
  it('descobre todas as categorias sem misturar Clima, vinhetas e conteúdo acadêmico', () => {
    expect(inventory.files).toHaveLength(43)
    expect(inventory.files.filter((file) => file.fileType === 'video')).toHaveLength(42)
    expect(inventory.files.filter((file) => file.fileType === 'image')).toHaveLength(1)
    expect(files.filter((file) => file.relativePath?.startsWith('Clima/'))).toHaveLength(16)

    expect(discovery.courses).toHaveLength(8)
    expect(discovery.courses.filter((course) => course.trailer !== null)).toHaveLength(8)
    expect(academicQueue).toHaveLength(6)
    expect(discovery.fixed).toHaveLength(7)
    expect(discovery.informativos).toHaveLength(6)
    expect(discovery.galleries).toHaveLength(0)
    expect(discovery.totalContents).toBe(6)
  })

  it('percorre toda a fila acadêmica real sem repetir e respeita os 10 minutos', () => {
    let history: Record<string, number> = {}
    const shown: string[] = []

    for (let index = 0; index < academicQueue.length; index += 1) {
      const position = nextEligiblePosition(academicQueue, 0, history, [], TEST_NOW)
      expect(position).toBeLessThan(academicQueue.length)
      const item = academicQueue[position]
      shown.push(item.id)
      history = { ...history, [item.id]: TEST_NOW }
    }

    expect(new Set(shown).size).toBe(academicQueue.length)
    expect(nextEligiblePosition(
      academicQueue, 0, history, [], TEST_NOW + VIDEO_COOLDOWN_MS - 1,
    )).toBe(academicQueue.length)
    expect(nextEligiblePosition(
      academicQueue, 0, history, [], TEST_NOW + VIDEO_COOLDOWN_MS,
    )).toBe(0)
  })

  it('percorre todos os fixos e informativos uma vez sem reproduzir mídia', () => {
    const fixedRound = completeOneFullRound(fixedCandidates)
    const infoRound = completeOneFullRound(infoCandidates)

    expect(fixedRound.shown).toHaveLength(7)
    expect(infoRound.shown).toHaveLength(6)
    expect(fixedRound.history).toHaveProperty(fixedCandidates.find((item) => item.type === 'video')!.id)
    expect(infoRound.history).toHaveProperty(infoCandidates.find((item) => item.type === 'video')!.id)
    expect(infoRound.history).not.toHaveProperty(infoCandidates.find((item) => item.type === 'image')!.id)
  })

  it('bloqueia os vídeos até 10 minutos e os libera no limite exato, sem bloquear imagem', () => {
    const completed = completeOneFullRound(fixedCandidates)
    const blocked = selectRotationItem(
      reconcileRotation(emptyRotationState(), fixedCandidates),
      fixedCandidates,
      completed.history,
      [],
      TEST_NOW + VIDEO_COOLDOWN_MS - 1,
      VIDEO_COOLDOWN_MS,
    )
    expect(blocked.id).toBeNull()

    const released = selectRotationItem(
      reconcileRotation(emptyRotationState(), fixedCandidates),
      fixedCandidates,
      completed.history,
      [],
      TEST_NOW + VIDEO_COOLDOWN_MS,
      VIDEO_COOLDOWN_MS,
    )
    expect(released.id).not.toBeNull()

    const infoImage = infoCandidates.filter((item) => item.type === 'image')
    expect(infoImage).toHaveLength(1)
    expect(selectRotationItem(
      reconcileRotation(emptyRotationState(), infoImage),
      infoImage,
      completed.history,
      [],
      TEST_NOW,
      VIDEO_COOLDOWN_MS,
    ).id).toBe(infoImage[0].id)
  })
})
