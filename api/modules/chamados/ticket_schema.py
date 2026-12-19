"""Constantes e projeções de leitura do domínio Chamados."""

CHAMADOS_PRIORITIES = ('baixa', 'normal', 'alta', 'urgente')
CHAMADOS_STATUSES = (
    'aberto', 'a_caminho', 'em_atendimento', 'em_espera', 'resolvido', 'indeferido', 'fechado',
)

# ── Estados EM_ESPERA / INDEFERIDO (issue #367) ──────────────────────────────
# Estado próprio para cada um — nem RESOLVIDO nem ARQUIVADO:
#   · `em_espera`   — pausa do atendimento; SAI da fila operacional ativa
#                     (fora de `_CHAMADOS_ACTIVE_STATUSES`), permanece no
#                     histórico e é retomável (→ em_atendimento).
#   · `indeferido`  — estado FINAL próprio: sai da fila ativa, não arquiva,
#                     não conta como resolvido e não é retomável.
# Transições válidas (validadas no backend, fail-closed — issue #367 §6):
#   · → em_espera:    somente a partir de um estado ativo da fila.
#   · → indeferido:   somente a partir de um estado ativo da fila.
#   · em_espera → em_atendimento: retomada (única saída de em_espera).
#   · indeferido: NENHUMA transição de saída (estado final).
CHAMADOS_TRANSITIONS = {
    'em_espera': ('aberto', 'a_caminho', 'em_atendimento'),
    'indeferido': ('aberto', 'a_caminho', 'em_atendimento'),
}

# Catálogo PREDEFINIDO de motivos (issue #367). O cliente envia apenas o
# `reasonCode`; o rótulo (`reasonLabel`) é resolvido AQUI, no servidor — o
# texto livre nunca identifica o motivo. Persistido de forma estruturada:
# reasonCode + reasonLabel (+ reasonNote opcional) na linha do chamado e no
# evento de status do histórico.
CHAMADOS_INDEFERIMENTO_REASONS = {
    'OUT_OF_SCOPE': 'Fora do escopo de atendimento da TI',
    'DUPLICATE': 'Solicitação duplicada',
    'NOT_IT_REQUEST': 'Solicitação não caracteriza incidente/requisição de TI',
    'INSTITUTIONAL_RESOURCE': 'Equipamento ou recurso não pertence à instituição',
    'OTHER_DEPARTMENT': 'Solicitação deve ser realizada por outro setor',
    'INSUFFICIENT_INFORMATION': 'Informações insuficientes para atendimento',
    'OTHER': 'Outro motivo',
}
CHAMADOS_ESPERA_REASONS = {
    'WAITING_REQUESTER': 'Aguardando retorno do solicitante',
    'WAITING_EQUIPMENT': 'Aguardando equipamento/peça',
    'WAITING_VENDOR': 'Aguardando terceiro/fornecedor',
    'WAITING_AUTHORIZATION': 'Aguardando autorização',
    'WAITING_SCHEDULE': 'Aguardando agendamento',
    'OTHER': 'Outro motivo',
}
# Motivo é OBRIGATÓRIO para estes status (catálogo por status, um lugar só).
CHAMADOS_STATUS_REASONS = {
    'em_espera': CHAMADOS_ESPERA_REASONS,
    'indeferido': CHAMADOS_INDEFERIMENTO_REASONS,
}

# ── Projeção de leitura de chamado (allowlist explícita) ─────────────────────
# Havia `select=*` na lista e no detalhe, o que devolvia a linha INTEIRA. Dois
# campos dessa linha não são de apresentação e não têm consumidor em lugar
# nenhum do produto:
#
#   · `tracking_token_hash` — SHA-256 da credencial de acompanhamento do
#     professor. É segredo de autenticação, usado só para validar o token. A
#     criação e a consulta por token já o tratavam corretamente; a leitura
#     interna é que o vazava.
#   · `reportedByUserId` — UUID do solicitante autenticado. É identidade
#     INTERNA: o backend a usa para o escopo pessoal de `mine=true` (#331) e
#     para a via pessoal do detalhe (#339). O frontend não lê o campo em
#     runtime em lugar nenhum — as ocorrências em `src/` são comentários.
#
# Os demais campos têm consumidor comprovado (fila OU detalhe), e é por isso que
# a MESMA allowlist serve aos dois: a lista alimenta o cache local, de onde o
# `TicketDetail` também lê. Uma projeção mais estreita na lista faria a tela de
# detalhe abrir incompleta quando o chamado vier do cache.
CHAMADOS_TICKET_READ_COLS = (
    'id', 'workspace_id', 'roomId', 'roomName', 'assetId', 'assetSource',
    'assetName', 'assetPatrimony', 'problemCategory', 'problemArea',
    'problemDescription', 'status', 'priority', 'reportedBy', 'reportedByEmail',
    'assignedTo', 'assignedToUserId', 'ticketNumber', 'createdAt', 'updatedAt',
    'resolvedAt', 'archived', 'closedAt', 'closedBy', 'statusNote', 'photos',
    'feedbackRating', 'feedbackComment', 'feedbackAt',
    # Motivo estruturado de espera/indeferimento (issue #367).
    'reasonCode', 'reasonLabel', 'reasonNote',
)
CHAMADOS_TICKET_READ_SELECT = ','.join(CHAMADOS_TICKET_READ_COLS)
_CHAMADOS_TICKET_READ_SET = frozenset(CHAMADOS_TICKET_READ_COLS)

