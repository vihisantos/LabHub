# Referência de tipos

> Principais tipos TypeScript usados no LabHub.

## Tipos centrais

### Chamado

```typescript
type TicketStatus = 'aberto' | 'a_caminho' | 'em_atendimento' | 'em_espera' | 'resolvido' | 'fechado' | 'indeferido'
type TicketPriority = 'baixa' | 'normal' | 'alta' | 'urgente'
```

Definição completa em [Chamados — Referência](../apps/chamados/reference.md).

### Workspace

```typescript
interface Workspace {
  id: string
  name: string
  slug: string
  location: string
  /** @deprecated Fonte Excel/SharePoint removida do ReservaLab; não ler nem escrever. */
  spreadsheet_url: string | null
  lab_count: number
  color: string | null
  disabled_apps: string[]
  created_at: string
  updated_at: string
}
```

### Perfil

```typescript
interface Profile {
  id: string
  email: string
  name: string
  /** Cargo legado do modelo pré-RBAC 2.0 (`viewer` / `technician` / `admin`). Mantido por compatibilidade; a autorização vigente usa `memberships` + `role_permissions` (RBAC 2.0). */
  role: 'viewer' | 'technician' | 'admin'
  status: 'active' | 'pending'
  is_super_admin: boolean
  workspace_ids: string[]
  notify_settings: Record<string, boolean>
  avatar: string
  banner: string
}
```

### Ativo

```typescript
type AssetStatus = 'draft' | 'active' | 'maintenance' | 'retired'

interface Asset {
  id: string
  workspace_id: string
  asset_tag: string | null
  serial_number: string | null
  equipment_type: string
  manufacturer: string
  model: string
  name: string
  location_id: string | null
  status: AssetStatus
  notes: string
  metadata: Record<string, any>
  created_by: string | null
  created_at: string
  updated_at: string
}
```

## Tipos das aplicações

### PC Care

```typescript
type CleaningStatus = 'pending' | 'in_progress' | 'done'
type RestorationStatus = 'pending' | 'in_progress' | 'done'
type OSType = 'windows10' | 'windows11' | 'linux' | 'macos' | ''
```

### Estoque

```typescript
type StockItemStatus = 'ativo' | 'em_conserto' | 'descartado' | 'emprestado'
type MovementType = 'entrada' | 'saida' | 'emprestimo' | 'devolucao' | 'transferencia'
type KitStatus = 'ok' | 'incompleto' | 'nao_conferido'
```

### TV

```typescript
type ContentType = 'video' | 'music' | 'events'
type AnnouncementSeverity = 'info' | 'warning' | 'danger'
```

## Tipos de serviço

### Serviço com sincronização

```typescript
interface SyncService<T extends { id: string }> {
  getAll(): T[]
  getById(id: string): T | undefined
  create(data: Omit<T, 'id'>): T
  update(id: string, data: Partial<T>): T | undefined
  remove(id: string): boolean
  query(predicate: (item: T) => boolean): T[]
}
```

### Resultado de sincronização

```typescript
interface SyncResult {
  synced: number
  failed: string[]
}
```

### Entrada do log de sincronização

```typescript
interface SyncLogEntry {
  collection: string
  itemCount: number
  status: 'ok' | 'simulated' | 'error'
  at: string
}
```

## Relacionados

- [Referência do banco](database.md)
- [Glossário](../glossary.md)
- [Camada de dados](../platform/architecture/data-layer.md)
