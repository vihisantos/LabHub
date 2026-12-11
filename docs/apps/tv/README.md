# LabHub TV Desktop

> Player institucional para telas, distribuído como aplicativo Windows com Tauri.

**Aplicativo:** LabHub TV Desktop
**Runtime:** Tauri 2 + React + Rust
**Código do player:** `src/tv-desktop` e `src/apps/tv`

## Arquitetura atual

O produto atual é exclusivamente o aplicativo Desktop. Não existe rota TV Web para administração ou reprodução.

1. `DesktopApp.tsx` valida a ativação local do dispositivo.
2. A ativação é feita por pendrive USB, com validação RSA e proteção local via DPAPI no Rust.
3. A configuração do dispositivo e o estado da programação ficam locais.
4. `DisplayShell` carrega `ScreenRenderer` e `TvDisplay`.
5. `ProgrammingContext` descobre e organiza os arquivos do Google Drive local.
6. O player reproduz vídeos e imagens localmente; a programação não depende de chamadas Supabase/API.

A pasta do Google Drive é escolhida no próprio aplicativo e permanece salva na configuração local do dispositivo. A estrutura de conteúdo usa pastas de fixos, cursos e informativos; cada curso pode ter sua própria vinheta.

## Limites de responsabilidade

- **Tauri:** ativação USB, configuração local, descoberta de mídia, programação e reprodução.
- **ReservaLab:** mantém integração compartilhada para consultar dispositivos do workspace e registrar eventos vinculados a reservas. Essa compatibilidade não transforma o player Tauri em cliente de conteúdo remoto.
- **Chamados:** `GET /api/tv/chamados/display` foi preservado temporariamente para o Chamados Dashboard. O helper `src/apps/tv/utils/apiBase.ts` também permanece porque esse consumidor usa `tvApi`; nenhum dos dois faz parte do boot ou da reprodução local do Tauri.

O serviço `src/apps/tv/services/supabase.ts` e os tipos compartilhados permanecem enquanto ReservaLab depender de `fetchWorkspaceDevices` e `reserveEventUpsert`. Não remover esses contratos por causa do nome histórico do diretório.

## O que não faz mais parte do produto atual

- Rota/administração TV Web e fluxo de display no navegador.
- Setup por login humano, código de ativação, provisionamento remoto, listagem remota de TVs e heartbeat.
- Avanço automático remoto da TV Station, backstop cron e reporte remoto de falha de faixa.
- Gestão web de YouTube/playlists, extração de calendários, fontes externas de eventos e galeria Cloudinary.
- Rotas administrativas de descrição/purge de dados da antiga TV Web.
- Dependência de Supabase/PostgREST/RPC/Realtime/Storage para ativar ou reproduzir mídia no Desktop.

Esses fluxos foram removidos ou estão sendo tratados como contratos legados separados. Migrations históricas e dados do Supabase não são apagados nesta limpeza.

## Documentação relacionada

| Documento | Conteúdo |
|---|---|
| [Visão geral canônica](../../modules/tv/overview.md) | Arquitetura atual, contratos compartilhados e histórico legado |
| [Referência da API](../../reference/api.md) | Endpoints ainda publicados, incluindo o contrato legado de Chamados |
| [Referência do banco](../../reference/database.md) | Tabelas históricas `tv_*` |
| [Operações de deploy](../../operations/deployment.md) | Workflows e agendamentos ativos |