# Colunas que nunca podem sair de uma resposta, por nenhum caminho interno.
CHAMADOS_TICKET_INTERNAL_ONLY = ('tracking_token_hash', 'reportedByUserId')

# Projeção da timeline. Espelha a do endpoint público: o frontend declara
# `ticket_id`/`workspace_id` no tipo `TicketEvent` mas não os lê em runtime, e
# `workspace_id` é dado de escopo interno. reasonCode/reasonLabel saem para o
# histórico registrar o motivo estruturado da espera/indeferimento (#367).
CHAMADOS_EVENT_READ_SELECT = 'id,type,content,author,photo_urls,createdAt,reasonCode,reasonLabel'

# ── Tipos de evento visíveis ao SOLICITANTE do próprio chamado ───────────────
# `ticket_events.type` é `TEXT NOT NULL DEFAULT 'comentario'`, sem CHECK e sem
# enum (migration 000) — ou seja, a coluna aceita qualquer valor. Só três tipos
# são gravados hoje (todos via `_record_ticket_event`):
#
#   · `status`     — PATCH: `statusNote` do técnico ou o rótulo do status.
#   · `atribuicao` — claim: "{técnico} assumiu o chamado e está a caminho".
#   · `comentario` — POST /events: conversa, até 2 fotos.
#
# Os três são seguros para o solicitante porque não acrescentam nada ao que ele
# JÁ enxerga no detalhe: `status`/`statusNote`/`resolvedAt` e `assignedTo` estão
# na allowlist de leitura do #346, e o comentário é conversa — a docstring do
# próprio POST é "solicitante ou técnico".
#
# A allowlist é controle FAIL-CLOSED, não decoração: como `type` é texto livre,
# uma linha legada ou um tipo novo (ex.: um diagnóstico interno gravado no
# futuro) NÃO pode vazar só porque o `select=` pediu a linha. Unknown = não sai.
#
# tightened aqui se a decisão de produto mudar: é esta tupla, um lugar só.
CHAMADOS_REQUESTER_EVENT_TYPES = ('comentario', 'status', 'atribuicao')
_CHAMADOS_REQUESTER_EVENT_TYPE_SET = frozenset(CHAMADOS_REQUESTER_EVENT_TYPES)

# Filtro PostgREST equivalente, para a Via pessoal não BUSCAR no banco o que
# não vai devolver. Camada 2 é o `if` na montagem do evento.
_CHAMADOS_REQUESTER_EVENT_TYPE_FILTER = (
    'in.(' + ','.join(CHAMADOS_REQUESTER_EVENT_TYPES) + ')'
)


def _project_internal_ticket(row):
    """Aplica a allowlist de leitura a uma linha vinda do banco.

    Usado nos caminhos que PEDEM a representação completa ao Postgres
    (`Prefer: return=representation`): criação, PATCH e claim. Nesses casos o
    `select=` não se aplica, então o filtro acontece aqui — a linha crua nunca é
    devolvida ao cliente.
    """
    if not isinstance(row, dict):
        return row
    return {k: v for k, v in row.items() if k in _CHAMADOS_TICKET_READ_SET}


def _parse_content_range_total(content_range):
    """Extrai o total de registros do header `Content-Range` do PostgREST.

    Formato: `start-end/total`, ex.: `0-19/125`. Devolve `None` quando o
    header está ausente/malformado (página então depende de `hasMore`).
    """
    if not content_range:
        return None
    try:
        return int(str(content_range).split('/')[-1])
    except (TypeError, ValueError, IndexError):
        return None

CHAMADOS_STATUS_LABELS = {
    'aberto': 'Aguardando técnico',
    'a_caminho': 'Técnico a caminho',
    'em_atendimento': 'Atendendo agora',
    'em_espera': 'Em espera',
    'resolvido': 'Chamado resolvido',
    'indeferido': 'Chamado indeferido',
    'fechado': 'Chamado concluído',
}

CHAMADOS_SUBS_PER_TICKET = 10
