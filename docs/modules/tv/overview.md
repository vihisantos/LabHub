# TV — arquitetura atual e compatibilidade legada

> O LabHub TV atual é um player institucional Windows, distribuído como aplicativo Desktop Tauri. A antiga TV Web não faz parte do runtime atual.

## Runtime Tauri

O fluxo de inicialização e reprodução está separado do backend web:

- `src/tv-desktop/DesktopApp.tsx`: valida a autorização USB local e carrega a configuração do dispositivo.
- `src/tv-desktop/components/UsbAuthScreen.tsx` e `usbAuthApi.ts`: interface e contrato de ativação por pendrive.
- `src-tauri/src/usb_auth.rs`: validação RSA e proteção local via DPAPI.
- `src/tv-desktop/DisplayShell.tsx` e `ScreenRenderer.tsx`: shell do player.
- `src/apps/tv/pages/TvDisplay.tsx`: reprodução da programação local.
- `src/apps/tv/contexts/ProgrammingContext.tsx` e serviços locais: descoberta de arquivos, fila, rotação e estado local.

O player usa a pasta do Google Drive local escolhida no dispositivo. Ativação, configuração e programação são locais. Durante a reprodução, o Desktop não depende de Supabase/PostgREST/RPC/Realtime/Storage nem de endpoints `/api/tv/*` para buscar ou autorizar mídia.

## Conteúdo local

A programação organiza os arquivos locais em categorias como fixos, cursos e informativos. Conteúdos acadêmicos podem ter uma vinheta por curso. Relógio e clima são slides especiais da programação; vídeos e imagens são reproduzidos pelo player Tauri.

A pasta de sincronização é configurada no próprio aplicativo e salva localmente. O caminho de uma máquina não deve ser tratado como configuração global de todos os campi.

## Contratos compartilhados com ReservaLab

O diretório `src/apps/tv` ainda contém contratos usados fora do player:

- `src/apps/tv/services/supabase.ts` — ReservaLab utiliza `fetchWorkspaceDevices` e `reserveEventUpsert`.
- `src/apps/tv/types` — tipos compartilhados com essa integração.

Esses contratos permanecem até uma refatoração própria do ReservaLab. Não remover o serviço ou os tipos compartilhados apenas porque o diretório contém `tv` no nome.

A integração de ReservaLab com eventos/dispositivos é compatibilidade de negócio separada. O player local atual não usa eventos remotos como fonte de sua programação.

## Contrato legado de Chamados

`GET /api/tv/chamados/display` permanece temporariamente enquanto o consumidor do Chamados Dashboard é migrado. O helper `src/apps/tv/utils/apiBase.ts` também é compartilhado por esse consumidor e foi preservado. Nenhum dos dois participa do boot USB, da programação local ou da reprodução de mídia do Tauri. Sua remoção/renomeação exige migrar o consumidor antes.

## Fluxos remotos removidos na PR #644

- Setup por login humano e código de ativação.
- `/api/tv/activation/create`, `/api/tv/activation/redeem`.
- `/api/tv/devices/provision`, `/api/tv/devices`.
- Avanço remoto da TV Station, backstop cron e reporte remoto de falha.
- Endpoints de YouTube, extração de calendário, fonte externa Excel/SharePoint e exclusão de mídia Cloudinary da antiga TV Web.
- Rotas administrativas de descrição/purge de dados da TV Web.
- Hooks e componentes sem consumidores runtime da antiga interface Web.
- Workflow `.github/workflows/tv-auto-advance.yml`.

## Banco de dados e histórico

As tabelas, RPCs e migrations `tv_*` são mantidas como histórico e compatibilidade. Esta limpeza não apaga dados, não remove migrations históricas e não executa operações no Supabase. Qualquer limpeza de schema/dados precisa de inventário separado, revisão de dependências e autorização própria.

## Documentação relacionada

- [Índice do LabHub TV Desktop](../../apps/tv/README.md)
- [Arquitetura de backend](../../platform/architecture/backend.md)
- [Referência da API](../../reference/api.md)
- [Referência do banco](../../reference/database.md)
