import { describe, expect, it } from 'vitest'
import inventory from './fixtures/production-library-2026-12-31.json'
import {
  buildLocalQueue,
  discoverLocalStructure,
  type LocalMediaFile,
} from '../localProgramming'
import {
  completeRotationItem,
  emptyRotationState,
  fixedCandidates,
  informativoCandidates,
  reconcileRotation,
  recordPlayback,
  selectRotationItem,
} from '../specialRotation'

const VIDEO_COOLDOWN_MS = 10 * 60_000
const TEST_NOW = Date.parse('2026-12-31T18:00:00.000Z')

const files: LocalMediaFile[] = inventory.files.map((file) => ({
  name: file.name,
  path: `G:\\LabHub-TV\\${file.relativePath.replace(/\//g, '\\\\')}`,
  relativePath: file.relativePath,
  fileType: file.fileType,
  size: file.size,
}))

const discovery = discoverLocalStructure(files)
const academicQueue = buildLocalQueue(discovery.courses, [])

function completeOneFullRound(candidates: ReturnType<typeof fixedCandidates>) {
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
  return { state, history, shown }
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

  it('percorre todos os fixos e informativos uma vez sem reproduzir mídia', () => {
    const fixed = fixedCandidates(discovery.fixed.map((item) => ({
      id: item.id,
      type: 'fixed' as const,
      course_id: '',
      course_name: '',
      course_trailer: null,
      file_path: item.file_path,
      file_name: item.file_name,
      file_type: item.file_type,
      duration_seconds: item.duration_seconds,
      is_trailer: false,
      is_fixed: true,
    })))
    const informativos = informativoCandidates(discovery.informativos)

    const fixedRound = completeOneFullRound(fixed)
    const infoRound = completeOneFullRound(informativos)

    expect(fixedRound.shown).toHaveLength(7)
    expect(infoRound.shown).toHaveLength(6)
    expect(fixedRound.history).toHaveProperty(fixed.find((item) => item.type === 'video')!.id)
    expect(infoRound.history).toHaveProperty(informativos.find((item) => item.type === 'video')!.id)
    expect(infoRound.history).not.toHaveProperty(informativos.find((item) => item.type === 'image')!.id)
  })

  it('bloqueia os vídeos até 10 minutos e os libera no limite exato, sem bloquear imagem', () => {
    const fixed = fixedCandidates(discovery.fixed.map((item) => ({
      id: item.id,
      type: 'fixed' as const,
      course_id: '',
      course_name: '',
      course_trailer: null,
      file_path: item.file_path,
      file_name: item.file_name,
      file_type: item.file_type,
      duration_seconds: item.duration_seconds,
      is_trailer: false,
      is_fixed: true,
    })))
    const completed = completeOneFullRound(fixed)
    const blocked = selectRotationItem(
      reconcileRotation(emptyRotationState(), fixed),
      fixed,
      completed.history,
      [],
      TEST_NOW + VIDEO_COOLDOWN_MS - 1,
      VIDEO_COOLDOWN_MS,
    )
    expect(blocked.id).toBeNull()

    const released = selectRotationItem(
      reconcileRotation(emptyRotationState(), fixed),
      fixed,
      completed.history,
      [],
      TEST_NOW + VIDEO_COOLDOWN_MS,
      VIDEO_COOLDOWN_MS,
    )
    expect(released.id).not.toBeNull()

    const infoImage = informativoCandidates(discovery.informativos).filter((item) => item.type === 'image')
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
