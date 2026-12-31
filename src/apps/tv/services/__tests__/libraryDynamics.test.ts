import { describe, expect, it } from 'vitest'
import inventoryJson from './fixtures/library-scenarios.json?raw'
import {
  buildLocalQueue,
  discoverLocalStructure,
  libraryFingerprint,
  mediaFingerprint,
  type LocalMediaFile,
} from '../localProgramming'

const fixture = JSON.parse(inventoryJson) as {
  schemaVersion: number
  files: Array<{
    relativePath: string
    name: string
    size: number
    fileType: 'video' | 'image'
    modifiedAt?: number
  }>
}

function toLocalFiles(entries = fixture.files): LocalMediaFile[] {
  return entries.map((file) => ({
    name: file.name,
    path: `G:/LabHub-TV/${file.relativePath}`,
    relativePath: file.relativePath,
    fileType: file.fileType,
    size: file.size,
    modifiedAt: file.modifiedAt ?? null,
  }))
}

describe('LabHub TV — biblioteca dinâmica (fixtures sintéticas)', () => {
  it('usa somente dados genéricos e descobre as categorias sem depender da biblioteca real', () => {
    const files = toLocalFiles()
    const discovery = discoverLocalStructure(files)
    const queue = buildLocalQueue(discovery.courses, [], () => 0)

    expect(fixture.schemaVersion).toBe(1)
    expect(files).toHaveLength(7)
    expect(discovery.courses).toHaveLength(2)
    expect(discovery.courses.flatMap((course) => course.contents)).toHaveLength(2)
    expect(discovery.courses.filter((course) => course.trailer !== null)).toHaveLength(1)
    expect(queue).toHaveLength(2)
    expect(discovery.fixed).toHaveLength(2)
    expect(discovery.informativos).toHaveLength(1)
    expect(discovery.totalContents).toBe(2)
    // Clima é descoberto na pasta, mas não entra na fila acadêmica.
    expect(queue.some((item) => item.file_path.includes('/Clima/'))).toBe(false)
  })

  it('inclui arquivos novos e remove arquivos excluídos na próxima descoberta', () => {
    const initial = toLocalFiles()
    const added = toLocalFiles([
      ...fixture.files,
      {
        relativePath: 'Fixos/novo-conteudo.mp4',
        name: 'novo-conteudo.mp4',
        size: 1800000,
        fileType: 'video' as const,
        modifiedAt: 2000,
      },
    ])
    const removed = toLocalFiles(fixture.files.filter(
      (file) => file.relativePath !== 'Fixos/institucional-02.mp4',
    ))

    expect(discoverLocalStructure(initial).fixed).toHaveLength(2)
    expect(discoverLocalStructure(added).fixed).toHaveLength(3)
    expect(discoverLocalStructure(removed).fixed).toHaveLength(1)
  })

  it('reclassifica um arquivo quando ele é movido para outra pasta', () => {
    const movedEntries = fixture.files.map((file) => file.relativePath === 'Fixos/institucional-02.mp4'
      ? { ...file, relativePath: 'Informativos/institucional-02.mp4', name: 'institucional-02.mp4' }
      : file)
    const discovery = discoverLocalStructure(toLocalFiles(movedEntries))

    expect(discovery.fixed).toHaveLength(1)
    expect(discovery.informativos).toHaveLength(2)
  })

  it('detecta substituição do arquivo mesmo quando o caminho e o nome permanecem iguais', () => {
    const original = toLocalFiles().find((file) => file.relativePath === 'Fixos/institucional-01.mp4')!
    const replacement = { ...original, size: original.size + 1, modifiedAt: (original.modifiedAt ?? 0) + 1 }

    expect(original.path).toBe(replacement.path)
    expect(mediaFingerprint(original)).not.toBe(mediaFingerprint(replacement))
  })

  it('trata uma biblioteca realmente vazia como vazia, sem reutilizar itens antigos', () => {
    const discovery = discoverLocalStructure([])
    expect(discovery.courses).toHaveLength(0)
    expect(discovery.fixed).toHaveLength(0)
    expect(discovery.informativos).toHaveLength(0)
    expect(discovery.totalContents).toBe(0)
    expect(buildLocalQueue(discovery.courses, [])).toHaveLength(0)
  })

  it('mantém a fingerprint independente da ordem de listagem dos arquivos', () => {
    const files = toLocalFiles()
    expect(libraryFingerprint(files)).toBe(libraryFingerprint([...files].reverse()))
  })
})
