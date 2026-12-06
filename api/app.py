import sys, os, re, secrets, hashlib, json, socket, ipaddress, time, functools, math, hmac, base64, uuid
from datetime import datetime, timedelta, timezone, date
from io import BytesIO
from urllib.parse import urlparse, parse_qs, quote, urljoin, unquote

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'src', 'apps', 'reservalab', 'api')))
from app import (
    app,
    _SUPABASE_URL,
    _SUPABASE_SERVICE_KEY,
    _supabase_headers,
    _target_subs,
    _push_notify_subs_dedup,
    _MODULE_PUSH_ACTIONS,
    _queue_push_event,
    _internal_push_check,
    _parse_spreadsheet,
    _check_pending_users,
    push_notify,
    _push_outcome,
    PUSH_ACCEPTED,
    PUSH_REJECTED,
    PUSH_UNKNOWN,
    redis,
    logger,
    _is_safe_url,
    # #193: helpers genéricos de fetch externo endurecido (SSRF), compartilhados
    # com o módulo legado deste arquivo. A dependência fica na direção que já
    # existia (api → reservalab); o inverso criaria import circular.
    _ext_validate_source_url,
    _ext_fetch_source_bytes,
    _cache_path,
    _REJECTABLE_STATUS,
    _REJECTED_STATUS,
    _REJECT_BAN_DURATION,
    _auth_admin_ban,
    _profiles_patch,
    _log_rejection_audit,
)
from core.security.auth import (
    require_auth,
    require_module as require_module_auth,
    require_cron,
    require_admin,
    require_workspace,
    _verify_jwt,
    _get_token_from_request,
    _get_user_profile,
    _get_user_workspace_ids,
    _get_workspace,
    _user_in_workspace,
    _is_module_enabled,
    _forbidden,
)
from core.security.rbac import (
    require_action as require_action_rbac,
    rbac_can as rbac_two_can,
    record_rbac_audit as rbac_record_audit,
)
import pg_store
from notification_periodic import due_inventory_check, run_inventory_check
from core.notifications.queue import NotificationQueue
from core.notifications.dispatcher import publish_pending, process_pending
from notification_tick import (
    TICK_PATH as _QSTASH_TICK_PATH,
    PERIODIC_BODY as _QSTASH_PERIODIC_BODY,
    tick_destination as _qstash_tick_destination,
    periodic_producers_enabled as _periodic_producers_enabled,
    verify_signed_tick as _verify_qstash_tick,
    request_tick_for_created_ticket as _request_tick_for_created_ticket,
    request_tick_for_chamados_event as _request_tick_for_chamados_event,
    PHOTO_PURGE_PATH as _QSTASH_PHOTO_PURGE_PATH,
    PHOTO_PURGE_BODY as _QSTASH_PHOTO_PURGE_BODY,
    photo_purge_destination as _qstash_photo_purge_destination,
    verify_signed_photo_purge as _verify_qstash_photo_purge,
)
from modules.chamados.workflow import (schedule as _schedule_chamado_workflow,
                                       register as _register_chamado_workflow,
                                       parse_payload as _parse_workflow_payload,
                                       current_job as _chamados_workflow_current_job,
                                       drain_pending as _drain_chamado_workflow_outbox)


def _enqueue_push_event(event_id, payload):
    """Persiste evento Push no outbox operacional compartilhado."""
    if not isinstance(payload, dict):
        logger.error("[notifications] payload inválido; evento não enfileirado: %s", event_id)
        return False
    try:
        status = _queue_push_event(
            event_id,
            payload.get('title'),
            payload.get('body'),
            module=payload.get('module'),
            workspace_id=payload.get('workspace_id'),
            user_id=payload.get('target_user_id'),
            role=payload.get('target_role'),
            min_level=payload.get('min_level'),
            target_super_admin=payload.get('target_super_admin'),
            url=payload.get('action_url') or '/',
            ttl=payload.get('ttl', 86400),
            context=payload.get('context'),
            actions=payload.get('actions'),
            exclude_user_id=payload.get('exclude_user_id'),
        )
        if (status == 'queued'
                and payload.get('module') == 'chamados'
                and payload.get('context') != 'chamados-created'):
            # Status, claim e atribuição não devem aguardar o próximo tick
            # de 5 min. Falha no wake-up não desfaz a outbox durável; o
            # schedule assinado faz a recuperação posterior.
            if not _request_tick_for_chamados_event(str(event_id)):
                if os.environ.get('VERCEL_ENV') == 'production':
                    logger.warning('[notifications] wake-up QStash indisponível; fallback pelo schedule')
        return status in ('queued', 'duplicate')
    except Exception as exc:
        logger.exception("[notifications] falha ao persistir evento %s: %s", event_id, exc)
        return False

def _chamados_event_id(event_type, ticket, discriminator=""):
    ticket_id = str(ticket.get("id") or "").strip()
    revision = (
        ticket.get("updatedAt") or ticket.get("updated_at")
        or ticket.get("updated_at_iso") or ticket.get("statusUpdatedAt")
        or discriminator or json.dumps(
            {k: ticket.get(k) for k in ("status", "assignedToUserId", "statusNote")},
            sort_keys=True, ensure_ascii=False,
        )
    )
    material = f"chamados:{event_type}:{ticket_id}:{revision}:{discriminator}"
    return "chamados:" + hashlib.sha256(material.encode("utf-8")).hexdigest()


# O motor de lembretes e as inscrições por chamado usam PostgreSQL (Supabase).
# O `redis` legado continua existindo apenas para rate-limit/cache antigos.
reminder_store = pg_store.reminder_store
push_store = pg_store.push_store


class _LegacyChamadoSubsStore:
    """Adapter para fakes/implantações que ainda expõem apenas SMEMBERS/SADD.

    Mantém a compatibilidade com testes e clients antigos sem reintroduzir
    acesso direto a Redis no caminho de produção: quando `redis` é None, o
    store PostgreSQL é usado.
    """

    def __init__(self, client):
        self._client = client

    def chamado_subs_list(self, ticket_id):
        subs = []
        for raw in self._client.smembers(f'push:chamado:{ticket_id}'):
            try:
                subs.append(json.loads(raw) if isinstance(raw, str) else raw)
            except Exception:
                continue
        return subs

    def chamado_subs_save(self, ticket_id, subs):
        key = f'push:chamado:{ticket_id}'
        self._client.delete(key)
        for sub in subs[:CHAMADOS_SUBS_PER_TICKET]:
            self._client.sadd(key, json.dumps(sub, ensure_ascii=False))

    def chamado_subs_expire(self, ticket_id, seconds):
        return self._client.expire(f'push:chamado:{ticket_id}', seconds)


def _active_reminder_store():
    """Store efetivo de lembretes (fake compatível ou PostgreSQL)."""
    if redis is not None and hasattr(redis, 'reminder_acquire'):
        return redis
    return reminder_store


def _active_push_store():
    """Store efetivo de inscrições por chamado (fake, adapter ou PostgreSQL)."""
    if redis is not None:
        if hasattr(redis, 'chamado_subs_list'):
            return redis
        if hasattr(redis, 'smembers'):
            return _LegacyChamadoSubsStore(redis)
    return push_store


def _reminder_store_available():
    """Fail-closed quando não há store de lembretes utilizável."""
    store = _active_reminder_store()
    if store is None:
        return False
    if store is reminder_store:
        try:
            return bool(pg_store.is_configured())
        except Exception:
            return False
    return True


def _push_store_available():
    """Fail-closed quando não há store de inscrições utilizável.

    Fakes injetados nos testes são stores válidos; em produção o store efetivo
    é o PostgreSQL, que exige configuração explícita.
    """
    store = _active_push_store()
    if store is None:
        return False
    if store is push_store:
        try:
            return bool(pg_store.is_configured())
        except Exception:
            return False
    return True


def _route_once(rule, **options):
    """Registro idempotente de rotas: este arquivo é carregado pelos testes via
    importlib.exec_module sobre o mesmo objeto `app` (singleton do ReservaLab,
    issue #413). Sem isso, re-executar o arquivo levantaria AssertionError ao
    re-registrar endpoints já existentes no Flask.

    Fail-loud preservado: se o MESMO endpoint aparecer em uma rota DIFERENTE
    (colisão real, ex. erro de copy-paste), levanta AssertionError — o mesmo
    comportamento do `@app.route` padrão. Só é tolerada a re-execução com a
    MESMA rota e endpoint.
    """
    def decorator(f):
        endpoint = options.pop('endpoint', None) or getattr(f, '__name__', 'route')
        if endpoint in app.view_functions:
            same_rule = any(
                r.endpoint == endpoint and r.rule == rule
                for r in app.url_map.iter_rules()
            )
            if same_rule:
                return f
            raise AssertionError(
                f'colisão de endpoint: {endpoint!r} já registrado em rota '
                f'diferente (tentando registrar {rule!r})'
            )
        app.add_url_rule(rule, endpoint=endpoint, view_func=f, **options)
        return f
    return decorator

import requests
from collections import defaultdict
from flask import jsonify, request, g
from openpyxl import load_workbook


# ── Rate limiting (distribuído via Upstash Redis; fallback em memória) ──
_rate_limit_store: dict[str, list[float]] = defaultdict(list)  # fallback apenas
RATE_LIMIT_WINDOW = 3600  # 1 hora em segundos
RATE_LIMIT_MAX_REQUESTS = 20  # máximo de chamados por IP por hora

_RATE_LIMIT_LUA = (
    "local c = redis.call('INCR', KEYS[1]); "
    "if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]); end; "
    "if c > tonumber(ARGV[1]) then return 0; end; return 1;"
)


def _check_rate_limit(key: str, max_requests: int | None = None,
                      window_seconds: int | None = None) -> bool:
    """Rate limit atômico por chave, com janela e limite por chamada."""
    limit = RATE_LIMIT_MAX_REQUESTS if max_requests is None else max_requests
    window = RATE_LIMIT_WINDOW if window_seconds is None else window_seconds
    full_key = "rate_limit:" + str(key)

    try:
        if redis is not None:
            eval_fn = getattr(redis, "eval", None)
            if callable(eval_fn):
                try:
                    result = eval_fn(_RATE_LIMIT_LUA, [full_key], [str(limit), str(window)])
                    return bool(int(result))
                except Exception as exc:
                    logger.warning("Rate limit via Redis eval indisponível, fallback INCR: %s", exc)
            count = redis.incr(full_key)
            # Se uma requisição anterior caiu entre INCR e EXPIRE (queda de
            # processo), a chave fica sem TTL (-1) e bloquearia a chave para
            # sempre; reaplica o TTL.
            if int(count) == 1 or redis.ttl(full_key) == -1:
                redis.expire(full_key, window)
            return int(count) <= int(limit)
    except Exception as exc:
        logger.warning("Rate limit via Redis indisponível, fallback em memória: %s", exc)

    now = datetime.now(timezone.utc).timestamp()
    window_start = now - window
    _rate_limit_store[key] = [t for t in _rate_limit_store.get(key, []) if t > window_start]
    if len(_rate_limit_store[key]) >= limit:
        return False
    _rate_limit_store[key].append(now)
    return True


def _require_action_in_handler(action, scope='workspace', resource_type=None, resource_id=None):
    """In-handler RBAC enforcement para rotas cujo workspace só é conhecido após
    resolver o recurso (ex.: Chamados `<id>`).

    O contratante DEVE resolver o workspace real do recurso e setar `g.workspace_id`
    ANTES de chamar (para scope != 'global'). Nunca confiar em workspace fornecido
    pelo cliente. RBAC 2.0 é a autoridade única (ON-only); fail-closed; NUNCA
    transforma erro em allow. Retorna None se permitido ou uma resposta Flask (403)
    se negado.
    """
    user = getattr(g, 'user', None)
    if not user:
        return _forbidden('Permissão insuficiente')
    scope_normalized = str(scope or 'workspace').strip()
    workspace_id = None if scope_normalized == 'global' else getattr(g, 'workspace_id', None)
    result = rbac_two_can(user, workspace_id, action, scope_normalized)
    rbac_record_audit(
        actor_id=user.get('id'),
        actor_is_super=user.get('is_super_admin'),
        action=action,
        workspace_id=workspace_id,
        scope=scope_normalized,
        effect='allow' if result else 'deny',
        outcome='success' if result else 'denied',
        resource_type=resource_type,
        resource_id=resource_id,
    )
    if not result:
        return _forbidden('Permissão insuficiente')
    return None


# ── Ownership de atendimento (regra de negócio, válida sempre) ───────────────
#
# Estas regras implementam o fluxo operacional definitivo de Chamados e valem
# SEMPRE (a regra de ownership é de negócio e nunca é desativada):
#
#   - Técnico comum NÃO pode atribuir/reatribuir responsável (nem escolher outro).
#   - Técnico comum só pode COMEÇAR ATENDIMENTO em chamado SEM responsável.
#   - Depois de atribuído a X, os demais técnicos não podem operar (comentar,
#     mudar status, editar, assumir); apenas o responsável, o assigner e o
#     super admin podem.
#
# Exceções ESTRITAS ao ownership (P3 #371 — continuidade do atendimento):
#   - RETOMADA de `em_espera` (→ `em_atendimento`): any técnico autenticado com
#     membership ativa + Action `ticket.status` E `ticket.claim` no workspace
#     pode retomar um chamado em espera MESMO atribuído a outro técnico — a fila
#     não pode ficar travada pela disponibilidade do responsável anterior. É a
#     ÚNICA transição que se comporta assim (rota dedicada `chamados_resume`); o
#     ownership segue valendo para todas as demais operações e rotas. A
#     retomada torna o ator o NOVO responsável, então ele precisa poder ATENDER
#     (`ticket.claim` — migration 038); cargos de gestão/visualização não viram
#     responsáveis por esta via.
#   - TRANSFERÊNCIA (rota dedicada `chamados_transfer`): o responsável ATUAL do
#     chamado em atendimento ativo (`a_caminho`/`em_atendimento`) pode transferir
#     o próprio atendimento a outro técnico ATIVO e ELEGÍVEL (Action
#     `ticket.claim`) do mesmo workspace, e o assigner (Action `ticket.assign`)
#     também. Isso NÃO concede `ticket.assign` ao técnico comum: transferência
#     de chamado que não é o seu segue exigindo o assigner.
#
# "Elegível para atender" é decidido pela RBAC 2.0 (autoridade única): quem tem
# a Action `ticket.claim` no workspace DO CHAMADO (ou é super admin). Assim,
# perfil suspenso, visualizador ou cargo que apenas gerencia não pode receber o
# atendimento — nem por transferência nem por retomada.
#
# "Quem é o assigner" é decidido pela RBAC 2.0 (autoridade única):
#   - quem tem a Action `ticket.assign` no workspace (role/override) ou é
#     super admin (bypass global).
# O "tech comum" é qualquer membro que não seja assigner nem super admin.



def _is_assigner(user, workspace_id):
    """Pode atribuir/reatribuir responsável de chamados no workspace?

    RBAC 2.0 ON-only: super admin ⇒ bypass; senão requer a Action
    `ticket.assign` (scope workspace) na membership ativa.
    """
    if not user:
        return False
    if user.get('is_super_admin'):
        return True
    return bool(rbac_two_can(user, workspace_id, 'ticket.assign', 'workspace'))


def _ticket_owner(ticket):
    """Id do usuário que detém o atendimento (string vazia ⇒ sem responsável)."""
    return str(ticket.get('assignedToUserId') or '').strip()


def _can_operate_ticket(actor, ticket, workspace_id):
    """Ownership: o ator pode executar operações operacionais no chamado?

    Retorna True quando o chamado não tem responsável, ou o ator é o
    responsável, ou é um assigner (líder/admin/super). O check de assigner só
    é consultado quando o chamado tem responsável de outro — evita custo RBAC
    desnecessário quando ainda não há dono.
    """
    if not actor:
        return False
    if actor.get('is_super_admin'):
        return True
    owner = _ticket_owner(ticket)
    if not owner:
        return True
    if str(actor.get('id') or '') == owner:
        return True
    return _is_assigner(actor, workspace_id)


def _enforce_ownership(actor, ticket, workspace_id, resource_id):
    """Retorna resposta Flask (403) se o ator não pode operar o chamado, senão None."""
    if _can_operate_ticket(actor, ticket, workspace_id):
        return None
    return _forbidden('Este chamado está sendo atendido por outro técnico')


def _eligible_to_attend(profile_id, workspace_id, is_super_admin=False):
    """O perfil pode ATENDER chamados neste workspace (RBAC 2.0)?

    Regra derivada do fluxo operacional de Chamados (migration 038,
    ``ticket_claim_ownership.sql``): "começar atendimento / assumir o chamado
    para si" é a Action ``ticket.claim`` (scope ``workspace``). Ela é o que
    distingue quem ATENDE de quem apenas gerencia (assigner/coordenação) ou só
    visualiza. Super admin tem bypass global (mesma 1ª regra do motor `rbac_can`).

    Fail-closed: contexto ausente ou erro de resolução ⇒ False.
    """
    if not profile_id or not workspace_id:
        return False
    return bool(rbac_two_can(
        {'id': profile_id, 'is_super_admin': bool(is_super_admin)},
        workspace_id,
        'ticket.claim',
        'workspace',
    ))


def _resolve_assignee_profile(assignee_id, workspace_id):
    """Valida destinatário de atribuição/transferência como membro ATIVO do
    workspace, com PERFIL ATIVO e ELEGÍVEL para atender chamados, e devolve o
    nome canônico do perfil validado.

    Retorna `(nome, None, 0)` em sucesso, `(None, resposta_flask, status)` em
    falha. Espelha o hardening de reatribuição do PATCH (P2 #371): o
    destinatário precisa ser membro ATIVO do workspace DO CHAMADO (nunca o
    workspace ativo do assigner) e o nome gravado é o canônico do PERFIL do ID
    validado — a identidade é o ID, nunca o nome vindo do cliente.

    Além da membership ativa (P2), a P3 (#371) exige que o destinatário seja
    LEGITIMAMENTE apto a atender o chamado: perfil com ``status='active'`` no
    momento da operação e a Action ``ticket.claim`` no workspace do chamado
    (RBAC 2.0 — migration 038). Sem isso, perfil suspenso/removido,
    visualizador ou cargo de gestão (que não atende) não pode receber o
    atendimento — a lista do frontend NÃO é a autoridade.
    """
    if not assignee_id:
        return '', None, 0
    try:
        check = requests.get(
            f'{_SUPABASE_URL}/rest/v1/memberships'
            f'?profile_id=eq.{quote(assignee_id)}'
            f'&workspace_id=eq.{quote(workspace_id)}'
            f'&status=eq.active'
            f'&select=id',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not check.ok or not (check.json() or []):
            return None, jsonify({
                'error': 'Técnico não pertence ao workspace deste chamado'
            }), 400
        profile_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles'
            f'?id=eq.{quote(assignee_id)}'
            f'&select=name,status,is_super_admin',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not profile_resp.ok or not (profile_resp.json() or []):
            return None, jsonify({'error': 'Não foi possível validar o responsável'}), 502
        profile = (profile_resp.json() or [{}])[0]
        if str(profile.get('status') or '').strip() != 'active':
            return None, jsonify({
                'error': 'Responsável não está ativo'
            }), 400
        if not _eligible_to_attend(
            assignee_id, workspace_id, profile.get('is_super_admin')
        ):
            return None, jsonify({
                'error': 'Responsável não pode atender chamados neste workspace'
            }), 400
        canonical = str(profile.get('name') or '').strip()
        return canonical, None, 0
    except Exception as exc:
        logger.error('Hardening assignee membership check failed: %s', exc)
        return None, jsonify({'error': 'Não foi possível validar o responsável'}), 502


# ── Tracking token público (acesso limitado do professor a um chamado) ──
#
# O professor NÃO tem conta autenticada. Cada chamado gera um token
# criptograficamente aleatório cujo hash SHA-256 fica no banco. O token dá
# acesso SOMENTE ao chamado associado — nunca ao workspace nem a APIs internas.
#
# Rate limiting separado (por IP + hash de token) para os endpoints públicos,
# para mitigar enumeração e abuso. In-memory — adequado a single-worker;
# em multi-worker o Redis seria a evolução natural (já disponível p/ push).

_TRACKING_RATE_STORE: dict[str, list[float]] = defaultdict(list)
TRACKING_RATE_WINDOW = 60             # 60 segundos
TRACKING_RATE_MAX = 30                # 30 requisições por janela por chave (IP/hash)


def _check_tracking_rate_limit(key: str) -> bool:
    """Rate limit específico para endpoints públicos do tracking token."""
    now = datetime.now(timezone.utc).timestamp()
    window_start = now - TRACKING_RATE_WINDOW
    _TRACKING_RATE_STORE[key] = [t for t in _TRACKING_RATE_STORE[key] if t > window_start]
    if len(_TRACKING_RATE_STORE[key]) >= TRACKING_RATE_MAX:
        return False
    _TRACKING_RATE_STORE[key].append(now)
    return True


def require_tracking_token(f):
    """Decorator: valida o tracking token do chamado público.

    O token é lido de:
      - rota ``/api/public/chamados/<tracking_token>`` (view_args)
      - header ``X-Tracking-Token``

    NÃO aceita token por query string (evita vazar segredo em URL/histórico).
    Calcula o hash SHA-256, consulta o chamado pelo hash e expõe SOMENTE
    ``g.tracking_ticket`` (id, workspace_id, status) — escopo mínimo.
    Rejeita com 403 se ausente ou inválido (sem distinguir motivos).
    """
    @functools.wraps(f)
    def wrapper(*args, **kwargs):
        token = (
            request.headers.get('X-Tracking-Token')
            or request.view_args.get('tracking_token')
        )
        if not token:
            return _forbidden('Tracking token inválido')

        token_hash = hashlib.sha256(token.encode('utf-8')).hexdigest()

        client_ip = _get_client_ip()
        rate_key = f'{client_ip}:{token_hash}'
        if not _check_tracking_rate_limit(rate_key):
            return jsonify({'error': 'Muitas requisições. Tente novamente mais tarde.'}), 429

        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?tracking_token_hash=eq.{quote(token_hash)}'
            f'&select=id,workspace_id,status',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not resp.ok or not resp.json():
            return _forbidden('Tracking token inválido')

        g.tracking_ticket = resp.json()[0]
        return f(*args, **kwargs)
    return wrapper


def _get_client_ip() -> str:
    """Resolve o IP do cliente com base nos headers da plataforma Vercel.

    Não confia em ``x-vercel-id`` (forjável). A Vercel sobrescreve
    ``x-real-ip`` / ``x-vercel-forwarded-for``; ``X-Forwarded-For`` é último
    recurso (usa o IP mais à direita, adicionado pelo proxy, nunca o primeiro).
    Valores inválidos viram ``unknown``.
    """
    candidates = []

    real_ip = request.headers.get('x-real-ip', '').strip()
    if real_ip:
        candidates.append(real_ip)

    vercel_forwarded = request.headers.get('x-vercel-forwarded-for', '').strip()
    if vercel_forwarded:
        parts = [p.strip() for p in vercel_forwarded.split(',') if p.strip()]
        if parts:
            candidates.append(parts[-1])

    forwarded = request.headers.get('X-Forwarded-For', '').strip()
    if forwarded:
        parts = [p.strip() for p in forwarded.split(',') if p.strip()]
        # Ignora XFF com um único IP (forjável pelo cliente); só confia quando
        # o proxy adicionou pelo menos mais um IP à cadeia (IP real fica à direita).
        if len(parts) > 1:
            candidates.append(parts[-1])

    remote = (request.remote_addr or '').strip()
    if remote:
        candidates.append(remote)

    for candidate in candidates:
        try:
            return str(ipaddress.ip_address(candidate))
        except ValueError:
            continue
    return 'unknown'


# ── Limites de tamanho de texto ──
MAX_FIELD_LENGTHS = {
    'workspace_id': 50,
    'roomName': 100,
    'reportedBy': 100,
    'reportedByEmail': 150,
    'problemCategory': 100,
    'problemArea': 20,
    'problemDescription': 2000,
    'assignedTo': 100,
    'assignedToUserId': 50,
    'statusNote': 1000,
    'author': 100,
    'content': 2000,
}


def _validate_field_length(key: str, value: str) -> str | None:
    """Valida o comprimento de um campo. Retorna mensagem de erro ou None."""
    max_len = MAX_FIELD_LENGTHS.get(key)
    if max_len and len(value) > max_len:
        return f'Campo {key} muito longo (máximo {max_len} caracteres)'
    return None


# ── Cloudinary (helpers compartilhados) ──

def _cloudinary_public_id(image_url: str) -> str | None:
    """Extrai o public_id de uma URL do Cloudinary (folder/public_id.sem_ext).

    Usa apenas operações de string (sem regex) para evitar ReDoS com URLs
    controladas pelo usuário.
    """
    cloud_name = os.environ.get('VITE_CLOUDINARY_CLOUD_NAME') or os.environ.get('CLOUDINARY_CLOUD_NAME', '')
    prefix = f'https://res.cloudinary.com/{cloud_name}/image/upload/'
    if not cloud_name or not isinstance(image_url, str) or not image_url.startswith(prefix):
        return None
    raw = image_url[len(prefix):]
    # Remove o prefixo de versão opcional (ex.: v1234567890/)
    slash = raw.find('/')
    if raw[:1] == 'v' and slash > 0 and raw[1:slash].isdigit():
        raw = raw[slash + 1:]
    # Remove query string e fragmento
    raw = raw.split('?', 1)[0].split('#', 1)[0]
    # Remove a extensão de imagem
    for ext in ('.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.pdf', '.heic', '.heif', '.avif', '.bmp', '.tif', '.tiff', '.ico'):
        if raw.lower().endswith(ext):
            raw = raw[:-len(ext)]
            break
    return raw or None


def _cloudinary_destroy(image_url: str) -> bool:
    """Apaga uma imagem do Cloudinary pelo secure_url. Retorna True se o destroy foi aceito."""
    public_id = _cloudinary_public_id(image_url)
    if not public_id:
        return False
    cloud_name = os.environ.get('VITE_CLOUDINARY_CLOUD_NAME') or os.environ.get('CLOUDINARY_CLOUD_NAME', '')
    api_key = os.environ.get('CLOUDINARY_API_KEY', '')
    api_secret = os.environ.get('CLOUDINARY_API_SECRET', '')
    if not cloud_name or not api_key or not api_secret:
        return False
    # Upload API destroy requires signed parameters, not Admin API Basic auth.
    fields = {'public_id': public_id, 'invalidate': 'true', 'timestamp': str(int(time.time()))}
    signed = '&'.join(f'{key}={fields[key]}' for key in sorted(fields))
    signature = hashlib.sha256((signed + api_secret).encode()).hexdigest()
    destroy_url = f'https://api.cloudinary.com/v1_1/{cloud_name}/image/destroy'
    try:
        resp = requests.post(
            destroy_url,
            data={**fields, 'api_key': api_key, 'signature': signature},
            timeout=10,
        )
        if not resp.ok:
            logger.warning('[cloudinary] destroy HTTP %s', resp.status_code)
            return False
        # A successful previous delete followed by a failed DB patch is retryable.
        return resp.json().get('result') in ('ok', 'not found')
    except Exception:
        logger.warning('[cloudinary] destroy unavailable')
        return False


def _is_valid_photo(value: str) -> bool:
    """Aceita base64 (fallback) ou URL do Cloudinary. Rejeita URLs arbitrárias."""
    value = (value or '').strip()
    if not value:
        return True
    if value.startswith('data:image/'):
        return True
    cloud_name = os.environ.get('VITE_CLOUDINARY_CLOUD_NAME') or os.environ.get('CLOUDINARY_CLOUD_NAME', '')
    if cloud_name and value.startswith(f'https://res.cloudinary.com/{cloud_name}/image/upload/'):
        return True
    return False


# ── TV: YouTube API ──

def iso_duration_to_seconds(duration: str) -> int:
    if not duration or not isinstance(duration, str) or len(duration) > 20:
        return 0
    duration = duration.upper()
    if not duration.startswith('PT'):
        return 0
    total = 0
    remaining = duration[2:]
    for suffix, multiplier in (('H', 3600), ('M', 60), ('S', 1)):
        if suffix in remaining:
            idx = remaining.index(suffix)
            num = remaining[:idx]
            if num.isdigit() and num:
                total += int(num) * multiplier
            remaining = remaining[idx + 1:]
    return total


def parse_youtube_url(url: str) -> dict | None:
    try:
        u = urlparse(url)
        host = u.hostname.replace('www.', '') if u.hostname else ''
        qs = parse_qs(u.query)

        if host in ('youtube.com', 'm.youtube.com'):
            playlist_id = qs.get('list', [None])[0]
            video_id = qs.get('v', [None])[0]
            if playlist_id and video_id:
                return {'type': 'playlist', 'videoId': video_id, 'playlistId': playlist_id}
            elif playlist_id:
                return {'type': 'playlist', 'playlistId': playlist_id}
            elif video_id:
                return {'type': 'video', 'videoId': video_id}
        elif host == 'youtu.be':
            video_id = u.path.lstrip('/').split('/')[0]
            if video_id:
                return {'type': 'video', 'videoId': video_id}
    except Exception:
        pass
    return None


@_route_once('/api/tv/youtube/fetch', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
def tv_youtube_fetch():
    try:
        data = request.get_json()
        url = (data or {}).get('url', '')
        if not url:
            return jsonify({'error': 'URL é obrigatória'}), 400

        parsed = parse_youtube_url(url)
        if not parsed:
            return jsonify({'error': 'URL do YouTube inválida'}), 400

        api_key = os.environ.get('YOUTUBE_API_KEY')
        if not api_key:
            return jsonify({'error': 'YouTube API key não configurada'}), 500

        tracks = []

        if parsed['type'] == 'playlist':
            playlist_id = parsed['playlistId']
            pl_url = (
                f'https://www.googleapis.com/youtube/v3/playlistItems'
                f'?part=snippet,contentDetails&playlistId={playlist_id}'
                f'&maxResults=50&key={api_key}'
            )
            resp = requests.get(pl_url, timeout=15)
            if not resp.ok:
                return jsonify({'error': f'Erro YouTube API: {resp.status_code}'}), 502
            pl_data = resp.json()

            items = pl_data.get('items', [])
            video_ids = [
                item['contentDetails']['videoId']
                for item in items if 'contentDetails' in item
            ]

            if not video_ids:
                return jsonify({'tracks': []})

            vid_url = (
                f'https://www.googleapis.com/youtube/v3/videos'
                f'?part=snippet,contentDetails&id={",".join(video_ids)}&key={api_key}'
            )
            vresp = requests.get(vid_url, timeout=15)
            if vresp.ok:
                vdata = vresp.json()
                vid_map = {}
                for vitem in vdata.get('items', []):
                    vid = vitem.get('id', '')
                    title = vitem.get('snippet', {}).get('title', 'Sem título')
                    dur = iso_duration_to_seconds(
                        vitem.get('contentDetails', {}).get('duration', '')
                    )
                    vid_map[vid] = {'title': title, 'duration': dur}

                for vid in video_ids:
                    info = vid_map.get(vid, {'title': 'Sem título', 'duration': 0})
                    tracks.append({
                        'videoId': vid,
                        'title': info['title'],
                        'duration': info['duration'],
                    })
            else:
                for vid in video_ids:
                    tracks.append({'videoId': vid, 'title': 'Carregando...', 'duration': 0})
        else:
            video_id = parsed['videoId']
            vid_url = (
                f'https://www.googleapis.com/youtube/v3/videos'
                f'?part=snippet,contentDetails&id={video_id}&key={api_key}'
            )
            resp = requests.get(vid_url, timeout=15)
            if not resp.ok:
                return jsonify({'error': f'Erro YouTube API: {resp.status_code}'}), 502
            vdata = resp.json()
            items = vdata.get('items', [])
            if items:
                item = items[0]
                tracks.append({
                    'videoId': video_id,
                    'title': item.get('snippet', {}).get('title', 'Sem título'),
                    'duration': iso_duration_to_seconds(
                        item.get('contentDetails', {}).get('duration', '')
                    ),
                })

        return jsonify({'tracks': tracks})

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/youtube/search', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
def tv_youtube_search():
    """Busca músicas no YouTube por nome (sem precisar colar URL)."""
    try:
        data = request.get_json() or {}
        q = str(data.get('q', '')).strip()
        if not q:
            return jsonify({'error': 'Informe o nome da música'}), 400
        max_results = max(1, min(int(data.get('maxResults', 8)), 20))

        api_key = os.environ.get('YOUTUBE_API_KEY')
        if not api_key:
            return jsonify({'error': 'YouTube API key não configurada'}), 500

        url = (
            'https://www.googleapis.com/youtube/v3/search'
            f'?part=snippet&type=video&videoCategoryId=10'
            f'&q={quote(q)}&maxResults={max_results}&key={api_key}'
        )
        resp = requests.get(url, timeout=15)
        if not resp.ok:
            return jsonify({'error': f'Erro YouTube API: {resp.status_code}'}), 502
        data_resp = resp.json()

        results = []
        for item in data_resp.get('items', []):
            snippet = item.get('snippet', {})
            video_id = item.get('id', {}).get('videoId', '')
            if not video_id:
                continue
            thumbnails = snippet.get('thumbnails', {})
            thumb = thumbnails.get('medium') or thumbnails.get('default') or {}
            results.append({
                'videoId': video_id,
                'title': snippet.get('title', 'Sem título'),
                'channel': snippet.get('channelTitle', ''),
                'thumbnail': thumb.get('url', ''),
            })

        return jsonify({'results': results})

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/calendar/extract', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
def tv_calendar_extract():
    try:
        data = request.get_json() or {}
        pdf_url = data.get('url', '')
        semester_code = data.get('semester_code', '26/2')
        end_date_str = data.get('end_date', '2026-12-18')

        if not pdf_url or not isinstance(pdf_url, str):
            return jsonify({'error': 'URL do PDF é obrigatória'}), 400

        # Proteção SSRF em profundidade: HTTPS only + DNS validando todos os IPs
        # resolvidos + revalidação em cada redirect (allow_redirects=False).
        if not _tv_validate_source_url(pdf_url):
            return jsonify({'error': 'URL inválida ou não permitida (proteção SSRF)'}), 400

        # Download PDF (streamado, teto de 8 MB, até 3 redirects revalidados)
        pdf_data, fetch_err = _tv_fetch_source_bytes(pdf_url)
        if pdf_data is None:
            return jsonify({'error': fetch_err or 'Falha ao baixar PDF'}), 502

        from pypdf import PdfReader
        import io

        pdf_file = io.BytesIO(pdf_data)
        reader = PdfReader(pdf_file)

        full_text = []
        for i, page in enumerate(reader.pages):
            txt = page.extract_text()
            if txt:
                full_text.append(txt)

        text_content = "\n".join(full_text)

        # Parse linear determinístico sem regex para capturar itens no formato "DD - Titulo" ou "DD a DD - Titulo" (elimina ReDoS)
        lines = text_content.split('\n')
        extracted_events = []

        months_map = {
            'janeiro': 1, 'fevereiro': 2, 'março': 3, 'marco': 3, 'abril': 4,
            'maio': 5, 'junho': 6, 'julho': 7, 'agosto': 8, 'setembro': 9,
            'outubro': 10, 'novembro': 11, 'dezembro': 12
        }

        current_month = 8 # Padrão 2º semestre (agosto)

        for line in lines:
            line_clean = line.strip()
            if not line_clean:
                continue

            # Verificar se é cabeçalho de mês
            for m_name, m_num in months_map.items():
                if m_name in line_clean.lower():
                    current_month = m_num
                    break

            # Divisão determinística por hífens/travessões sem backtracking polinomial
            day_part = None
            title_part = None
            for sep in (' - ', ' – ', ' — ', '-', '–', '—'):
                if sep in line_clean:
                    left, right = line_clean.split(sep, 1)
                    left = left.strip()
                    right = right.strip()
                    if left and left[:1].isdigit():
                        day_part = left
                        title_part = right
                        break

            if day_part and title_part:
                # Limpar encoding e ruídos comuns
                title_part = title_part.encode('latin1', 'ignore').decode('utf-8', 'ignore') if not any(c in title_part for c in 'ãõçáéíóú') else title_part

                extracted_events.append({
                    'id': f'cal_{len(extracted_events) + 1}',
                    'day_part': day_part,
                    'title': title_part,
                    'month': current_month,
                    'semester_code': semester_code,
                    'is_academic_calendar': True
                })

        expires_at = f"{end_date_str}T23:59:59Z"

        return jsonify({
            'success': True,
            'semester_code': semester_code,
            'expires_at': expires_at,
            'total_events': len(extracted_events),
            'events': extracted_events
        })

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ── TV Corporativa — fonte Excel/SharePoint (fase 1: link anônimo) ────────────
# Credenciais Microsoft NUNCA chegam ao frontend; o download é sempre server-side.
# Evolução para links privados (Graph/app-only) será um PR separado.

TV_SOURCE_MAX_URL_LEN = 2048
TV_SOURCE_MAX_BYTES = 8 * 1024 * 1024  # 8 MB
TV_SOURCE_TIMEOUT = (10, 30)  # (conexão, leitura)
TV_SOURCE_MAX_REDIRECTS = 3
TV_SOURCE_PARSE_ROW_CAP = 5000
TV_SOURCE_PREVIEW_CAP = 100
TV_REFRESH_MIN, TV_REFRESH_MAX = 60, 3600


def _tv_validate_source_url(url):
    """Valida a URL da fonte com proteção SSRF em profundidade.

    Camadas: string/tamanho → HTTPS only → `_is_safe_url` (herdada do ReservaLab:
    bloqueia localhost, IPs literais privados/loopback/link-local/reservados e
    esquemas não-HTTP) → resolução DNS validando TODOS os IPs retornados.

    A implementação mora em `_ext_validate_source_url` (módulo legado do
    ReservaLab, que este arquivo já importa) desde a #193: uma proteção SSRF
    duplicada diverge, e a que diverge é a que esquece um hop de redirect. Esta
    função continua existindo com o mesmo nome e a mesma semântica — só delega,
    e o limite continua sendo o da TV.
    """
    return _ext_validate_source_url(url, TV_SOURCE_MAX_URL_LEN)


def _tv_fetch_source_bytes(url):
    """Baixa o arquivo da fonte com revalidação SSRF a cada hop de redirect.

    Retorna (bytes | None, erro | None). Redirects são seguidos manualmente
    (limite TV_SOURCE_MAX_REDIRECTS) para impedir redirecionamento para hosts
    internos. O download é streamado com teto de tamanho.

    Delega para `_ext_fetch_source_bytes` (ver `_tv_validate_source_url`) com os
    limites da TV.
    """
    return _ext_fetch_source_bytes(
        url,
        max_bytes=TV_SOURCE_MAX_BYTES,
        timeout=TV_SOURCE_TIMEOUT,
        max_redirects=TV_SOURCE_MAX_REDIRECTS,
    )


_TV_FIELD_ALIASES = {
    'title': ('title', 'título', 'titulo', 'evento', 'nome'),
    'date': ('date', 'data', 'início', 'inicio'),
    'endDate': ('enddate', 'end date', 'data final', 'fim'),
    'description': ('description', 'descrição', 'descricao', 'obs', 'observação'),
    'location': ('location', 'local', 'sala'),
    'category': ('category', 'categoria', 'tipo'),
}


def _tv_normalize_header(value):
    return re.sub(r'\s+', ' ', str(value)).strip().lower()


def _tv_parse_date(value):
    """Converte célula de data em ISO yyyy-mm-dd; None quando inválida."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%d-%m-%Y'):
            try:
                return datetime.strptime(s[:10], fmt).date().isoformat()
            except ValueError:
                continue
    return None


def _tv_parse_events_xlsx(content, sheet_name=None, field_map=None):
    """Normaliza XLSX em eventos genéricos (sem persistir nada).

    Sobrevive a: aba inexistente/vazia, colunas ausentes, datas inválidas,
    linhas vazias/duplicadas, workbook malformado — linhas ruins viram
    ignoredCount sem derrubar a importação. Duplicatas dentro do arquivo são
    contabilizadas como ignoradas (primeira ocorrência vence).
    """
    result = {'events': [], 'validCount': 0, 'ignoredCount': 0}
    fm = {}
    if isinstance(field_map, dict):
        for key, val in field_map.items():
            if key in _TV_FIELD_ALIASES and isinstance(val, str) and val.strip():
                fm[key] = _tv_normalize_header(val)
    try:
        wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception:
        result['error'] = 'Workbook inválido ou corrompido'
        return result
    names = list(wb.sheetnames)
    if not names:
        wb.close()
        result['error'] = 'Workbook sem abas'
        return result
    if sheet_name:
        if sheet_name not in names:
            wb.close()
            result['error'] = f'Aba "{sheet_name}" não encontrada'
            return result
        ws = wb[sheet_name]
    else:
        ws = wb[names[0]]
    rows = ws.iter_rows(min_row=1, max_row=TV_SOURCE_PARSE_ROW_CAP, values_only=True)
    header = []
    for row in rows:
        header = [_tv_normalize_header(c) if c is not None else '' for c in row]
        break

    def _find_col(field):
        wanted = fm.get(field)
        if wanted and wanted in header:
            return header.index(wanted)
        for alias in _TV_FIELD_ALIASES[field]:
            if alias in header:
                return header.index(alias)
        return -1

    idx = {field: _find_col(field) for field in _TV_FIELD_ALIASES}
    seen = set()
    for row in rows:
        if row is None or all(c is None or str(c).strip() == '' for c in row):
            continue
        title = ''
        if idx['title'] >= 0 and idx['title'] < len(row) and row[idx['title']] is not None:
            title = str(row[idx['title']]).strip()
        date_iso = _tv_parse_date(row[idx['date']]) if idx['date'] >= 0 and idx['date'] < len(row) else None
        if not title or not date_iso:
            result['ignoredCount'] += 1
            continue

        def _cell(field, max_len):
            i = idx[field]
            if i < 0 or i >= len(row) or row[i] is None:
                return ''
            return str(row[i]).strip()[:max_len]

        end_iso = _tv_parse_date(row[idx['endDate']]) if idx['endDate'] >= 0 and idx['endDate'] < len(row) else None
        external_id = hashlib.sha256('|'.join([
            title[:300], date_iso, end_iso or '', _cell('location', 200),
        ]).encode('utf-8')).hexdigest()[:16]
        if external_id in seen:
            result['ignoredCount'] += 1
            continue
        seen.add(external_id)
        event = {
            'externalId': external_id,
            'title': title[:300],
            'date': date_iso,
            'origin': 'sharepoint_excel',
        }
        if end_iso:
            event['endDate'] = end_iso
        description = _cell('description', 500)
        location = _cell('location', 200)
        category = _cell('category', 80)
        if description:
            event['description'] = description
        if location:
            event['location'] = location
        if category:
            event['category'] = category
        result['events'].append(event)
        result['validCount'] += 1
    wb.close()
    return result


def _tv_cache_key(workspace_id, event_source_cfg):
    """Chave inclui workspace E hash da configuração: trocar a URL/aba muda a
    chave, então alterar a configuração invalida o cache naturalmente."""
    cfg_hash = hashlib.sha256(json.dumps(
        event_source_cfg, sort_keys=True, ensure_ascii=False,
    ).encode('utf-8')).hexdigest()[:12]
    return f'tv_source_{workspace_id}_{cfg_hash}'


def _tv_cache_read(cache_key, ttl_seconds):
    """Lê cache Redis/arquivo no padrão ReservaLab. Retorna (fresh, stale)."""
    payload = None
    if redis:
        try:
            raw = redis.get(f'cache:{cache_key}')
            if raw:
                payload = json.loads(raw) if isinstance(raw, str) else raw
        except Exception as exc:
            logger.error("Erro ao ler cache Redis (tv_source): %s", exc)
    if payload is None:
        try:
            path = _cache_path(cache_key)
            if os.path.exists(path):
                with open(path, 'r', encoding='utf-8') as fh:
                    payload = json.load(fh)
        except Exception as exc:
            logger.error("Erro ao ler cache em arquivo (tv_source): %s", exc)
    if not isinstance(payload, dict):
        return None, None
    ts = payload.get('timestamp', 0)
    data = payload.get('data')
    fresh = data if ts and time.time() - ts < ttl_seconds else None
    stale = data if ts and data is not None else None
    return fresh, stale


def _tv_cache_write(cache_key, data, ttl_seconds):
    """Grava cache (Redis + arquivo) com TTL dinâmico limitado por constantes."""
    payload = {'data': data, 'timestamp': time.time()}
    ttl_seconds = max(TV_REFRESH_MIN, min(TV_REFRESH_MAX, int(ttl_seconds)))
    if redis:
        try:
            redis.set(f'cache:{cache_key}', json.dumps(payload, ensure_ascii=False), ex=ttl_seconds)
        except Exception as exc:
            logger.error("Erro ao salvar cache Redis (tv_source): %s", exc)
    try:
        with open(_cache_path(cache_key), 'w', encoding='utf-8') as fh:
            json.dump(payload, fh, ensure_ascii=False)
    except Exception as exc:
        logger.error("Erro ao salvar cache em arquivo (tv_source): %s", exc)


def _get_tv_app_settings(workspace_id):
    """Lê workspace_app_settings do workspace autenticado (service key, server-side).

    O cliente nunca envia settings/workspace como autoridade — o identificador
    vem exclusivamente de g.workspace_id, resolvido pelo require_workspace.
    """
    try:
        url = (
            f"{_SUPABASE_URL}/rest/v1/workspace_app_settings"
            f"?workspace_id=eq.{workspace_id}&app_id=eq.tv&select=settings"
        )
        resp = requests.get(url, headers=_supabase_headers(), timeout=10)
        if resp.ok:
            rows = resp.json() or []
            if rows and isinstance(rows[0].get('settings'), dict):
                return rows[0]['settings']
    except Exception as exc:
        logger.error("Erro ao ler tv app settings: %s", exc)
    return {}


def _tv_source_response(payload, status_code=200):
    body = dict(payload)
    events = body.get('events')
    if isinstance(events, list) and len(events) > TV_SOURCE_PREVIEW_CAP:
        body['totalEvents'] = len(events)
        body['events'] = events[:TV_SOURCE_PREVIEW_CAP]
    return jsonify(body), status_code


@_route_once('/api/tv/source/fetch', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
def tv_source_fetch():
    """Testa/normaliza a fonte configurada do workspace autenticado.

    Não persiste eventos (sem import neste PR); retorna preview + contagens.
    Em falha de rede serve o último resultado válido (stale) quando houver.
    """
    if not _check_rate_limit(_get_client_ip()):
        return jsonify({'error': 'Muitas requisições. Tente novamente mais tarde.'}), 429
    try:
        # Identificadores do corpo do cliente são ignorados de propósito:
        # autoridade = token JWT + membership (require_workspace) apenas.
        settings = _get_tv_app_settings(g.workspace_id)
        source = settings.get('eventSource') or {}
        if not source.get('enabled') or not source.get('url'):
            return jsonify({'ok': False, 'error': 'Fonte externa não configurada para este workspace'}), 400

        display = settings.get('display') or {}
        try:
            refresh = int(display.get('refreshIntervalSeconds') or 300)
        except (TypeError, ValueError):
            refresh = 300
        ttl = max(TV_REFRESH_MIN, min(TV_REFRESH_MAX, refresh))
        cache_key = _tv_cache_key(g.workspace_id, source)

        url = source['url']
        if not _tv_validate_source_url(url):
            return jsonify({'ok': False, 'error': 'URL configurada é inválida ou não permitida (proteção SSRF)'}), 400

        # Dentro do TTL responde do cache sem tocar a rede.
        fresh, _stale = _tv_cache_read(cache_key, ttl)
        if fresh:
            return _tv_source_response({'ok': True, 'freshness': 'fresh', **fresh})

        content, fetch_error = _tv_fetch_source_bytes(url)
        synced_at = datetime.now(timezone.utc).isoformat()

        if fetch_error is None and content:
            parsed = _tv_parse_events_xlsx(content, source.get('sheetName'), source.get('fieldMap'))
            if parsed.get('error'):
                _fresh, stale = _tv_cache_read(cache_key, ttl)
                if stale:
                    return _tv_source_response({
                        'ok': True, 'freshness': 'stale', 'warning': parsed['error'], **stale,
                    })
                return jsonify({'ok': False, 'error': parsed['error']}), 502
            payload = {
                'events': parsed['events'],
                'validCount': parsed['validCount'],
                'ignoredCount': parsed['ignoredCount'],
                'syncedAt': synced_at,
                'source': 'sharepoint_excel',
            }
            _tv_cache_write(cache_key, payload, ttl)
            return _tv_source_response({'ok': True, 'freshness': 'fresh', **payload})

        _fresh, stale = _tv_cache_read(cache_key, ttl)
        if stale:
            return _tv_source_response({
                'ok': True, 'freshness': 'stale', 'warning': fetch_error, **stale,
            })
        return jsonify({'ok': False, 'error': fetch_error or 'Falha ao obter a fonte'}), 502

    except Exception as exc:
        logger.error("Erro em /api/tv/source/fetch: %s", exc)
        return jsonify({'ok': False, 'error': 'Erro interno'}), 500


@_route_once('/api/tv/youtube/live', methods=['GET'])
def tv_youtube_live():
    """
    Verifica se o canal da faculdade está ao vivo no YouTube.
    Usa um channel_id fixo ou configurado como variável de ambiente.
    """
    try:
        api_key = os.environ.get('YOUTUBE_API_KEY')
        if not api_key:
            return jsonify({'isLive': False, 'error': 'API key não configurada'}), 200

        channel_id = os.environ.get('YOUTUBE_CHANNEL_ID', '')
        if not channel_id:
            return jsonify({'isLive': False, 'error': 'Channel ID não configurado'}), 200

        # YouTube Data API v3: search for active live broadcasts
        search_url = (
            f'https://www.googleapis.com/youtube/v3/search'
            f'?part=snippet&channelId={channel_id}'
            f'&eventType=live&type=video'
            f'&order=date&maxResults=1&key={api_key}'
        )

        resp = requests.get(search_url, timeout=10)
        if not resp.ok:
            return jsonify({'isLive': False, 'error': f'YouTube API erro: {resp.status_code}'}), 200

        data = resp.json()
        items = data.get('items', [])

        if not items:
            return jsonify({'isLive': False})

        live_item = items[0]
        snippet = live_item.get('snippet', {})
        video_id = live_item.get('id', {}).get('videoId', '')

        # Buscar estatísticas (viewer count)
        stats_url = (
            f'https://www.googleapis.com/youtube/v3/videos'
            f'?part=liveStreamingDetails,snippet'
            f'&id={video_id}&key={api_key}'
        )
        stats_resp = requests.get(stats_url, timeout=10)
        viewer_count = None
        if stats_resp.ok:
            stats_data = stats_resp.json()
            stats_items = stats_data.get('items', [])
            if stats_items:
                live_details = stats_items[0].get('liveStreamingDetails', {})
                viewer_count = live_details.get('concurrentViewers')
                if viewer_count is not None:
                    viewer_count = int(viewer_count)

        return jsonify({
            'isLive': True,
            'channelTitle': snippet.get('channelTitle', ''),
            'videoId': video_id,
            'title': snippet.get('title', ''),
            'thumbnailUrl': snippet.get('thumbnails', {}).get('high', {}).get('url', ''),
            'viewerCount': viewer_count,
        })

    except Exception as e:
        logger.error("Erro em tv_youtube_live: %s", e)
        return jsonify({'isLive': False, 'error': 'Erro interno'}), 200


@_route_once('/api/tv/cloudinary/delete', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
@require_action_rbac('tv.content.manage', scope='workspace')
def tv_cloudinary_delete():
    """
    Deleta uma imagem do Cloudinary pelo seu secure_url.
    Requer CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET configurados no ambiente.
    Auth required, TV module required.
    """
    try:
        data = request.get_json() or {}
        image_url = data.get('image_url', '')
        if not image_url:
            return jsonify({'success': False, 'error': 'image_url é obrigatório'}), 400

        cloud_name = os.environ.get('VITE_CLOUDINARY_CLOUD_NAME') or os.environ.get('CLOUDINARY_CLOUD_NAME', '')

        if not cloud_name:
            return jsonify({'success': False, 'error': 'Cloudinary cloud_name não configurado'}), 200

        if not os.environ.get('CLOUDINARY_API_KEY') or not os.environ.get('CLOUDINARY_API_SECRET'):
            return jsonify({'success': False, 'error': 'Cloudinary API key/secret não configurados'}), 200

        public_id = _cloudinary_public_id(image_url)
        if not public_id:
            return jsonify({'success': False, 'error': 'URL não é uma imagem do Cloudinary válida'}), 200

        destroyed = _cloudinary_destroy(image_url)
        return jsonify({
            'success': destroyed,
            'result': 'ok' if destroyed else 'not_found',
            'public_id': public_id,
        })

    except Exception as e:
        logger.error("Erro em tv_cloudinary_delete: %s", e)
        return jsonify({'success': False, 'error': 'Erro interno'}), 200


@_route_once('/api/tv/health', methods=['GET'])
def tv_health():
    api_key_configured = bool(os.environ.get('YOUTUBE_API_KEY'))
    channel_configured = bool(os.environ.get('YOUTUBE_CHANNEL_ID'))
    return jsonify({
        'status': 'ok',
        'youtube_api_key_configured': api_key_configured,
        'youtube_channel_configured': channel_configured,
    })


# ── TV: Código de ativação do app desktop ──

def _generate_activation_code():
    """Código de 6 caracteres sem caracteres ambíguos (0/O, 1/I)."""
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    return ''.join(secrets.choice(alphabet) for _ in range(6))


def _require_supabase():
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return None
    return True


# ── TV: identidade do kiosk (usuário GoTrue sem senha + sessão via token_hash) ──

_TV_DEVICE_EMAIL_DOMAIN = 'devices.labhub.local'
_uuid_re = re.compile(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')


def _tv_device_email(device_id: str) -> str:
    """E-mail determinístico do usuário GoTrue do kiosk (sem senha permanente)."""
    return f'kiosk-{device_id.lower()}@{_TV_DEVICE_EMAIL_DOMAIN}'


def _provision_tv_device_session(device_id: str):
    """
    Cria (ou reutiliza) o usuário GoTrue do kiosk e gera um token_hash de
    magiclink de uso único. O app desktop troca o token por sessão com
    supabase.auth.verifyOtp({ token_hash, type: 'magiclink' }).

    Retorna (token_hash, auth_user_id). Levanta RuntimeError em falha.
    """
    email = _tv_device_email(device_id)

    # 1) Usuário SEM senha (não autentica por password; só via magiclink).
    #    422 "already registered" é aceitável: reativação do mesmo device.
    create_resp = requests.post(
        f'{_SUPABASE_URL}/auth/v1/admin/users',
        headers={**_supabase_headers(), 'Content-Type': 'application/json'},
        json={
            'email': email,
            'email_confirm': True,
            'user_metadata': {'role': 'tv_device', 'device_id': device_id},
        },
        timeout=10,
    )
    if create_resp.status_code not in (200, 201, 422):
        raise RuntimeError(f'Falha ao criar identidade da TV ({create_resp.status_code})')

    # 2) Magic link server-side → extrai token_hash do action_link.
    link_resp = requests.post(
        f'{_SUPABASE_URL}/auth/v1/admin/generate_link',
        headers={**_supabase_headers(), 'Content-Type': 'application/json'},
        json={'type': 'magiclink', 'email': email},
        timeout=10,
    )
    if not link_resp.ok:
        raise RuntimeError(f'Falha ao gerar sessão da TV ({link_resp.status_code})')
    payload = link_resp.json() or {}
    action_link = payload.get('action_link') or (payload.get('properties') or {}).get('action_link') or ''
    token_hash = (parse_qs(urlparse(action_link).query).get('token') or [None])[0]
    if not token_hash:
        raise RuntimeError('action_link sem token')
    auth_user_id = payload.get('id') or (payload.get('user') or {}).get('id')
    if not auth_user_id:
        raise RuntimeError('generate_link sem user.id')
    return token_hash, auth_user_id


def _upsert_tv_device_row(device_id: str, name: str, workspace_id: str, auth_user_id: str) -> bool:
    """Registra/atualiza a linha do device (service_role; RLS não se aplica)."""
    up_resp = requests.post(
        f'{_SUPABASE_URL}/rest/v1/tv_devices',
        headers={**_supabase_headers(), 'Prefer': 'resolution=merge-duplicates,return=minimal'},
        json={
            'id': device_id,
            'name': name,
            'workspace_id': workspace_id,
            'user_id': auth_user_id,
            'last_seen': datetime.now(timezone.utc).isoformat(),
        },
        timeout=10,
    )
    return up_resp.ok


def _validate_device_id(device_id):
    """Valida UUID vindo do cliente; retorna string normalizada ou None."""
    if not isinstance(device_id, str) or not _uuid_re.match(device_id.strip()):
        return None
    return device_id.strip().lower()


def require_module(workspace, module_id):
    """Verifica se module_id está habilitado no workspace.

    Retorna None se permitido, ou uma tupla (flask.Response, int) se bloqueado.
    ``workspace`` deve ser o dict já carregado do Supabase (contendo
    ``disabled_apps`` ou não).  Fail-closed: se workspace for None ou vazio,
    o módulo não pode ser verificaçado ⇒ bloqueia (403). A autorização
    nunca deve virar fail-open por falta de contexto de workspace.
    """
    if not workspace:
        return jsonify({
            'error': 'MODULE_NOT_VERIFIABLE',
            'module': module_id,
            'message': 'Não foi possível verificar o módulo para este workspace.',
        }), 403
    disabled = workspace.get('disabled_apps') or []
    if module_id in disabled:
        return jsonify({
            'error': 'MODULE_DISABLED',
            'module': module_id,
            'message': 'Este módulo não está habilitado neste workspace.',
        }), 403
    return None


@_route_once('/api/tv/activation/create', methods=['POST'])
def tv_activation_create():
    """
    Gera um código de ativação para o app desktop da TV.
    Requer o token de acesso do usuário logado (Supabase) via Bearer.
    O código é vinculado ao primeiro workspace do usuário (ou ao escolhido,
    se super admin), tem validade de 24h e uso único.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        token = (request.headers.get('Authorization') or '').replace('Bearer ', '').strip()
        if not token:
            return jsonify({'error': 'Token de autenticação ausente'}), 401

        # 1. Valida o JWT do usuário via Supabase Auth
        auth_resp = requests.get(
            f'{_SUPABASE_URL}/auth/v1/user',
            headers={'apikey': _SUPABASE_SERVICE_KEY, 'Authorization': f'Bearer {token}'},
            timeout=10,
        )
        if not auth_resp.ok:
            return jsonify({'error': 'Sessão inválida ou expirada. Faça login novamente.'}), 401
        auth_user = auth_resp.json()
        user_id = auth_user.get('id')
        if not user_id:
            return jsonify({'error': 'Usuário não identificado'}), 401

        # 2. Perfil do usuário (workspaces atribuídos)
        prof_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles?id=eq.{quote(user_id)}',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not prof_resp.ok or not prof_resp.json():
            return jsonify({'error': 'Perfil não encontrado'}), 404
        profile = prof_resp.json()[0]
        is_super_admin = bool(profile.get('is_super_admin'))
        # Workspaces pela mesma fonte membership-based do auth layer
        # (9.2-D.1-TV); a coluna legada nunca decide. Fail-closed: vazio ⇒ 400.
        member_ws_ids = _get_user_workspace_ids(user_id)

        # 3. Workspace alvo
        body = request.get_json() or {}
        workspace_id = None
        if is_super_admin and body.get('workspace_id'):
            workspace_id = body.get('workspace_id')
        elif member_ws_ids:
            workspace_id = member_ws_ids[0]
        if not workspace_id:
            return jsonify({'error': 'Este usuário não tem workspace atribuído'}), 400

        ws_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not ws_resp.ok or not ws_resp.json():
            return jsonify({'error': 'Workspace não encontrado'}), 400

        device_name = str(body.get('device_name') or '').strip()[:60] or None

        # 4. Gera código único (tentativas em caso de colisão)
        expires_at = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
        inserted = None
        for _ in range(5):
            code = _generate_activation_code()
            ins_resp = requests.post(
                f'{_SUPABASE_URL}/rest/v1/tv_activation_codes',
                headers={**_supabase_headers(), 'Prefer': 'return=representation'},
                json={
                    'code': code,
                    'workspace_id': workspace_id,
                    'user_id': user_id,
                    'device_name': device_name,
                    'status': 'pending',
                    'expires_at': expires_at,
                },
                timeout=10,
            )
            if ins_resp.ok:
                inserted = ins_resp.json()[0]
                break
            # PostgREST devolve 409 em violação de unique (colisão de código)
            if ins_resp.status_code != 409:
                return jsonify({'error': f'Erro ao criar o código: {ins_resp.status_code}'}), 500
        if not inserted:
            return jsonify({'error': 'Não foi possível gerar um código único'}), 500

        return jsonify({
            'success': True,
            'code': inserted.get('code'),
            'expires_at': inserted.get('expires_at'),
            'workspace_id': workspace_id,
            'device_name': device_name,
        })

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/activation/redeem', methods=['POST'])
def tv_activation_redeem():
    """
    Valida e consome um código de ativação (chamado pelo app desktop, anon).
    Provisiona a identidade do kiosk (usuário GoTrue sem senha + vínculo em
    tv_devices) e retorna token_hash para o device obter sessão própria.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        if not _check_rate_limit(f'tv-redeem:{_get_client_ip()}'):
            return jsonify({'error': 'Muitas tentativas. Aguarde alguns minutos.'}), 429

        body = request.get_json() or {}
        code = str(body.get('code') or '').strip().upper()
        if not code:
            return jsonify({'error': 'Informe o código de ativação'}), 400
        device_id = _validate_device_id(body.get('device_id'))
        if not device_id:
            return jsonify({'error': 'device_id inválido'}), 400

        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_activation_codes?code=eq.{quote(code)}&select=*',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao validar o código'}), 502
        rows = resp.json()
        if not rows:
            return jsonify({'error': 'Código inválido. Verifique e tente novamente.'}), 404

        row = rows[0]
        if row.get('status') != 'pending':
            return jsonify({'error': 'Código já utilizado'}), 400

        expires_at = row.get('expires_at')
        if expires_at:
            try:
                exp = datetime.fromisoformat(expires_at.replace('Z', '+00:00'))
                if exp < datetime.now(timezone.utc):
                    return jsonify({'error': 'Código expirado. Gere um novo no painel.'}), 400
            except Exception:
                pass

        workspace_id = row.get('workspace_id')
        ws_resp = requests.get(
            f"{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}",
            headers=_supabase_headers(),
            timeout=10,
        )
        workspace = ws_resp.json()[0] if ws_resp.ok and ws_resp.json() else None
        if not workspace:
            return jsonify({'error': 'Workspace do código não encontrado'}), 500

        # Provisiona identidade ANTES de consumir o código: se a infra falhar,
        # o código permanece utilizável.
        try:
            token_hash, auth_user_id = _provision_tv_device_session(device_id)
        except RuntimeError as e:
            logger.error("Erro ao provisionar identidade da TV: %s", e)
            return jsonify({'error': 'Falha ao provisionar a identidade da TV'}), 502

        device_name = (
            str(body.get('device_name') or '').strip()[:60]
            or (row.get('device_name') or '').strip()
            or 'TV Desktop'
        )
        if not _upsert_tv_device_row(device_id, device_name, workspace_id, auth_user_id):
            return jsonify({'error': 'Falha ao registrar o dispositivo'}), 502

        # Consome o código (uso único)
        requests.patch(
            f"{_SUPABASE_URL}/rest/v1/tv_activation_codes?id=eq.{quote(row['id'])}",
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json={'status': 'used', 'used_at': datetime.now(timezone.utc).isoformat()},
            timeout=10,
        )

        return jsonify({
            'success': True,
            'code': code,
            'workspace': workspace,
            'device_name': device_name,
            'token_hash': token_hash,
        })

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/devices/provision', methods=['POST'])
def tv_device_provision():
    """
    Provisiona identidade + sessão de kiosk a partir do painel web
    (fluxo de configuração com login humano). Requer Bearer do usuário;
    autorização igual à geração de códigos (super admin em qualquer
    workspace; membro apenas no próprio).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        token = _get_token_from_request()
        if not token:
            return jsonify({'error': 'Token de autenticação ausente'}), 401

        auth_resp = requests.get(
            f'{_SUPABASE_URL}/auth/v1/user',
            headers={'apikey': _SUPABASE_SERVICE_KEY, 'Authorization': f'Bearer {token}'},
            timeout=10,
        )
        if not auth_resp.ok:
            return jsonify({'error': 'Sessão inválida ou expirada. Faça login novamente.'}), 401
        user_id = (auth_resp.json() or {}).get('id')
        if not user_id:
            return jsonify({'error': 'Usuário não identificado'}), 401

        prof_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles?id=eq.{quote(user_id)}',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not prof_resp.ok or not prof_resp.json():
            return jsonify({'error': 'Perfil não encontrado'}), 404
        profile = prof_resp.json()[0]
        # Mesma fonte membership-based do auth layer (9.2-D.1-TV); fail-closed.
        member_ws_ids = _get_user_workspace_ids(user_id)
        is_super_admin = bool(profile.get('is_super_admin'))

        body = request.get_json() or {}
        workspace_id = body.get('workspace_id')
        device_id = _validate_device_id(body.get('device_id'))
        if not workspace_id or not device_id:
            return jsonify({'error': 'workspace_id e device_id são obrigatórios'}), 400

        if not is_super_admin and workspace_id not in member_ws_ids:
            return jsonify({'error': 'Sem permissão neste workspace'}), 403

        ws_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=id,name,slug,location',
            headers=_supabase_headers(),
            timeout=10,
        )
        workspace = ws_resp.json()[0] if ws_resp.ok and ws_resp.json() else None
        if not workspace:
            return jsonify({'error': 'Workspace não encontrado'}), 400

        try:
            token_hash, auth_user_id = _provision_tv_device_session(device_id)
        except RuntimeError as e:
            logger.error("Erro ao provisionar identidade da TV: %s", e)
            return jsonify({'error': 'Falha ao provisionar a identidade da TV'}), 502

        device_name = str(body.get('device_name') or '').strip()[:60] or 'TV Desktop'
        if not _upsert_tv_device_row(device_id, device_name, workspace_id, auth_user_id):
            return jsonify({'error': 'Falha ao registrar o dispositivo'}), 502

        return jsonify({
            'success': True,
            'workspace': workspace,
            'device_name': device_name,
            'token_hash': token_hash,
        })

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/devices', methods=['GET'])
def tv_devices_list():
    """Lista as TVs acessíveis ao usuário (fluxo de escolha de TV no desktop).

    Com workspace_id filtra apenas aquele workspace; sem, traz todos os
    acessíveis (super admin: todas; membro: apenas dos seus workspaces).
    Autorização igual ao provision (fail-closed, membership).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        token = _get_token_from_request()
        if not token:
            return jsonify({'error': 'Token de autenticação ausente'}), 401

        auth_resp = requests.get(
            f'{_SUPABASE_URL}/auth/v1/user',
            headers={'apikey': _SUPABASE_SERVICE_KEY, 'Authorization': f'Bearer {token}'},
            timeout=10,
        )
        if not auth_resp.ok:
            return jsonify({'error': 'Sessão inválida ou expirada. Faça login novamente.'}), 401
        user_id = (auth_resp.json() or {}).get('id')
        if not user_id:
            return jsonify({'error': 'Usuário não identificado'}), 401

        workspace_id = (request.args.get('workspace_id') or '').strip()

        prof_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles?id=eq.{quote(user_id)}',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not prof_resp.ok or not prof_resp.json():
            return jsonify({'error': 'Perfil não encontrado'}), 404
        profile = prof_resp.json()[0]
        member_ws_ids = _get_user_workspace_ids(user_id)
        is_super_admin = bool(profile.get('is_super_admin'))

        if workspace_id:
            if not is_super_admin and workspace_id not in member_ws_ids:
                return jsonify({'error': 'Sem permissão neste workspace'}), 403
            ws_filter = f'workspace_id=eq.{quote(workspace_id)}'
        elif is_super_admin:
            ws_filter = ''
        else:
            if not member_ws_ids:
                return jsonify({'devices': []})
            ws_filter = f'workspace_id=in.({",".join(sorted(member_ws_ids))})'

        select_qs = 'select=id,name,workspace_id,last_seen,created_at'
        order_qs = 'order=created_at.asc'
        query_parts = [p for p in (ws_filter, select_qs, order_qs) if p]
        devices_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_devices?{"&".join(query_parts)}',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not devices_resp.ok:
            return jsonify({'error': 'Erro ao listar os dispositivos'}), 502
        devices = [dict(d) for d in (devices_resp.json() or [])]

        ws_names = {}
        ws_ids = {d.get('workspace_id') for d in devices if d.get('workspace_id')}
        if ws_ids:
            ws_resp = requests.get(
                f'{_SUPABASE_URL}/rest/v1/workspaces?id=in.({",".join(sorted(ws_ids))})&select=id,name',
                headers=_supabase_headers(),
                timeout=10,
            )
            if ws_resp.ok:
                ws_names = {w.get('id'): w.get('name') for w in (ws_resp.json() or [])}
        for d in devices:
            d['workspace_name'] = ws_names.get(d.get('workspace_id'), '')
        return jsonify({'devices': devices})

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ── TV: snapshot TV-safe do Dashboard de Chamados ──
#
# GET /api/tv/chamados/display — device-only. Fornece à futura CallsDashboardScreen
# um snapshot pequeno e sem PII dos chamados do workspace do dispositivo.
#
# Autorização: JWT → user_id → tv_devices.user_id → workspace_id (vínculo
# persistido no servidor). Nenhum parâmetro do cliente influencia o escopo.
# Projeção: allowlist explícita de colunas na consulta E no serializer — o
# objeto bruto de chamados_tickets NUNCA sai do backend.
# Superfície pública de TV (qualquer pessoa pode ver/fotografar a tela):
# "se o dado não precisa aparecer na TV, não sai do backend".
#
# NÃO é acesso administrativo a chamados: sem escrita, sem comentários,
# sem dados de contato, sem descrição livre, sem patrimônio, sem fotos.

TV_CHAMADOS_TICKET_LIMIT = 100        # máx. de chamados ativos na lista da TV
TV_CHAMADOS_METRICS_WINDOW_DAYS = 30  # janela explícita do histórico p/ métricas
TV_CHAMADOS_RATE_LIMIT_PER_HOUR = 240  # polling legítimo: 1 req/30s = 120/h + margem

_CHAMADOS_ACTIVE_STATUSES = ('aberto', 'a_caminho', 'em_atendimento')
_CHAMADOS_HIGH_PRIORITIES = ('alta', 'urgente')

# Allowlist de colunas — nunca `select=*` nesta superfície.
_TV_CHAMADOS_TICKET_COLS = (
    'ticketNumber,roomName,problemArea,problemCategory,priority,status,createdAt,resolvedAt'
)
_TV_CHAMADOS_METRIC_COLS = 'status,priority,createdAt,resolvedAt,feedbackRating'


def _resolve_tv_device_workspace(user_id) -> str | None:
    """Resolve o workspace do kiosk pelo vínculo persistido tv_devices.user_id.

    Retorna o workspace_id ou None quando a sessão não corresponde a um
    dispositivo registrado ou o device está sem vínculo válido de workspace.
    """
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_devices'
            f'?user_id=eq.{quote(str(user_id))}&select=id,workspace_id&limit=1',
            headers=_supabase_headers(),
            timeout=10,
        )
        rows = resp.json() if resp.ok else []
    except Exception:
        return None
    if not rows:
        return None
    workspace_id = rows[0].get('workspace_id')
    return str(workspace_id) if workspace_id else None


def _tv_project_ticket(row: dict) -> dict:
    """Serializer allowlist do chamado para TV — campos explícitos, nunca bruto.

    Proibidos por design (presentes no banco, ausentes aqui): reportedBy,
    reportedByEmail, problemDescription, assetPatrimony/asset*, photos,
    statusNote, assignedTo*, feedbackComment/feedbackAt/feedbackRating,
    id, roomId, workspace_id e metadados.
    """
    return {
        'ticketNumber': row.get('ticketNumber'),
        'roomName': row.get('roomName') or '',
        'problemArea': row.get('problemArea') or '',
        'problemCategory': row.get('problemCategory') or '',
        'priority': row.get('priority') or 'normal',
        'status': row.get('status') or 'aberto',
        'createdAt': row.get('createdAt'),
        'resolvedAt': row.get('resolvedAt'),
    }


def _tv_chamados_summary(active_rows: list, window_rows: list) -> dict:
    """Métricas agregadas sem nomes: contagens da fila ativa + janela de histórico."""
    open_count = sum(1 for t in active_rows if t.get('status') == 'aberto')
    in_progress = sum(1 for t in active_rows if t.get('status') in _CHAMADOS_ACTIVE_STATUSES[1:])
    high_priority = sum(1 for t in active_rows if t.get('priority') in _CHAMADOS_HIGH_PRIORITIES)

    resolution_total_s = 0.0
    resolution_count = 0
    rating_sum = 0.0
    rating_count = 0
    for t in window_rows:
        if t.get('resolvedAt') and t.get('createdAt'):
            created = _parse_iso(t['createdAt'], 'createdAt')
            resolved = _parse_iso(t['resolvedAt'], 'resolvedAt')
            if created and resolved:
                resolution_total_s += max(0.0, (resolved - created).total_seconds())
                resolution_count += 1
        rating = t.get('feedbackRating')
        if rating:
            try:
                rating_sum += float(rating)
                rating_count += 1
            except (TypeError, ValueError):
                pass

    return {
        'total': len(active_rows),
        'open': open_count,
        'inProgress': in_progress,
        'highPriority': high_priority,
        'avgResolutionHours': round(resolution_total_s / resolution_count / 3600, 1) if resolution_count else None,
        'satisfaction': round(rating_sum / rating_count, 2) if rating_count else None,
    }


@_route_once('/api/tv/chamados/display', methods=['GET'])
@require_auth
def tv_chamados_display():
    """Snapshot TV-safe dos chamados do workspace do dispositivo autenticado.

    Device-only (403 para qualquer sessão sem linha em tv_devices com
    workspace válido — inclusive humanos/admins). Consultas sempre escopadas
    pelo vínculo server-side; parâmetros do cliente são ignorados.
    Resposta: { generatedAt, summary, tickets } — sem workspace_id.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not _check_rate_limit(f'tv-chamados-display:{_get_client_ip()}', TV_CHAMADOS_RATE_LIMIT_PER_HOUR):
        return jsonify({'error': 'Muitas requisições. Aguarde alguns instantes.'}), 429
    try:
        workspace_id = _resolve_tv_device_workspace(g.user_id)
        if not workspace_id:
            return jsonify({'error': 'Sessão não corresponde a um dispositivo TV válido'}), 403

        now = datetime.now(timezone.utc)
        cutoff = (now - timedelta(days=TV_CHAMADOS_METRICS_WINDOW_DAYS)).isoformat()
        base = f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
        ws_filter = f'workspace_id=eq.{quote(workspace_id)}&archived=eq.false'

        # 1) Fila ativa (chamados que aparecem na TV)
        actives_resp = requests.get(
            f'{base}?select={_TV_CHAMADOS_TICKET_COLS}&{ws_filter}'
            f'&status=in.({",".join(_CHAMADOS_ACTIVE_STATUSES)})'
            f'&order=createdAt.desc&limit={TV_CHAMADOS_TICKET_LIMIT}',
            headers=_supabase_headers(),
            timeout=10,
        )
        # 2) Janela recente p/ métricas agregadas (saída numérica, sem nomes)
        window_resp = requests.get(
            f'{base}?select={_TV_CHAMADOS_METRIC_COLS}&{ws_filter}'
            f'&createdAt=gte.{quote(cutoff)}&order=createdAt.desc&limit=1000',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not actives_resp.ok or not window_resp.ok:
            return jsonify({'error': 'Erro ao consultar chamados'}), 502

        active_rows = actives_resp.json() or []
        window_rows = window_resp.json() or []
        return jsonify({
            'generatedAt': now.isoformat(),
            'summary': _tv_chamados_summary(active_rows, window_rows),
            'tickets': [_tv_project_ticket(row) for row in active_rows],
        })

    except Exception as exc:
        logger.error("Erro em /api/tv/chamados/display: %s", exc)
        return jsonify({'error': 'Erro interno'}), 500


# ── TV: Auto-advance autoritativo da estação (Fase 2.14) ──
#
# Autoridade: Station/DB decide quando a fila avança (função
# station_auto_advance). O Desktop NUNCA calcula a próxima faixa localmente:
# onEnd vira apenas um SINAL de conclusão que chega aqui e é validado com o
# relógio do servidor.
#
#   Station/DB = autoridade → servidor = controlador → Desktop = executor
#   → Realtime = sinal (o RPC retorna o novo estado; o Desktop re-emite o sync).
#
# Segurança:
#   * Workspace NUNCA vem do cliente — resolvido pelo vínculo de dispositivo
#     (tv_devices.user_id) do usuário autenticado, como em chamados/display.
#   * device_id (se enviado) precisa pertencer ao próprio usuário/workspace.
#   * Chave/hash de idempotência são calculados DENTRO do shim SQL.

AUTO_ADVANCE_RATE_LIMIT_PER_HOUR = 120  # 1 fim-de-faixa/min + margem


@_route_once('/api/tv/station/auto-advance', methods=['POST'])
@require_auth
def tv_station_auto_advance():
    """Sinal de conclusão de faixa do Desktop → transição autoritativa.

    Executa station_auto_advance no workspace do dispositivo autenticado.
    Retorna {status: applied|replayed|no_op|conflict, result?, reason?}.
    Payload aceito: {current_snapshot_track_id?, device_id?}. Qualquer outro
    campo (workspace, idempotency_key, request_hash, expected_sequence,
    next_track, position) é IGNORADO — jamais vira parâmetro do RPC.
    """
    if not _require_supabase():
        return _supabase_unavailable()
    try:
        workspace_id = _resolve_tv_device_workspace(g.user_id)
        if not workspace_id:
            return jsonify({'error': 'Sessão não corresponde a um dispositivo TV válido'}), 403

        if not _check_rate_limit(f'tv-station-auto-advance:{workspace_id}:{_get_client_ip()}', AUTO_ADVANCE_RATE_LIMIT_PER_HOUR):
            return jsonify({'error': 'Muitas requisições. Aguarde alguns instantes.'}), 429

        body = request.get_json(silent=True) or {}
        current_track = body.get('current_snapshot_track_id')
        if current_track is not None:
            current_track = _validate_device_id(str(current_track))
            if not current_track:
                return jsonify({'error': 'current_snapshot_track_id inválido'}), 400

        device_id = body.get('device_id')
        if device_id:
            device_id = _validate_device_id(device_id)
            if not device_id:
                return jsonify({'error': 'device_id inválido'}), 400
            device_resp = requests.get(
                f'{_SUPABASE_URL}/rest/v1/tv_devices'
                f'?id=eq.{quote(device_id)}&user_id=eq.{quote(g.user_id)}'
                f'&workspace_id=eq.{quote(workspace_id)}&select=id',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not device_resp.ok or not device_resp.json():
                return jsonify({'error': 'Dispositivo não pertence a este workspace'}), 403

        resp = _rpc('station_auto_advance', {
            'p_workspace': workspace_id,
            'p_current_snapshot_track_id': current_track,
        })

        if resp.status_code == 200:
            data = resp.json() or {}
            payload = {'status': data.get('status') or 'no_op'}
            if data.get('reason'):
                payload['reason'] = data.get('reason')
            if isinstance(data.get('result'), dict):
                payload['result'] = data.get('result')
            if data.get('status') in ('applied', 'replayed'):
                logger.info(
                    "[tv-station] auto-advance %s ws=%s device=%s track=%s",
                    data.get('status'), workspace_id,
                    device_id or (g.user_id or '')[:8], current_track or '',
                )
            return jsonify(payload)

        text = resp.text or ''
        logger.warning("[tv-station] auto-advance rpc %s: %s", resp.status_code, text[:300])
        if '"40900"' in text or 'SEQUENCE_CONFLICT' in text:
            return jsonify({'status': 'conflict'})
        return jsonify({'error': 'Falha ao avançar a estação'}), 502

    except Exception as exc:
        logger.error("Erro em /api/tv/station/auto-advance: %s", exc)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/tv/station/auto-advance/backstop', methods=['POST'])
@require_cron
def tv_station_auto_advance_backstop():
    """Backstop por cron (*/5): avança quaisquer estações atrasadas.

    Varre tv_station state=eq.playing e tenta o auto-advance de cada uma SEM
    current_snapshot_track_id (o shim valida o tempo decorrido internamente e
    responde no_op NOT_ELAPSED na maioria das vezes). Cobre falha de rede/fim
    de faixa perdido pelo Desktop em até 5 minutos.
    """
    if not _require_supabase():
        return _supabase_unavailable()
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_station?state=eq.playing&select=workspace_id',
            headers=_supabase_headers(),
            timeout=30,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao listar estações em reprodução'}), 502
        workspaces = sorted({str(w.get('workspace_id')) for w in (resp.json() or []) if w.get('workspace_id')})

        tallies = {'checked': len(workspaces), 'applied': 0, 'replayed': 0, 'no_op': 0, 'conflict': 0, 'errors': 0}
        details = []
        for ws in workspaces:
            rpc_resp = _rpc('station_auto_advance', {'p_workspace': ws})
            if rpc_resp.status_code == 200:
                data = rpc_resp.json() or {}
                status = data.get('status') or 'no_op'
                tallies[status if status in tallies else 'no_op'] += 1
                if status in ('applied', 'replayed'):
                    logger.info("[tv-station] backstop %s ws=%s", status, ws)
                    details.append({'workspace_id': ws, 'status': status})
            elif '"40900"' in rpc_resp.text or 'SEQUENCE_CONFLICT' in rpc_resp.text:
                tallies['conflict'] += 1
                details.append({'workspace_id': ws, 'status': 'conflict'})
            else:
                tallies['errors'] += 1
                logger.warning("[tv-station] backstop rpc %s ws=%s: %s", rpc_resp.status_code, ws, rpc_resp.text[:300])
                details.append({'workspace_id': ws, 'status': 'error'})

        logger.info("[tv-station] backstop: %s", tallies)
        return jsonify({'ok': True, **tallies, 'details': details})

    except Exception as exc:
        logger.error("Erro em /api/tv/station/auto-advance/backstop: %s", exc)
        return jsonify({'error': 'Erro interno'}), 500

# ── TV: relatório de falha de mídia na estação (Fase 1.5 / B1) ──
#
# Endpoint análogo a /api/tv/station/auto-advance: device-auth, workspace
# resolvido pelo vínculo de dispositivo, rate-limited. Chama
# station_report_track_failure (service_role) com a faixa que falhou.

@_route_once('/api/tv/station/report-failure', methods=['POST'])
@require_auth
def tv_station_report_failure():
    if not _require_supabase():
        return _supabase_unavailable()
    try:
        workspace_id = _resolve_tv_device_workspace(g.user_id)
        if not workspace_id:
            return jsonify({'error': 'Sessão não corresponde a um dispositivo TV válido'}), 403

        if not _check_rate_limit(f'tv-station-report-failure:{workspace_id}:{_get_client_ip()}', AUTO_ADVANCE_RATE_LIMIT_PER_HOUR):
            return jsonify({'error': 'Muitas requisições. Aguarde alguns instantes.'}), 429

        body = request.get_json(silent=True) or {}
        current_track = body.get('current_snapshot_track_id')
        if current_track is not None:
            current_track = _validate_device_id(str(current_track))
            if not current_track:
                return jsonify({'error': 'current_snapshot_track_id inválido'}), 400

        resp = _rpc('station_report_track_failure', {
            'p_workspace': workspace_id,
            'p_snapshot_track_id': current_track,
        })
        if resp.status_code == 200:
            return jsonify(resp.json() or {})
        logger.warning('[tv-station] report-failure rpc %s: %s', resp.status_code, (resp.text or '')[:300])
        return jsonify({'error': 'Falha ao reportar falha de mídia'}), 502
    except Exception as exc:
        logger.error('Erro em /api/tv/station/report-failure: %s', exc)
        return jsonify({'error': 'Erro interno'}), 500


# ── TV: QR rotativo para pedidos públicos (Fase 4 / Item 2) ──
TV_REQUEST_BUCKET_SECONDS = 300  # 5 min
TV_REQUEST_SIGNING_SECRET = os.environ.get('TV_REQUEST_SIGNING_SECRET') or _SUPABASE_SERVICE_KEY
# Quando nenhum segredo de assinatura está configurado (nenhuma das duas
# variáveis acima), as funções _sign_device_id/_verify_device_id retornam
# indicativo de indisponibilidade: o cookie não é assinado, não é reutilizado
# e um novo device-id e gerado a cada requisicao. Isso enfraquece o rate
# limit por dispositivo (que volta a depender apenas do limite por IP/unidade),
# mas NAO expõe um segredo previsível nem reflete entrada do cliente.
TV_REQUEST_SIGNING_AVAILABLE = bool(TV_REQUEST_SIGNING_SECRET)

# Mapeia um device_id gerado pelo servidor (emitido no cookie de resposta)
# para o device_id do cliente (recebido no cookie da requisição). Isso permite
# usar o device_id do cliente como chave de rate limit sem refletir o valor
# recebido no cookie de resposta, evitando o alerta CodeQL de input do usuario
# fluindo para a construcao do cookie.
device_id_map: dict[str, str] = {}


def _request_token_payload(workspace_id, bucket):
    raw = json.dumps({'workspace_id': str(workspace_id), 'bucket': int(bucket)}, separators=(',', ':')).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b'=')


def _sign_request_token(workspace_id, bucket):
    payload = _request_token_payload(workspace_id, bucket)
    sig = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), payload, hashlib.sha256).digest()
    sig_b64 = base64.urlsafe_b64encode(sig).rstrip(b'=')
    return (payload + b'.' + sig_b64).decode(), int(bucket)


def _verify_request_token(token, expected_workspace=None):
    # Sem segredo de assinatura, HMAC com chave vazia seria forjável por
    # qualquer um; fail-closed (nenhum token é aceito).
    if not TV_REQUEST_SIGNING_SECRET:
        return None
    if not token or not isinstance(token, str) or '.' not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split('.', 1)
        # restore padding
        def _pad(v):
            return v + '=' * (-len(v) % 4)
        payload = base64.urlsafe_b64decode(_pad(payload_b64))
        sig = base64.urlsafe_b64decode(_pad(sig_b64))
        expected = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), payload_b64.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(payload)
        workspace_id = data['workspace_id']
        bucket = int(data['bucket'])
    except Exception:
        return None

    now_bucket = int(time.time() // TV_REQUEST_BUCKET_SECONDS)
    if bucket not in (now_bucket, now_bucket - 1):
        return None
    if expected_workspace is not None and str(workspace_id) != str(expected_workspace):
        return None
    return str(workspace_id), bucket


@_route_once('/api/tv/request-qr', methods=['GET'])
@require_auth
def tv_request_qr():
    if not _require_supabase():
        return _supabase_unavailable()
    try:
        # Sem segredo de assinatura o QR seria forjável; fail-closed (503).
        if not TV_REQUEST_SIGNING_AVAILABLE:
            return jsonify({'error': 'Assinatura de QR indisponível'}), 503
        workspace_id = _resolve_tv_device_workspace(g.user_id)
        if not workspace_id:
            return jsonify({'error': 'Sessão não corresponde a um dispositivo TV válido'}), 403
        if not _check_rate_limit('tv-request-qr:' + str(workspace_id), max_requests=30, window_seconds=300):
            return jsonify({'error': 'Muitas requisições'}), 429
        bucket = int(time.time() // TV_REQUEST_BUCKET_SECONDS)
        token, _ = _sign_request_token(workspace_id, bucket)
        expires_at = (bucket + 2) * TV_REQUEST_BUCKET_SECONDS
        base_url = request.url_root.rstrip('/')
        return jsonify({'url': base_url + '/pedir-musica/' + token, 'expires_at': expires_at})
    except Exception as exc:
        logger.error('Erro em /api/tv/request-qr: %s', exc)
        return jsonify({'error': 'Erro interno'}), 500



# ── TV: pedidos públicos de música via QR (Fase 4 / Items 5-6 backend) ──
TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
TV_REQUEST_MAX_DURATION_MINUTES = int(os.environ.get('TV_REQUEST_MAX_DURATION_MINUTES', '10'))
TV_PENDING_CAP_PER_WORKSPACE = 30
TV_REQUEST_DEVICE_COOKIE_NAME = 'tv_req_dev'
TV_REQUEST_DEVICE_COOKIE_MAX_AGE = 600  # 10 min, mesma janela do rate-limit por dispositivo


def _sign_form_issued(workspace_id, issued_at):
    payload = f'{workspace_id}:{int(issued_at)}'
    sig = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f'{int(issued_at)}.{sig}'


def _verify_form_issued(workspace_id, signed, max_age_seconds=3600):
    if not signed or '.' not in signed:
        return None
    try:
        ts_str, sig = signed.split('.', 1)
        ts = int(ts_str)
    except Exception:
        return None
    expected = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), f'{workspace_id}:{ts}'.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    if ts < time.time() - max_age_seconds or ts > time.time() + 60:
        return None
    return ts


def _sanitize_nickname(raw):
    if not raw:
        return None
    v = str(raw).strip()
    v = ''.join(ch for ch in v if ch >= ' ' and ch != '\x7f')  # remove control chars
    v = v[:30]
    return v or None


def _extract_youtube_id(url):
    if not url or not isinstance(url, str):
        return None
    url = url.strip()
    patterns = [
        r'(?:youtube\.com/watch\?(?:[^#]*&)?v=)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)',
        r'(?:youtu\.be/)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)',
        r'(?:youtube\.com/shorts/)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)',
    ]
    for p in patterns:
        m = re.search(p, url)
        if m:
            return m.group(1)
    return None


def _youtube_video_info(video_id):
    # cache Redis 24h
    cache_key = 'yt:video:' + video_id
    if redis is not None:
        try:
            raw = redis.get(cache_key)
            if raw:
                try:
                    return json.loads(raw if isinstance(raw, str) else raw.decode())
                except Exception:
                    pass
        except Exception:
            pass
    api_key = os.environ.get('YOUTUBE_API_KEY')
    if not api_key:
        return None
    try:
        resp = requests.get(
            'https://www.googleapis.com/youtube/v3/videos',
            params={'part': 'snippet,contentDetails,status', 'id': video_id, 'key': api_key},
            timeout=10,
        )
        if not resp.ok:
            return {'_error': 'api'}
        data = resp.json().get('items') or []
        if not data:
            return {'_error': 'not_found'}
        item = data[0]
        snippet = item.get('snippet') or {}
        content = item.get('contentDetails') or {}
        status = item.get('status') or {}
        privacy = snippet.get('privacyStatus') or status.get('privacyStatus')
        if privacy not in (None, 'public'):
            return {'_error': 'private'}
        if status.get('embeddable') is False:
            return {'_error': 'not_embeddable'}
        if 'liveBroadcastContent' in snippet and snippet.get('liveBroadcastContent') not in (None, 'none'):
            return {'_error': 'live'}
        dur = content.get('duration') or ''
        # ISO 8601 duration -> seconds
        import re as _re
        m = _re.match(r'PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?', dur)
        secs = 0
        if m:
            h = int(m.group(1) or 0)
            mn = int(m.group(2) or 0)
            s = int(m.group(3) or 0)
            secs = h * 3600 + mn * 60 + s
        if secs <= 0 or secs > TV_REQUEST_MAX_DURATION_MINUTES * 60:
            return {'_error': 'duration'}
        info = {
            'video_id': video_id,
            'title': (snippet.get('title') or '')[:200],
            'thumbnail': (snippet.get('thumbnails') or {}).get('medium', {}).get('url') or (snippet.get('thumbnails') or {}).get('default', {}).get('url'),
            'duration_seconds': secs,
        }
        if redis is not None:
            try:
                redis.set(cache_key, json.dumps(info), ex=86400)
            except Exception:
                pass
        return info
    except Exception:
        return {'_error': 'api'}


def _verify_turnstile(token, ip):
    """Verifica o desafio Cloudflare Turnstile do pedido público de música.

    Política EXPLÍCITA de proteção:
      - TURNSTILE_SECRET_KEY configurada: o token é OBRIGATÓRIO e validado no
        siteverify da Cloudflare. Ausente/inválido/expirado/erro de rede =>
        False (o endpoint responde 400). Falha de rede é fail-closed: nunca
        aceitar um desafio que não pôde ser verificado.
      - TURNSTILE_SECRET_KEY ausente:
          * TURNSTILE_REQUIRED ativo ('1'/'true'/'yes'/'on') => fail-closed
            (False). Para produção que exige o desafio: levantar a secret e
            deixar TURNSTILE_REQUIRED=1 impede subir sem a chave por engano.
          * caso contrário => fail-open com aviso em log. Comportamento de
            desenvolvimento/testes (o desafio é opcional quando desativado);
            NÃO muda silenciosamente ambientes já existentes.
    """
    secret = os.environ.get('TURNSTILE_SECRET_KEY')
    if not secret:
        required = os.environ.get('TURNSTILE_REQUIRED', '').strip().lower() in ('1', 'true', 'yes', 'on')
        if required:
            logger.warning('TURNSTILE_REQUIRED ativo sem TURNSTILE_SECRET_KEY — pedido público rejeitado (fail-closed)')
            return False
        logger.warning('TURNSTILE_SECRET_KEY ausente — Turnstile desativado (pedido público aceito sem desafio)')
        return True
    if not token:
        return False
    try:
        resp = requests.post(
            TURNSTILE_VERIFY_URL,
            data={'secret': secret, 'response': token, 'remoteip': ip},
            timeout=10,
        )
        if not resp.ok:
            return False
        return bool(resp.json().get('success'))
    except Exception:
        logger.warning('Turnstile siteverify indisponível — pedido rejeitado (fail-closed)')
        return False


@_route_once('/api/tv/public/request/context', methods=['GET'])
def public_request_context():
    token = request.args.get('token') or ''
    verified = _verify_request_token(token)
    if not verified:
        return jsonify({'error': 'QR inválido ou expirado'}), 403
    workspace_id, bucket = verified
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=name',
            headers=_supabase_headers(),
            timeout=10,
        )
        rows = resp.json() if resp.ok else []
        name = rows[0].get('name') if rows else 'Unidade'
    except Exception:
        name = 'Unidade'
    issued = int(time.time())
    return jsonify({
        'workspace_name': name,
        'form_issued_at_signed': _sign_form_issued(workspace_id, issued),
    })


def _is_valid_device_id(value: str) -> bool:
    """Aceita somente device-ids no formato de token seguro emitido pelo
    servidor (`secrets.token_urlsafe(16)` -> 22+ chars [A-Za-z0-9_-]).
    Impede que o cliente informe um identificador arbitrário no cookie
    `tv_req_dev`."""
    return bool(value) and re.fullmatch(r'[A-Za-z0-9_-]{22,}', value) is not None


def _sign_device_id(device_id):
    """Assina um device-id gerado pelo servidor para impedir falsificação
    pelo cliente. Reutiliza o padrão HMAC-SHA256 já adotado pelo projeto
    (TV_REQUEST_SIGNING_SECRET), sem expor segredos nem confiar no cliente.

    Retorna None quando nenhum segredo de assinatura está configurado
    (TV_REQUEST_SIGNING_AVAILABLE é False): nesse caso o device-id não pode
    ser assinado e não deve ser reutilizado entre requisições.
    """
    if not TV_REQUEST_SIGNING_AVAILABLE:
        return None
    ts = int(time.time())
    payload = f'{device_id}:{ts}'.encode()
    sig = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), payload, hashlib.sha256).hexdigest()
    return f'{device_id}.{ts}.{sig}'


def _verify_device_id(signed, max_age_seconds=TV_REQUEST_DEVICE_COOKIE_MAX_AGE):
    """Valida assinatura e expiração de um device-id recebido no cookie.
    Retorna o device-id se valido, senao None.

    Retorna None quando nenhum segredo de assinatura está configurado:
    sem segredo não há como confiar em um device-id enviado pelo cliente.
    """
    if not TV_REQUEST_SIGNING_AVAILABLE:
        return None
    if not signed or not isinstance(signed, str):
        return None
    try:
        device_id, ts_str, sig = signed.split('.')
        ts = int(ts_str)
    except Exception:
        return None
    # expiracao verificavel: nao aceita device-id mais antigo que a janela
    if time.time() - ts > max_age_seconds:
        return None
    expected = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), f'{device_id}:{ts}'.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return device_id


@_route_once('/api/tv/public/request', methods=['POST'])
def public_request_create():
    body = request.get_json(silent=True) or {}
    token = body.get('token') or ''
    verified = _verify_request_token(token)
    if not verified:
        return jsonify({'error': 'QR inválido ou expirado'}), 403
    workspace_id, bucket = verified

    # ignora qualquer workspace_id do body
    # 2. Honeypot
    honeypot = (body.get('website') or body.get('honeypot') or '').strip()
    if honeypot:
        # sucesso falso
        return jsonify({'status': 'ok'}), 200

    # 3. Tempo mínimo na página (2s) via form_issued_at assinado
    issued_signed = body.get('form_issued_at_signed') or body.get('form_issued_at')
    issued_ts = _verify_form_issued(workspace_id, issued_signed) if isinstance(issued_signed, str) else None
    if issued_ts is None or (time.time() - issued_ts) < 2:
        return jsonify({'error': 'Aguarde alguns segundos e tente novamente'}), 400

    client_ip = _get_client_ip()

    # 4. Rate limit por IP+unidade
    if not _check_rate_limit(f'pubreq:ip:{workspace_id}:{client_ip}', max_requests=30, window_seconds=3600):
        return jsonify({'error': 'Muitos pedidos. Tente mais tarde.'}), 429

    # 5. Rate limit por dispositivo (device-id assinado pelo servidor)
    # O cookie do cliente e lido e validado por assinatura HMAC. Se valido, o
    # device_id do cliente e usado como chave de rate limit. Para o cookie de
    # resposta, gera-se um NOVO device_id (nao o do cliente), evitando que o
    # valor recebido do cliente seja refletido na resposta (alerta CodeQL).
    # Um mapeamento associa o novo device_id (emitido ao cliente) ao
    # device_id do cliente (usado como chave de rate limit), permitindo que o
    # cliente envie o novo device_id na requisicao seguinte e ainda assim
    # seja reconhecido como o mesmo dispositivo para fins de rate limit.
    cookie_valor = request.cookies.get(TV_REQUEST_DEVICE_COOKIE_NAME) or ''
    device_id = _verify_device_id(cookie_valor)
    if not device_id:
        device_id = secrets.token_urlsafe(16)
    # Se o cookie do cliente continha um device_id que o servidor havia
    # emitido anteriormente (ou seja, esta no mapeamento), usa o device_id
    # mapeado como chave de rate limit. Isso permite que o cliente reenvie
    # o device_id recebido na resposta anterior e ainda seja reconhecido
    # como o mesmo dispositivo.
    if device_id in device_id_map:
        device_id = device_id_map[device_id]
    # Sempre grava um novo device_id assinado pelo servidor no cookie de
    # resposta, nunca refletindo o valor cru recebido do cliente.
    novo_device_id = secrets.token_urlsafe(16)
    signed_device_id = _sign_device_id(novo_device_id)
    # Mapeia o novo device_id (emitido ao cliente) para o device_id do
    # cliente (usado como chave de rate limit), permitindo que o cliente
    # envie o novo device_id na requisicao seguinte e ainda assim
    # seja reconhecido como o mesmo dispositivo para fins de rate limit.
    device_id_map[novo_device_id] = device_id
    if not _check_rate_limit(f'pubreq:dev:{workspace_id}:{device_id}', max_requests=3, window_seconds=600):
        return jsonify({'error': 'Limite de pedidos atingido. Tente novamente em alguns minutos.'}), 429

    # 6. Turnstile
    if not _verify_turnstile(body.get('turnstile_token'), client_ip):
        return jsonify({'error': 'Verificação falhou. Tente novamente.'}), 400

    # 7. Teto de pendentes
    try:
        rcount = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_music_requests?workspace_id=eq.{quote(workspace_id)}&status=eq.pending&select=id',
            headers={**_supabase_headers(), 'Prefer': 'count=exact'},
            timeout=10,
        )
        pending_count = int(rcount.headers.get('Content-Range', '*/0').split('/')[-1])
    except Exception:
        pending_count = 0
    if pending_count >= TV_PENDING_CAP_PER_WORKSPACE:
        return jsonify({'error': 'Fila cheia. Tente novamente mais tarde.'}), 429

    # 8. Validação do link YouTube
    video_id = _extract_youtube_id(body.get('youtube_url'))
    if not video_id:
        return jsonify({'error': 'Link do YouTube inválido.'}), 400
    info = _youtube_video_info(video_id)
    if not info or info.get('_error'):
        return jsonify({'error': 'Vídeo indisponível ou não pode ser reproduzido.'}), 400

    # 9. Dedupe
    try:
        rdup = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tv_music_requests?workspace_id=eq.{quote(workspace_id)}&youtube_video_id=eq.{quote(video_id)}&select=id,status,created_at',
            headers=_supabase_headers(),
            timeout=10,
        )
        rows = rdup.json() if rdup.ok else []
    except Exception:
        rows = []
    for row in rows or []:
        if row.get('status') == 'pending':
            return jsonify({'error': 'Este vídeo já está na fila de aprovação.'}), 409
        created = row.get('created_at')
        if created and row.get('status') in ('approved', 'rejected'):
            try:
                from datetime import datetime as _dt
                dt = _dt.fromisoformat(created.replace('Z', '+00:00'))
                if (datetime.now(timezone.utc) - dt).total_seconds() < 3600:
                    return jsonify({'error': 'Este vídeo foi solicitado recentemente.'}), 409
            except Exception:
                pass

    # 10. Gravação via service_role
    nickname = _sanitize_nickname(body.get('nickname'))
    ip_hash = hmac.new(TV_REQUEST_SIGNING_SECRET.encode(), client_ip.encode(), hashlib.sha256).hexdigest()
    payload = {
        'workspace_id': workspace_id,
        'youtube_url': body.get('youtube_url'),
        'youtube_video_id': video_id,
        'title': info.get('title'),
        'requested_by': None,
        'requested_by_name': nickname,
        'requester_name': nickname,
        'status': 'pending',
        'source': 'qr',
        'ip_hash': ip_hash,
    }
    try:
        rins = requests.post(
            f'{_SUPABASE_URL}/rest/v1/tv_music_requests',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json=payload,
            timeout=10,
        )
        if not rins.ok:
            logger.error('tv public request insert failed: %s', rins.text[:200])
            return jsonify({'error': 'Não foi possível registrar o pedido.'}), 500
    except Exception as exc:
        logger.error('tv public request insert exception: %s', exc)
        return jsonify({'error': 'Não foi possível registrar o pedido.'}), 500

    record_app_audit(
        workspace_id=workspace_id,
        actor_id=None,
        actor_name=nickname,
        action='tv_music_request_create_public',
        entity='tv_music_request',
        entity_id=video_id,
        entity_label=info.get('title') or video_id,
        meta={'source': 'qr'},
    )

    resp = jsonify({'status': 'ok', 'message': 'Pedido enviado. Aguarde aprovação.'})
    # set signed device cookie (valor gerado/validado pelo servidor, nunca
    # refletido cegamente do cliente). Sem segredo de assinatura nao ha cookie
    # para definir: o device-id e gerado a cada requisicao e nao reutilizado.
    try:
        if signed_device_id:
            resp.set_cookie(
                TV_REQUEST_DEVICE_COOKIE_NAME,
                signed_device_id,
                max_age=TV_REQUEST_DEVICE_COOKIE_MAX_AGE,
                httponly=True,
                samesite='Lax',
                secure=request.is_secure,
            )
    except Exception:
        pass
    return resp, 200


# ── Chamados (formulário público via QR) ──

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


def _chamado_subs(ticket_id):
    """Inscrições de push registradas para um chamado (professor, página pública)."""
    try:
        store = _active_push_store()
        if store is None:
            return []
        raw = store.chamado_subs_list(ticket_id)
    except Exception as e:
        logger.warning("[chamados] falha ao ler inscrições do chamado %s: %s", ticket_id, e)
        return []
    subs = []
    for r in raw or []:
        try:
            subs.append(json.loads(r) if isinstance(r, str) else r)
        except Exception:
            continue
    return subs


def _save_chamado_subs(ticket_id, subs):
    store = _active_push_store()
    if store is None:
        return
    store.chamado_subs_save(ticket_id, subs[:CHAMADOS_SUBS_PER_TICKET])


def _record_ticket_event(ticket_id, workspace_id, event_type, content='', author='', photo_urls='',
                         reason_code=None, reason_label=None, new_status=None):
    """Insere um evento no histórico do chamado (falhas não quebram o fluxo principal).

    `reason_code`/`reason_label` são opcionais (issue #367): quando presentes,
    o evento de status registra o motivo estruturado da espera/indeferimento
    junto do conteúdo. Ausentes → NULL no banco (nenhum evento legado muda).
    """
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return None
    try:
        payload = {
            'ticket_id': ticket_id,
            'workspace_id': workspace_id or None,
            'type': event_type,
            'content': content,
            'author': author,
            'photo_urls': photo_urls,
            'reasonCode': reason_code or None,
            'reasonLabel': reason_label or None,
            'newStatus': new_status or None,
        }
        resp = requests.post(
            f'{_SUPABASE_URL}/rest/v1/ticket_events',
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json=payload,
            timeout=10,
        )
        if not resp.ok:
            print(f"[chamados] erro ao gravar evento: {resp.status_code} {resp.text[:200]}")
            return None
        rows = resp.json() or []
        return rows[0] if rows else None
    except Exception as e:
        logger.error("[chamados] evento error: %s", e)
        return None


def record_app_audit(workspace_id=None, actor_id=None, actor_name=None, action='',
                     entity='user', entity_id='', entity_label='', meta=None):
    """Auditoria de ações do app em `public.app_audit_logs` (migration 054).

    Append-only; escrita via service-role (bypassa RLS). É best-effort por
    design: falha loga e segue — auditoria NUNCA derruba a ação principal.
    `meta` NUNCA deve conter segredos, JWTs ou chaves (LGPD/auditoria).
    """
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return
    try:
        payload = {
            'workspace_id': workspace_id or None,
            'actor_id': actor_id or None,
            'actor_name': str(actor_name or '')[:120],
            'action': str(action or ''),
            'entity': str(entity or 'user')[:80],
            'entity_id': str(entity_id or '')[:255],
            'entity_label': str(entity_label or '')[:255],
            'meta': meta or {},
        }
        resp = requests.post(
            f'{_SUPABASE_URL}/rest/v1/app_audit_logs',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json=payload,
            timeout=10,
        )
        if not resp.ok:
            logger.error(
                "[audit] Falha ao gravar app_audit_logs (%s): %s %s",
                action, resp.status_code, resp.text[:200],
            )
    except Exception as e:
        logger.error("[audit] Erro ao gravar app_audit_logs: %s", e)


def _notify_ticket_status(ticket):
    """Push de status do chamado para o autor (logado e/ou anônimo).

    - Autor logado (reportedByUserId): notifica pela inscrição de APP dele
      (sem "segunda inscrição" por chamado).
    - Anônimo (professor): notifica pelas inscrições por-chamado (token).
    - Ao concluir (resolvido/fechado), as inscrições anônimas ganham TTL de
      10 min (auto-revogação).
    """
    try:
        ticket_id = ticket.get('id', '')
        status = ticket.get('status', '')
        note = (ticket.get('statusNote') or '').strip()

        if status == 'resolvido':
            title = 'Como foi seu atendimento? ⭐'
            body = f"O chamado #{ticket.get('ticketNumber')} foi resolvido. Avalie o atendimento da equipe de TI."
            url = f"/chamados-publico/feedback/{ticket_id}"
        elif status == 'indeferido':
            # Issue #367 — o solicitante precisa saber claramente que o chamado
            # foi indeferido (e por quê), nunca como resolvido.
            title = f"Chamado #{ticket.get('ticketNumber')} indeferido"
            body = f"O chamado #{ticket.get('ticketNumber')} não será atendido pela TI." + (
                f' Motivo: {note}' if note else ''
            )
            url = f"/chamados-publico/success/{ticket_id}"
        else:
            label = CHAMADOS_STATUS_LABELS.get(status, status)
            msg = f'{label} — {note}' if note else label
            title = f"Chamado #{ticket.get('ticketNumber')}: {msg}"
            body = ' · '.join(
                str(part) for part in (ticket.get('roomName'), ticket.get('problemCategory')) if part
            )
            url = f"/chamados-publico/success/{ticket_id}"

        # a) Autor logado — inscrição de app (identidade via reportedByUserId).
        reporter_id = str(ticket.get('reportedByUserId') or '').strip()
        sent_reporter = 0
        if reporter_id:
            sent_reporter = int(_enqueue_push_event(
                _chamados_event_id('status-reporter', ticket, status),
                {
                    'title': title, 'body': body, 'module': 'chamados',
                    'target_user_id': reporter_id, 'action_url': url,
                    'context': 'chamados-status',
                },
            ))

        # b) Inscrições anônimas por-chamado (professor sem login).
        subs = _chamado_subs(ticket_id)
        keep = []
        for sub in subs:
            raw = push_notify(sub, title, body, url=url)
            outcome = _push_outcome(raw)
            if outcome == PUSH_ACCEPTED:
                keep.append(sub)
            elif outcome == PUSH_REJECTED and getattr(raw, 'invalid_subscription', False):
                # Evidência documentada (HTTP 404/410): endpoint removido ou
                # expirado. Somente esse caso autoriza remover a inscrição.
                continue
            else:
                # `PUSH_UNKNOWN` e rejeição genérica não provam que a inscrição
                # seja inválida: removê-la aqui causaria perda silenciosa.
                keep.append(sub)
        _save_chamado_subs(ticket_id, keep)

        # c) Concluído: auto-revoga as inscrições anônimas em 10 min.
        if status in ('resolvido', 'fechado'):
            try:
                store = _active_push_store()
                if store is not None:
                    store.chamado_subs_expire(ticket_id, 600)
            except Exception:
                pass

        print(f"[chamados] push status #{ticket.get('ticketNumber')}: reporter_queued={bool(sent_reporter)} anon={len(keep)}/{len(subs)}")
    except Exception as e:
        logger.error("[chamados] push status error: %s", e)


def _notify_ticket_assigned(ticket):
    """Push direto ao técnico atribuído quando o chamado é designado a ele.

    Segmenta pelas inscrições do usuário (user_id) com acesso ao módulo chamados
    no workspace do chamado. Falha de push não quebra o fluxo de atualização.
    """
    try:
        user_id = ticket.get('assignedToUserId') or ''
        if not user_id:
            return
        title = f"Chamado #{ticket.get('ticketNumber')} atribuído a você"
        body = ' · '.join(
            str(part) for part in (ticket.get('roomName'), ticket.get('problemCategory'), ticket.get('reportedBy')) if part
        )
        url = f"/chamados/tickets/{ticket.get('id')}"
        queued = _enqueue_push_event(
            _chamados_event_id('assigned', ticket, user_id),
            {
                'title': title, 'body': body, 'module': 'chamados',
                'workspace_id': ticket.get('workspace_id'),
                'target_user_id': str(user_id), 'min_level': 'full',
                'action_url': url, 'context': 'chamados-assigned',
            },
        )
        print(f"[chamados] push atribuição #{ticket.get('ticketNumber')}: queued={queued}")
    except Exception as e:
        logger.error("[chamados] push atribuição error: %s", e)


def _notify_ticket_claimed(ticket, claimer_name):
    """Notifica a assunção de um chamado.

    - Ao técnico que assumiu: "Você assumiu o chamado #N."
    - Aos demais técnicos do mesmo workspace: "O chamado #N foi assumido por X."

    Não cria tempestade de notificações: cada subscriber recebe exatamente uma
    das duas mensagens. Falhas de push não quebram o fluxo de claim.
    """
    try:
        claimer_id = str(ticket.get('assignedToUserId') or '').strip()
        if not claimer_id:
            return
        num = ticket.get('ticketNumber')
        url = f"/chamados/tickets/{ticket.get('id')}"
        ws = ticket.get('workspace_id')

        # 1. Push direto a quem assumiu.
        own_title = f"Você assumiu o chamado #{num}"
        own_body = ' · '.join(
            str(part) for part in (ticket.get('roomName'), ticket.get('problemCategory')) if part
        )
        queued_own = _enqueue_push_event(
            _chamados_event_id('claimed-own', ticket, claimer_id),
            {
                'title': own_title, 'body': own_body, 'module': 'chamados',
                'workspace_id': ws, 'target_user_id': claimer_id,
                'min_level': 'full', 'action_url': url,
                'context': 'chamados-claimed',
            },
        )

        # 2. Demais técnicos do workspace: informação de indisponibilidade.
        other_title = f"O chamado #{num} foi assumido por {claimer_name or 'um técnico'}"
        other_body = ' · '.join(
            str(part) for part in (ticket.get('roomName'), ticket.get('problemCategory')) if part
        )
        queued_others = _enqueue_push_event(
            _chamados_event_id('claimed-others', ticket, claimer_id),
            {
                'title': other_title, 'body': other_body, 'module': 'chamados',
                'workspace_id': ws, 'min_level': 'full',
                'exclude_user_id': claimer_id, 'action_url': url,
                'context': 'chamados-claimed',
            },
        )
        print(
            f"[chamados] push claim #{num}: own_queued={queued_own}, others_queued={queued_others}"
        )
    except Exception as e:
        logger.error("[chamados] push claim error: %s", e)


def _notify_new_ticket(ticket):
    """Dispara push imediato para o TI quando um chamado é aberto.

    Usa a mesma infra de push do app (Upstash Redis + VAPID + pywebpush):
    filtra os inscritos pelo módulo 'chamados' e pelo workspace do chamado,
    respeitando perfil (apps), cargo e notify_settings de cada usuário.
    Falha de push não impede a criação do chamado.
    """
    try:
        title = f"Novo chamado #{ticket.get('ticketNumber')}"
        body = ' · '.join(
            str(part) for part in (
                ticket.get('roomName'),
                ticket.get('problemCategory'),
                ticket.get('reportedBy'),
            ) if part
        )
        url = f"/chamados/tickets/{ticket.get('id')}"
        queued = _enqueue_push_event(
            _chamados_event_id('created', ticket),
            {
                'title': title, 'body': body, 'module': 'chamados',
                'workspace_id': ticket.get('workspace_id'),
                'min_level': 'claim', 'action_url': url,
                'context': 'chamados-created',
            },
        )
        print(f"[chamados] push novo chamado #{ticket.get('ticketNumber')}: queued={queued}")
    except Exception as e:
        logger.error("[chamados] push error: %s", e)


def _is_true(value) -> bool:
    """Parse explícito de flag booleana de query string.

    Só aceita os literais positivos usuais. Qualquer outra coisa — inclusive
    `?mine=0`, `?mine=false`, `?mine=` — é `False`. Preferimos o literal
    VERDADEIRO a "qualquer valor não-vazio": `?mine` solto não pode virar uma
    segunda forma de ativar um escopo.
    """
    return str(value or '').strip().lower() in ('1', 'true', 'yes')



@_route_once('/api/chamados/workspaces', methods=['GET'])
def chamados_workspaces():
    """Lista os campi (workspaces) para o formulário público. Público, service role."""
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?select=id,name,slug,location&order=name',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao listar campi'}), 502
        return jsonify({'workspaces': resp.json() or []})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados', methods=['POST'])
def chamados_create():
    """Cria um chamado a partir do formulário público (professor), sem login."""
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        # Rate limiting
        client_ip = _get_client_ip()
        if not _check_rate_limit(client_ip):
            return jsonify({'error': 'Muitas requisições. Tente novamente em mais de 1 hora.'}), 429

        body = request.get_json() or {}

        workspace_id = str(body.get('workspace_id') or '').strip()
        room_name = str(body.get('roomName') or '').strip()
        reported_by = str(body.get('reportedBy') or '').strip()
        problem_category = str(body.get('problemCategory') or '').strip()
        problem_area = str(body.get('problemArea') or '').strip()
        problem_description = str(body.get('problemDescription') or '').strip()
        priority = str(body.get('priority') or 'normal').strip().lower()

        if not workspace_id:
            return jsonify({'error': 'Selecione o campus'}), 400
        if not room_name:
            return jsonify({'error': 'Informe a sala'}), 400
        if not reported_by:
            return jsonify({'error': 'Informe seu nome'}), 400
        if problem_area not in ('administrativa', 'academica'):
            return jsonify({'error': 'Selecione a área do problema'}), 400
        if not problem_category:
            return jsonify({'error': 'Selecione o tipo de problema'}), 400
        if not problem_description:
            return jsonify({'error': 'Descreva o que está acontecendo'}), 400
        if priority not in CHAMADOS_PRIORITIES:
            return jsonify({'error': 'Prioridade inválida'}), 400

        # Vínculo opcional ao autor logado: se a requisição trouxer um JWT
        # válido (sessão ativa), gravamos o id do autor; senão o chamado fica
        # anônimo (professor). Best-effort: JWT ausente/inválido ⇒ NULL.
        reporter_user_id = None
        _token = _get_token_from_request()
        if _token:
            _payload = _verify_jwt(_token)
            if isinstance(_payload, dict) and _payload.get('sub'):
                reporter_user_id = _payload.get('sub')

        # Validação de tamanho de texto
        field_lengths = {
            'workspace_id': workspace_id, 'roomName': room_name,
            'reportedBy': reported_by, 'problemCategory': problem_category,
            'problemArea': problem_area, 'problemDescription': problem_description,
        }
        for key, value in field_lengths.items():
            err = _validate_field_length(key, value)
            if err:
                return jsonify({'error': err}), 400

        photos = str(body.get('photos') or '').strip()
        if len(photos) > 600000:
            return jsonify({'error': 'Foto muito grande'}), 400
        if photos and not _is_valid_photo(photos):
            return jsonify({'error': 'Foto inválida'}), 400

        ws_check = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=id,disabled_apps',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not ws_check.ok or not ws_check.json():
            return jsonify({'error': 'Campus não encontrado'}), 400

        workspace = ws_check.json()[0]
        module_err = require_module(workspace, 'chamados')
        if module_err:
            return module_err

        num_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?select=ticketNumber&workspace_id=eq.{quote(workspace_id)}'
            f'&order=ticketNumber.desc&limit=1',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not num_resp.ok:
            return jsonify({'error': 'Erro ao gerar o número do chamado'}), 502
        num_rows = num_resp.json()
        ticket_number = (num_rows[0].get('ticketNumber') if num_rows else 0) + 1

        now = datetime.now(timezone.utc).isoformat()

        # Gera o tracking token (credential de escopo limitado do professor).
        # O token cru é entregue ao professor APENAS nesta resposta; somente o
        # hash SHA-256 é persistido no banco. Nunca logado nem devolvido de novo.
        tracking_token = secrets.token_urlsafe(32)
        tracking_token_hash = hashlib.sha256(tracking_token.encode('utf-8')).hexdigest()

        payload = {
            'workspace_id': workspace_id,
            'roomId': str(body.get('roomId') or '').strip(),
            'roomName': room_name,
            'assetId': str(body.get('assetId') or ''),
            'assetSource': str(body.get('assetSource') or ''),
            'assetName': str(body.get('assetName') or ''),
            'assetPatrimony': str(body.get('assetPatrimony') or ''),
            'problemCategory': problem_category,
            'problemArea': problem_area,
            'problemDescription': problem_description,
            'status': 'aberto',
            'priority': priority,
            'reportedBy': reported_by,
            'reportedByEmail': str(body.get('reportedByEmail') or '').strip(),
            'reportedByUserId': reporter_user_id,
            # Atribuição NUNCA vem do corpo na criação pública (issue #371,
            # P2-C): o cliente não pode escolher arbitrariamente o responsável.
            # O chamado entra SEM responsável; a atribuição acontece pelos
            # fluxos confiáveis do servidor (claim atômico / PATCH autorizado).
            'assignedTo': '',
            'assignedToUserId': '',
            'photos': photos,
            'ticketNumber': ticket_number,
            'tracking_token_hash': tracking_token_hash,
            'createdAt': now,
            'updatedAt': now,
            'resolvedAt': None,
        }

        ins = requests.post(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets',
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json=payload,
            timeout=10,
        )
        if not ins.ok:
            return jsonify({'error': f'Erro ao criar chamado: {ins.status_code} {ins.text[:200]}'}), 502

        ticket = ins.json()[0]

        # Validação de integridade: garante que campos obrigatórios foram persistidos.
        if not ticket.get('createdAt') or ticket.get('ticketNumber') is None:
            logger.error(
                "[chamados] Ticket criado sem campos obrigatórios: createdAt=%s ticketNumber=%s",
                ticket.get('createdAt'), ticket.get('ticketNumber'),
            )
            ticket.setdefault('createdAt', now)
            ticket.setdefault('ticketNumber', ticket_number)

        # Notificação imediata: avisa o TI no momento em que o professor abre o chamado.
        # Evento, não agendamento — não depende de cron nenhum (próprio app).
        _notify_new_ticket(ticket)
        # Agendamento durável por chamado: só roda se continuar aberto e sem
        # responsável. Primeiro Push é acelerado por um tick assinado QStash;
        # o schedule periódico recupera falhas (não bloqueia o professor).
        _schedule_chamado_workflow(ticket)
        _request_tick_for_created_ticket(ticket.get('id') or '')

        # Auditoria do app (tabela 054): criação pública (sem actor autenticado,
        # actora é o solicitante).
        record_app_audit(
            workspace_id=ticket.get('workspace_id'),
            actor_id=None,
            actor_name=reported_by,
            action='created',
            entity='ticket',
            entity_id=ticket.get('id'),
            entity_label=f'#{ticket_number} · {room_name}',
            meta={'status': 'aberto', 'priority': priority, 'problemCategory': problem_category},
        )

        # O token cru NUNCA entra na resposta persistida (ticket); vai apenas no
        # campo tracking_token desta única resposta, para o professor guardar.
        # A linha que volta do INSERT é a representação COMPLETA (Prefer:
        # return=representation), então passa pela allowlist interna: nem o
        # `tracking_token_hash` (SHA-256, segredo de autenticação) nem o
        # `reportedByUserId` (identidade interna) saem daqui.
        ticket = _project_internal_ticket(ticket)
        return jsonify({'ticket': ticket, 'tracking_token': tracking_token})

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/auto-archive', methods=['POST'])
@require_auth
def chamados_auto_archive():
    """Fecha chamados resolvidos há 30 minutos, uma única vez por acionamento.

    A chamada é explícita e sob demanda (abertura/refresh da fila), nunca parte
    do polling de sincronização. O RPC faz a transição e cria o evento de timeline
    na mesma transação; concorrência é resolvida com FOR UPDATE SKIP LOCKED.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        workspace_ids = None
        if not is_super_admin:
            # O escopo vem exclusivamente das memberships autenticadas. Além de
            # ticket.view, exigimos ticket.close para que usuários somente leitura
            # não possam disparar uma mutação sistêmica.
            memberships = sorted({
                str(w).strip() for w in (user.get('workspace_ids') or []) if str(w).strip()
            })
            workspace_ids = [
                workspace_id for workspace_id in memberships
                if rbac_two_can(user, workspace_id, 'ticket.view', 'workspace')
                and rbac_two_can(user, workspace_id, 'ticket.close', 'workspace')
            ]
            if not workspace_ids:
                return jsonify({'archivedCount': 0})
        resp = requests.post(
            f'{_SUPABASE_URL}/rest/v1/rpc/auto_archive_resolved_tickets',
            headers=_supabase_headers(),
            json={'p_workspace_ids': workspace_ids},
            timeout=20,
        )
        if not resp.ok:
            logger.error(
                '[chamados] auto-archive RPC falhou: %s %s',
                resp.status_code, (resp.text or '')[:300],
            )
            return jsonify({'error': 'Não foi possível verificar os chamados resolvidos'}), 502
        rows = resp.json() or []
        # A RPC grava timeline e auditoria imutável na mesma transação do UPDATE.
        return jsonify({'archivedCount': len(rows)})
    except Exception as e:
        logger.error('[chamados] auto-archive error: %s', e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados', methods=['GET'])
@require_auth
def chamados_list():
    """Lista chamados. Filtros opcionais: `workspace_id`, `status`, `reportedBy`, `mine`.

    DOIS ESCOPOS no mesmo endpoint e no mesmo formato de resposta:

    · ``GET /api/chamados`` — lista OPERACIONAL. Autorizada pela Action
      ``ticket.view`` por workspace (RBAC 2.0). Sem `mine`, o comportamento é o
      de sempre, inalterado.

    · ``GET /api/chamados?mine=true`` — Meus Chamados. Escopo PESSOAL do
      solicitante: ``reportedByUserId`` = identidade autenticada, SEM exigir
      ``ticket.view``. É consulta HISTÓRICA: resolvidos, fechados e arquivados
      entram; não há filtro de ``archived``.

    Autorização do escopo pessoal:

      · o UUID vem SEMPRE da sessão — ``g.user_id``, que é o ``sub`` do JWT já
        validado por ``@require_auth`` (``profiles.id`` referencia
        ``auth.users.id``, então ``g.user['id']`` é o mesmo valor);
      · ``?reportedByUserId=`` do cliente NÃO é lido, em nenhum ramo: não é
        entrada de autorização. Quem manda é a sessão;
      · ``reportedBy``/``reportedByEmail`` são texto livre digitado pelo
        solicitante e nunca são identidade;
      · o filtro de workspace, quando presente, é valido como MEMBERSHIP e
        apenas ESTREITA — nunca amplia o escopo pessoal;
      · sem sessão não há identidade, e o resultado é lista vazia (fail-closed).

    Isto NÃO é RBAC: não cria Action, não altera `role_permissions`, `roles`,
    `memberships`, `membership_overrides` nem RLS, e não mexe no comportamento
    de `ticket.view`. É uma regra de acesso ao recurso baseada na identidade
    autenticada, como qualquer "minha conta".
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        user_ws_ids = [str(w) for w in (user.get('workspace_ids') or [])]
        is_super_admin = bool(user.get('is_super_admin'))
        mine = _is_true(request.args.get('mine'))
        snapshot_requested = request.headers.get('X-LabHub-Queue-Snapshot') == '1'
        # Identidade autenticada. `g.user_id` é o `sub` do JWT validado acima —
        # a fonte que o cliente não tem como influenciar.
        user_id = g.user_id or user.get('id')

        # Paginação opcional (ex.: Central do Coordenador). Sem `limit`/`offset`
        # o comportamento é inalterado — nenhum consumidor existente é afetado.
        page_size = None
        page_offset = 0
        if request.args.get('limit') is not None or request.args.get('offset') is not None:
            try:
                page_size = int(request.args['limit']) if request.args.get('limit') is not None else None
                page_offset = int(request.args['offset']) if request.args.get('offset') is not None else 0
            except (TypeError, ValueError):
                return jsonify({'error': 'limit/offset devem ser inteiros'}), 400
            if page_size is not None and not (1 <= page_size <= 200):
                return jsonify({'error': 'limit deve estar entre 1 e 200'}), 400
            if page_offset < 0:
                return jsonify({'error': 'offset não pode ser negativo'}), 400

        workspace_id = request.args.get('workspace_id')
        # Completeness applies only to the unfiltered operational queue.
        snapshot = (snapshot_requested and not mine and not workspace_id
                    and page_size is None and page_offset == 0
                    and not request.args.get('status') and not request.args.get('reportedBy'))
        if workspace_id:
            if not is_super_admin and workspace_id not in user_ws_ids:
                return jsonify({'error': 'Acesso negado a este workspace'}), 403

        url = f'{_SUPABASE_URL}/rest/v1/chamados_tickets?select={CHAMADOS_TICKET_READ_SELECT}&order=createdAt.desc'

        if mine:
            # ── Meus Chamados ──────────────────────────────────────────────────
            # O filtro de DONO é obrigatório e vem da sessão. Sem ele, este ramo
            # viraria exatamente a lista geral que queremos evitar.
            if not user_id:
                return jsonify({'tickets': []})
            url += f'&reportedByUserId=eq.{quote(user_id)}'
            if workspace_id:
                url += f'&workspace_id=eq.{quote(workspace_id)}'
            elif user_ws_ids:
                # Só estreita: mantém o solicitante dentro das unidades onde tem
                # membership ativa, sem virar autorização para nada de terceiro.
                if len(user_ws_ids) == 1:
                    url += f'&workspace_id=eq.{quote(user_ws_ids[0])}'
                else:
                    ws_filter = ','.join(f'"{w}"' for w in user_ws_ids)
                    url += f'&workspace_id=in.({quote(ws_filter)})'
            elif not is_super_admin:
                # Sem membership ativa em nenhuma unidade: não há o que listar.
                # (Super admin é capacidade de plataforma, não cargo — pode não
                # ter membership; para ele o filtro de dono já é a fronteira.)
                return jsonify({'tickets': []})
        elif workspace_id:
            # Filtro explícito: o workspace do request (já validado como membro)
            # é o escopo real, e `ticket.view` é a autoridade.
            if not is_super_admin:
                g.workspace_id = workspace_id
                err = _require_action_in_handler('ticket.view', scope='workspace',
                                                 resource_type='ticket')
                if err:
                    return err
            url += f'&workspace_id=eq.{quote(workspace_id)}'
        elif not is_super_admin:
            if not user_ws_ids:
                return jsonify({'tickets': [], 'snapshotComplete': True} if snapshot else {'tickets': []})
            # Sem filtro: só entram os workspaces onde o usuário tem `ticket.view`.
            # Membership sozinho não autoriza leitura de chamados.
            viewable = [w for w in user_ws_ids
                        if rbac_two_can(user, w, 'ticket.view', 'workspace')]
            if not viewable:
                return _forbidden('Permissão insuficiente')
            if len(viewable) == 1:
                url += f'&workspace_id=eq.{quote(viewable[0])}'
            else:
                ws_filter = ','.join(f'"{w}"' for w in viewable)
                url += f'&workspace_id=in.({quote(ws_filter)})'

        status = request.args.get('status')
        if status:
            url += f'&status=eq.{quote(status)}'
        reported_by = request.args.get('reportedBy')
        if reported_by:
            url += f'&reportedBy=ilike.*{quote(reported_by)}*'
        if page_size is not None:
            url += f'&limit=.{page_size}'
            if page_offset:
                url += f'&offset=.{page_offset}'
        headers = _supabase_headers()
        if page_size is not None or snapshot:
            # `count=exact` devolve o total de registros da consulta (filtrada)
            # no header `Content-Range` — a base da paginação com page numbers.
            headers = {**headers, 'Prefer': 'count=exact'}
        resp = requests.get(url, headers=headers, timeout=15)
        if not resp.ok:
            return jsonify({'error': 'Erro ao listar chamados'}), 502
        # `select=` já pede a allowlist ao banco, mas a garantia não pode depender
        # de um serviço remoto honrar isso: a resposta é filtrada de novo aqui.
        # É a mesma defesa do fluxo público (`_project_public_ticket`).
        tickets = [_project_internal_ticket(t) for t in (resp.json() or [])]
        if page_size is None:
            payload = {'tickets': tickets}
            if snapshot:
                total = _parse_content_range_total(resp.headers.get('Content-Range'))
                payload['snapshotComplete'] = total is not None and total == len(tickets)
            return jsonify(payload)
        # Paginado: anexa metadados. `total` é opcional (Content-Range) —
        # se o serviço não devolver, o cliente navega por `hasMore`.
        payload = {
            'tickets': tickets,
            'pageSize': page_size,
            'offset': page_offset,
            'hasMore': len(tickets) == page_size,
        }
        total = _parse_content_range_total(resp.headers.get('Content-Range'))
        if total is not None:
            payload['total'] = total
        return jsonify(payload)
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>', methods=['GET', 'PATCH', 'DELETE'])
@require_auth
def chamados_manage(ticket_id):
    """Consulta, atualiza status/responsável/prioridade de um chamado ou remove. Requer autenticação.

    `GET` tem DUAS vias de autorização, nesta ordem:

      · **Via A — operacional.** `ticket.view` no workspace do recurso, com o
        mecanismo RBAC 2.0 já existente (`_require_action_in_handler`). É o
        caminho da fila de trabalho da equipe de TI e é inalterado.

      · **Via B — pessoal.** Se, e somente se, a Via A negar, o solicitante do
        próprio chamado pode ler o detalhe: `reportedByUserId == g.user_id`.
        Mesmo critério de identidade do `mine=true` (#331) — o dono vem
        SEMPRE da sessão (`g.user_id`, o `sub` do JWT já validado por
        `@require_auth`) e é comparado com o `reportedByUserId` que o próprio
        servidor gravou na criação. Nada vem da query string, do body ou de
        qualquer parâmetro do cliente.

    Ordenação deliberada:

      · a Via B só é alcançada **depois** do check de workspace acima, então o
        acesso pessoal não atravessa unidade — um chamado de outra unidade é
        barrado antes, com o mesmo 403 de sempre;
      · a Via B só é alcançada **depois** do `ticket.view`, que continua sendo o
        caminho operacional e decide sozinho quando o usuário tem a Action.

    Isto **não é RBAC**: nenhuma Action é criada, `ticket.view`,
    `role_permissions`, `roles`, `memberships`, `membership_overrides` e RLS
    não mudam. É uma regra de acesso ao recurso baseada na identidade
    autenticada — como `mine=true` e como qualquer "minha conta". Ser
    solicitante de um chamado permite ler o próprio detalhe; **não** concede
    acesso à fila operacional, que segue exigindo `ticket.view`.

    Efeito colateral registrado, em vez de escondido: quando a Via B concede,
    a RBAC 2.0 genuinamente negou `ticket.view`, então
    `_require_action_in_handler` já gravou esse `deny` na auditoria. A leitura
    pessoal não é uma concessão da RBAC e não aparece como tal — a auditoria
    permanece fiel à decisão da RBAC.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))

        if request.method == 'GET':
            resp = requests.get(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
                f'&select={CHAMADOS_TICKET_READ_SELECT}',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not resp.ok:
                return jsonify({'error': 'Erro ao buscar chamado'}), 502
            rows = resp.json() or []
            if not rows:
                return jsonify({'error': 'Chamado não encontrado'}), 404
            ticket_ws = rows[0].get('workspace_id') or ''
            if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
                return jsonify({'error': 'Acesso negado a este chamado'}), 403
            # Etapa 6 — workspace do recurso resolvido; enforce ticket.view.
            g.workspace_id = ticket_ws
            err = _require_action_in_handler('ticket.view', scope='workspace',
                                             resource_type='ticket', resource_id=ticket_id)
            if err:
                # ── Via B — acesso pessoal ao PRÓPRIO chamado ──────────────────
                # Só entra quando a Via A (operacional) já negou. O dono do
                # chamado é o `reportedByUserId` gravado pelo servidor na
                # criação (migration 056); o ator é `g.user_id`, o `sub` do JWT
                # validado por `@require_auth`. A comparação é feita aqui, no
                # servidor, e NENHUM dos dois lados vem do request — não há como
                # assumir a identidade de outro usuário.
                #
                # Guardas explícitas porque `str(None or '')` e `str('' or '')`
                # colidem em `''`: sem elas, um chamado anônimo
                # (`reportedByUserId` NULL) casaria com um `g.user_id` vazio.
                actor_id = str(getattr(g, 'user_id', None) or '').strip()
                owner_id = str(rows[0].get('reportedByUserId') or '').strip()
                if not (actor_id and owner_id and actor_id == owner_id):
                    return err
                # Fora daqui: ou o usuário tem `ticket.view` (Via A), ou é o
                # próprio solicitante (Via B). Qualquer outro chamado — de outra
                # pessoa ou anônimo — devolve o 403 original de `err`; chamado de
                # outra unidade nem chega aqui, barrado no check de workspace
                # acima.
            # Filtro de resposta também aqui: o `select=` pede a allowlist ao
            # banco, mas a garantia não depende de o serviço remoto honrá-la.
            return jsonify({'ticket': _project_internal_ticket(rows[0])})

        if request.method == 'DELETE':
            # Verify workspace ownership before delete
            fetch = requests.get(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=workspace_id,photos,ticketNumber,roomName',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not fetch.ok:
                return jsonify({'error': 'Erro ao buscar chamado'}), 502
            rows = fetch.json() or []
            if not rows:
                return jsonify({'error': 'Chamado não encontrado'}), 404
            ticket_ws = rows[0].get('workspace_id') or ''
            if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
                return jsonify({'error': 'Acesso negado a este chamado'}), 403
            # Etapa 6 — workspace do recurso resolvido; enforce ticket.delete
            # ANTES de qualquer side effect (remoção do registro / Cloudinary).
            g.workspace_id = ticket_ws
            err = _require_action_in_handler('ticket.delete', scope='workspace',
                                             resource_type='ticket', resource_id=ticket_id)
            if err:
                return err

            # A1: coleta as fotos (Cloudinary) antes de apagar, para
            # limpeza best-effort após a remoção do registro.
            cloud_urls = []
            ticket_photo = str(rows[0].get('photos') or '').strip()
            if ticket_photo and ticket_photo.startswith('https://res.cloudinary.com/'):
                cloud_urls.append(ticket_photo)
            if rows[0].get('photos'):
                try:
                    ev_resp = requests.get(
                        f'{_SUPABASE_URL}/rest/v1/ticket_events?ticket_id=eq.{quote(ticket_id)}&select=photo_urls',
                        headers=_supabase_headers(),
                        timeout=10,
                    )
                    if ev_resp.ok:
                        for ev in (ev_resp.json() or []):
                            try:
                                urls = json.loads(ev.get('photo_urls') or '[]')
                            except (TypeError, ValueError):
                                urls = []
                            cloud_urls.extend(
                                u for u in urls
                                if isinstance(u, str) and u.startswith('https://res.cloudinary.com/')
                            )
                except Exception as e:
                    logger.warning('DELETE chamado: falha ao consultar eventos fotos: %s', e)

            resp = requests.delete(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}',
                headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
                timeout=10,
            )
            if not resp.ok:
                return jsonify({'error': 'Erro ao remover chamado'}), 502

            # Limpeza best-effort sequencial (nunca falha a resposta do DELETE).
            # O registro já foi removido; se a foto falhar, o purge diário é a 2ª camada
            # (porém não há mais ticket para achá-la — envio de log para rastreio).
            destroyed = 0
            for u in dict.fromkeys(cloud_urls):
                if _cloudinary_destroy(u):
                    destroyed += 1
                else:
                    logger.warning('DELETE chamado %s: falha ao apagar foto no Cloudinary: %s', ticket_id, u)

            # Auditoria do app: remoção de chamado (best-effort).
            record_app_audit(
                workspace_id=ticket_ws,
                actor_id=user.get('id'),
                actor_name=user.get('name'),
                action='deleted',
                entity='ticket',
                entity_id=ticket_id,
                entity_label=f"#{rows[0].get('ticketNumber', '')} · {rows[0].get('roomName', '')}",
                meta={'status': rows[0].get('status') or ''},
            )
            return jsonify({'success': True, 'photos_destroyed': destroyed})

        # PATCH: Verify workspace ownership before any update
        fetch_ws = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=workspace_id,status,assignedToUserId',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch_ws.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        ws_rows = fetch_ws.json() or []
        if not ws_rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket_ws = ws_rows[0].get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403
        # Etapa 6 — workspace do recurso resolvido (nunca o do cliente).
        g.workspace_id = ticket_ws

        # Ownership (sempre ativo): um técnico comum não pode operar um chamado
        # já atribuído a outro técnico. O responsável, o líder/assigner e o super
        # admin podem. Aplicado ANTES de qualquer mutation.
        _current_ticket = {
            'workspace_id': ticket_ws,
            'status': ws_rows[0].get('status'),
            'assignedToUserId': ws_rows[0].get('assignedToUserId') or '',
        }
        err = _enforce_ownership(user, _current_ticket, ticket_ws, ticket_id)
        if err:
            return err

        body = request.get_json() or {}
        updates = {}
        # `archived`, `closedAt` e `closedBy` são DERIVADOS da transição de status
        # e NÃO são campos de escrita do cliente: ficam de fora da allowlist para
        # que o estado de fechamento só possa ser consequência de `status` sob a
        # Action correspondente. A tentativa explícita é tratada abaixo (exige
        # `ticket.close`) em vez de ser silenciosamente aceita.
        for key in ('status', 'assignedTo', 'assignedToUserId', 'problemDescription', 'priority', 'statusNote', 'photos'):
            if key in body:
                updates[key] = body[key]
        if 'priority' in updates and updates['priority'] not in CHAMADOS_PRIORITIES:
            return jsonify({'error': 'Prioridade inválida'}), 400
        # Validação de tamanho de texto nos updates
        for key in ('assignedTo', 'assignedToUserId', 'problemDescription', 'statusNote', 'author'):
            if key in updates and isinstance(updates[key], str):
                err = _validate_field_length(key, updates[key])
                if err:
                    return jsonify({'error': err}), 400
        if 'photos' in updates:
            photos_val = str(updates['photos'] or '').strip()
            if len(photos_val) > 600000:
                return jsonify({'error': 'Foto muito grande'}), 400
            if photos_val and not _is_valid_photo(photos_val):
                return jsonify({'error': 'Foto inválida'}), 400
            # A2: captura a foto atual para, após o PATCH bem-sucedido, apagar
            # a foto antiga do Cloudinary (nunca apaga a nova).
            try:
                fetch_photos = requests.get(
                    f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=photos',
                    headers=_supabase_headers(),
                    timeout=10,
                )
                if fetch_photos.ok:
                    _prev_photo = str((fetch_photos.json() or [{}])[0].get('photos') or '').strip()
                else:
                    _prev_photo = ''
            except Exception as e:
                logger.warning('PATCH chamado: falha ao consultar foto anterior: %s', e)
                _prev_photo = ''
            updates['photos'] = photos_val

        # Estado atual ANTES de calcular as Actions: a Action exigida depende da
        # TRANSIÇÃO (fechar ≠ mudar status; reabrir ≠ mudar status), então o
        # status anterior precisa ser resolvido aqui — e não depois da
        # autorização. Busca apenas leitura, sem side effect.
        status_prev = None
        status_row = None
        if 'status' in updates:
            if updates['status'] not in CHAMADOS_STATUSES:
                return jsonify({'error': 'Status inválido'}), 400
            fetch_status = requests.get(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
                f'&select=status,statusNote,resolvedAt,closedAt,archived',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not fetch_status.ok:
                return jsonify({'error': 'Erro ao buscar chamado'}), 502
            status_row = (fetch_status.json() or [{}])[0]
            status_prev = status_row.get('status')

            # ── Transições de espera/indeferimento (issue #367) ──────────────
            # Validadas ANTES da autorização e de qualquer mutation (fail-closed):
            # o backend valida o ESTADO ATUAL, não confia no cliente (issue §6).
            new_status = updates['status']
            if new_status in CHAMADOS_TRANSITIONS:
                # → em_espera / → indeferido: somente a partir de um estado
                # ATIVO da fila. Sair de resolvido/fechado para cá é inválido
                # (chamado finalizado não é indeferido nem pausado); sair de
                # em_espera direto para indeferido também (primeiro retome).
                if status_prev not in CHAMADOS_TRANSITIONS[new_status]:
                    return jsonify({'error': 'Transição de status inválida'}), 400
            elif status_prev == 'em_espera':
                # De em_espera a ÚNICA saída é a retomada (→ em_atendimento).
                # Qualquer outra transição a partir de em_espera é inválida.
                if new_status != 'em_atendimento':
                    return jsonify({'error': 'Transição inválida — retome o atendimento para sair de Em espera'}), 400
            elif status_prev == 'indeferido':
                # Indeferido é estado FINAL: nenhuma transição de saída
                # (não é reaberto por mudança de status comum).
                return jsonify({'error': 'Transição inválida — chamado indeferido é final'}), 400

            # ── Motivo OBRIGATÓRIO e predefinido (issue #367) ────────────────
            # O cliente envia apenas `reasonCode`; o rótulo é resolvido AQUI.
            # Persistido de forma estruturada (reasonCode/reasonLabel/reasonNote):
            # nunca texto livre para identificar o motivo.
            reason_code = None
            reason_label = None
            reason_note = None
            reason_catalog = CHAMADOS_STATUS_REASONS.get(new_status)
            if reason_catalog is not None:
                body_code = str(body.get('reasonCode') or '').strip()
                if not body_code or body_code not in reason_catalog:
                    return jsonify({'error': 'Motivo obrigatório: selecione um motivo predefinido'}), 400
                reason_code = body_code
                reason_label = reason_catalog[body_code]
                reason_note = str(body.get('reasonNote') or '').strip()
                if len(reason_note) > 500:
                    return jsonify({'error': 'Observação muito longa (máx. 500 caracteres)'}), 400

        # Etapa 6 — PATCH mixed-operation: determinar o conjunto MÍNIMO de Actions
        # exigido pelas operações efetivamente solicitadas e autorizar TODAS
        # ANTES de qualquer mutation (atomicidade). Se qualquer Action for negada,
        # NADA é alterado (403).
        #
        # A Action de status acompanha a TRANSIÇÃO (catálogo RBAC 2.0):
        #   → fechado                       => ticket.close
        #   resolvido/fechado → estado ativo => ticket.reopen
        #   demais mudanças                 => ticket.status
        # `ticket.status` NÃO implica `ticket.close` nem `ticket.reopen`.
        required_actions = set()
        if 'status' in updates:
            new_status = updates['status']
            if new_status == 'fechado':
                required_actions.add('ticket.close')
            elif status_prev in ('resolvido', 'fechado'):
                required_actions.add('ticket.reopen')
            else:
                required_actions.add('ticket.status')
        if 'statusNote' in updates:
            required_actions.add('ticket.status')
        if 'assignedTo' in updates or 'assignedToUserId' in updates:
            required_actions.add('ticket.assign')
        if any(k in updates for k in (
            'problemDescription', 'priority', 'photos'
        )):
            required_actions.add('ticket.edit')
        # Fechamento/arquivamento por campo derivado: o estado de conclusão é
        # sempre consequência de `status`. Se o cliente tentar escrevê-lo
        # diretamente, exige a Action do fechamento — e mesmo assim o campo não é
        # aplicado (fora da allowlist acima). Garante que `ticket.edit` não
        # consiga arquivar/fechar por payload alternativo.
        if any(k in body for k in ('archived', 'closedAt', 'closedBy')):
            required_actions.add('ticket.close')
        for act in sorted(required_actions):
            err = _require_action_in_handler(act, scope='workspace',
                                             resource_type='ticket', resource_id=ticket_id)
            if err:
                return err

        # Atribuição/reatribuição/remoção de responsável = privilégio de assigner.
        # O técnico comum NÃO pode escolher outro técnico, nem remover responsável,
        # nem (por esta rota) auto-atribuir-se — a auto-atribuição (claim) tem rota
        # dedicada e atômica. Bloqueamos sempre, independente da regra de negócio.
        if 'assignedTo' in updates or 'assignedToUserId' in updates:
            if not _is_assigner(user, ticket_ws):
                return _forbidden('Permissão insuficiente para atribuir responsável')

        # Validação UNIFICADA do responsável (P2 + P3 #371): reusa
        # `_resolve_assignee_profile`, a MESMA autoridade da transferência. Não é
        # mais um check de membership local — exige, para o destinatário:
        #   1) membership ATIVA no workspace DO CHAMADO (nunca o workspace ativo
        #      do assigner) — garante isolamento cross-workspace mesmo num PATCH
        #      HTTP manipulado;
        #   2) perfil com `status='active'`;
        #   3) elegibilidade EFETIVA para atender (`ticket.claim`, RBAC 2.0 —
        #      incluindo overrides por membership; migration 038).
        # Assim, o PATCH genérico não pode atribuir a um visualizador, a um cargo
        # de gestão que não atende, a um perfil suspenso nem a alguém de outro
        # campus — a lista do frontend NÃO é a autoridade.
        #
        # String vazia/None = remoção de responsável → NÃO valida destinatário
        # (preserva a semântica atual de unassign); a autorização do caller
        # (`ticket.assign`) já foi verificada acima e continua valendo.
        _new_assignee_id = str(updates.get('assignedToUserId') or '').strip()
        _canonical_name = ''
        if _new_assignee_id:
            _canonical_name, _assignee_err, _assignee_status = _resolve_assignee_profile(
                _new_assignee_id, ticket_ws
            )
            if _assignee_err:
                return _assignee_err, _assignee_status

        prev = None
        assignment_changed = False
        prev_assigned_to = None
        prev_assigned_to_name = ''
        prev_assigned_to_name_is_null = False
        if 'assignedTo' in updates or 'assignedToUserId' in updates:
            # Normalização (revisão corretiva P2): valores vazios ou compostos
            # só de espaços viram '' — nunca uma atribuição inválida como ' '.
            if 'assignedToUserId' in updates:
                updates['assignedToUserId'] = str(updates.get('assignedToUserId') or '').strip()
            if 'assignedTo' in updates:
                updates['assignedTo'] = str(updates.get('assignedTo') or '').strip()

            _new_assignee_id = str(updates.get('assignedToUserId') or '').strip()
            if _new_assignee_id:
                # Atribuição REAL: o nome gravado é o canônico do PERFIL do ID
                # validado (acima) — nunca o enviado pelo cliente. Gravar os
                # DOIS campos nesta MESMA escrita garante que nome e ID
                # correspondem ao mesmo responsável: alterar só o nome ou só o
                # id não deixa mais estados divergentes (novo uid com nome
                # velho, ou nome de um técnico apontando para o id de outro).
                updates['assignedToUserId'] = _new_assignee_id
                updates['assignedTo'] = _canonical_name
            elif updates.get('assignedTo'):
                # Só `assignedTo` (sem ID): a identidade não pode ser validada
                # no servidor — exigir os dois campos juntos nas alterações de
                # responsável.
                return jsonify({'error': 'Informe também o ID do responsável (assignedToUserId)'}), 400
            else:
                # Remoção: limpa os DOIS campos (normaliza remoção parcial —
                # nunca deixa ID sem nome nem nome sem ID).
                updates['assignedToUserId'] = ''
                updates['assignedTo'] = ''

            # Busca o responsável atual (nome E id) para a guarda condicional,
            # a notificação e a consistência nome/id. Guardado em
            # `prev_assigned_to*` ANTES do bloco de status (que reusa a variável
            # `prev`) para montar o PATCH atômico.
            fetch = requests.get(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
                f'&select=assignedTo,assignedToUserId',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not fetch.ok:
                return jsonify({'error': 'Erro ao buscar chamado'}), 502
            prev = (fetch.json() or [{}])[0]
            prev_assigned_to = str(prev.get('assignedToUserId') or '')
            # NULL e '' são o MESMO estado "sem nome" para a DETECÇÃO de
            # mudança, mas a GUARDA preserva a diferença: o PostgREST não casa
            # `assignedTo=eq.` com NULL — quando o valor ORIGINAL do banco é
            # NULL, a guarda usa `assignedTo=is.null` (evita 409 falso em
            # atribuição válida sobre um chamado gravado com NULL).
            _prev_name_raw = prev.get('assignedTo')
            prev_assigned_to_name = '' if _prev_name_raw is None else str(_prev_name_raw)
            prev_assigned_to_name_is_null = _prev_name_raw is None
            assignment_changed = (
                prev_assigned_to != updates['assignedToUserId']
                or prev_assigned_to_name != updates['assignedTo']
            )
            if not assignment_changed:
                # Atribuição SEM mudança semântica (remoção parcial sobre um
                # chamado já sem responsável, ou reatribuição com os mesmos
                # valores): os campos de responsável NÃO vão no payload — sem
                # escrita e sem guardas de atribuição. Elimina o risco de um
                # no-op sobrescrever uma atribuição feita por outro assigner
                # ENTRE a leitura e a escrita: a linha pode ter mudado depois
                # da leitura, e gravar os mesmos valores a rebaixaria
                # (last-write-wins). Pure no-op ⇒ updates vazio ⇒ 400
                # 'Nada para atualizar' antes de qualquer escrita.
                updates.pop('assignedTo', None)
                updates.pop('assignedToUserId', None)
        if 'status' in updates:
            if updates['status'] not in CHAMADOS_STATUSES:
                return jsonify({'error': 'Status inválido'}), 400
            # `status_prev`/`status_row` já foram resolvidos ANTES da autorização
            # (a Action depende da transição). Reaproveitados aqui — sem segunda
            # leitura — para aplicar as marcas de conclusão e detectar a reabertura.
            prev = status_row
            prev_status = status_prev
            status = updates['status']

            if status == 'resolvido':
                updates['resolvedAt'] = datetime.now(timezone.utc).isoformat()
                updates['statusNote'] = ''
            elif status == 'fechado':
                updates['archived'] = True
                updates['closedAt'] = datetime.now(timezone.utc).isoformat()
                updates['statusNote'] = ''
            elif status in ('em_espera', 'indeferido'):
                # Issue #367 — motivo estruturado gravado no chamado. Estado
                # PRÓPRIO: NÃO arquiva (indeferido permanece no histórico como
                # registro, não como arquivado) e NÃO trata como resolvido
                # (resolvedAt não é tocado). `statusNote` existente é preservado.
                updates['reasonCode'] = reason_code
                updates['reasonLabel'] = reason_label
                updates['reasonNote'] = reason_note
            elif prev_status in ('resolvido', 'fechado'):
                # Reabertura: volta ao fluxo ativo e limpa marcas de conclusão
                updates['resolvedAt'] = None
                updates['closedAt'] = None
                updates['closedBy'] = ''
                updates['archived'] = False
            elif prev_status == 'em_espera' and status == 'em_atendimento':
                # Retomada (issue #367): PRESERVA o motivo anterior
                # (reasonCode/reasonLabel/reasonNote ficam intactos) — é o
                # histórico que mostra por que o chamado esteve em espera.
                pass
        elif 'statusNote' in updates:
            # Busca o estado atual para comparar a mensagem e notificar só em mudança
            fetch = requests.get(
                f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=status,statusNote',
                headers=_supabase_headers(),
                timeout=10,
            )
            if not fetch.ok:
                return jsonify({'error': 'Erro ao buscar chamado'}), 502
            prev = (fetch.json() or [{}])[0]
        if not updates:
            return jsonify({'error': 'Nada para atualizar'}), 400
        updates['updatedAt'] = datetime.now(timezone.utc).isoformat()

        # ── Concorrência (issue #367 / #371 P2-B) ─────────────────────────────
        # Transição de status é PATCH CONDICIONAL no banco: só alcança linhas
        # que AINDA estão no `status_prev` lido antes da autorização. Se outro
        # usuário alterou o status no meio (race perdida), o update afeta
        # 0 linhas e este request recebe 409 — mesmo padrão atômico do claim.
        # Sem isso, o último PATCH venceria (last-write-wins) e um chamado
        # poderia ser resolvido e indeferido "ao mesmo tempo".
        #
        # A REATRIBUIÇÃO usa a mesma guarda condicional: quando o responsável
        # muda (`assignment_changed` — por id, por nome OU por remoção), o PATCH
        # só afeta linhas cujo `assignedToUserId`/`assignedTo` atuais ainda são
        # os valores lidos antes. Dois assigners simultâneos disputam a mesma
        # linha; o perdedor afeta 0 linhas → 409, sem sobrescrita silenciosa do
        # vencedor. "Sem responsável" é string vazia (schema TEXT), logo o guard
        # cobre '' E NULL (como no claim) — e, no NOME, a diferença entre o
        # valor original NULL (`assignedTo=is.null`) e string vazia
        # (`assignedTo=eq.`) é preservada, pois `eq.` não casa NULL.
        patch_url = f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
        if 'status' in updates:
            patch_url += f'&status=eq.{quote(status_prev)}'
        if assignment_changed:
            # Guarda ÚNICA e condicional: a alteração combinada (status +
            # atribuição, ou atribuição de nome/id/remoção) casa apenas a linha
            # que AINDA está no estado lido antes. 0 linhas → 409 sem efeitos
            # parciais — nunca uma segunda escrita (sem last-write-wins).
            if prev_assigned_to:
                patch_url += f'&assignedToUserId=eq.{quote(prev_assigned_to)}'
            else:
                patch_url += '&or=(assignedToUserId.is.null,assignedToUserId.eq.)'
            if prev_assigned_to_name != updates['assignedTo']:
                # Preserva a diferença NULL vs '' do valor ORIGINAL do banco:
                # `is.null` casa NULL; `eq.` casa string vazia; valor
                # preenchido usa comparação exata com o escaping do projeto.
                if prev_assigned_to_name_is_null:
                    patch_url += '&assignedTo=is.null'
                elif prev_assigned_to_name == '':
                    patch_url += '&assignedTo=eq.'
                else:
                    patch_url += f'&assignedTo=eq.{quote(prev_assigned_to_name)}'

        resp = requests.patch(
            patch_url,
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json=updates,
            timeout=10,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao atualizar chamado'}), 502
        rows = resp.json()
        if not rows:
            if 'status' in updates or assignment_changed:
                return jsonify({
                    'error': 'Conflito: o chamado foi atualizado por outro usuário. Atualize e tente novamente.'
                }), 409
            return jsonify({'error': 'Chamado não encontrado'}), 404

        ticket = rows[0]

        # Auditoria do app: atualização do chamado (best-effort). Meta descreve
        # os campos alterados sem segredos.
        changed_fields = [
            k for k in ('status', 'statusNote', 'assignedToUserId', 'assignedTo',
                        'priority', 'problemDescription', 'archived', 'photos',
                        'reasonCode')
            if k in updates
        ]
        record_app_audit(
            workspace_id=ticket_ws,
            actor_id=user.get('id'),
            actor_name=user.get('name'),
            action='updated',
            entity='ticket',
            entity_id=ticket_id,
            entity_label=f"#{ticket.get('ticketNumber') or ''} · {ticket.get('roomName') or ''}",
            meta={
                'changes': changed_fields,
                'status': ticket.get('status'),
                'assignedToUserId': ticket.get('assignedToUserId') or '',
                'reassigned': assignment_changed,
            },
        )

        # A2: após PATCH bem-sucedido com troca de foto, apaga a foto antiga
        # do Cloudinary (best-effort, nunca bloqueia o PATCH, nunca apaga a nova).
        if 'photos' in updates and _prev_photo:
            new_photo = str(updates.get('photos') or '').strip()
            if (
                _prev_photo != new_photo
                and _prev_photo.startswith('https://res.cloudinary.com/')
                and _cloudinary_destroy(_prev_photo)
            ):
                pass
            elif _prev_photo != new_photo:
                logger.warning(
                    'PATCH chamado %s: falha ao apagar foto antiga no Cloudinary: %s',
                    ticket_id,
                    _prev_photo,
                )

        if assignment_changed and ticket.get('assignedToUserId'):
            # Push direto ao técnico atribuído (filtro por user_id no _target_subs).
            _notify_ticket_assigned(ticket)
        if prev is not None and ('status' in updates or 'statusNote' in updates):
            changed = ('status' in updates and prev.get('status') != ticket.get('status')) or (
                'statusNote' in updates and prev.get('statusNote') != ticket.get('statusNote')
            )
            if changed:
                _notify_ticket_status(ticket)
                # Issue #367 — o motivo estruturado vai no evento somente na
                # transição PARA um estado com motivo (em_espera/indeferido).
                # Na retomada e nas demais transições o evento não carrega
                # motivo: o conteúdo prefere a observação e, depois, o rótulo
                # do status (mesma cadeia de fallback do fluxo antigo).
                note = str(body.get('statusNote') or ticket.get('statusNote') or '').strip()
                if ticket.get('status') in CHAMADOS_STATUS_REASONS:
                    ev_reason_code = ticket.get('reasonCode')
                    ev_reason_label = ticket.get('reasonLabel')
                    content = note or (ev_reason_label or '') or CHAMADOS_STATUS_LABELS.get(
                        ticket.get('status', ''), ticket.get('status', '')
                    )
                else:
                    ev_reason_code = None
                    ev_reason_label = None
                    content = note or CHAMADOS_STATUS_LABELS.get(
                        ticket.get('status', ''), ticket.get('status', '')
                    )
                author = str(user.get('name') or '').strip() or 'Sistema'
                _record_ticket_event(
                    ticket_id,
                    ticket.get('workspace_id'),
                    'status',
                    content=content,
                    author=author,
                    reason_code=ev_reason_code,
                    reason_label=ev_reason_label,
                    new_status=ticket.get('status'),
                )
        # Grava o status terminal no PostgreSQL para detecção de reabertura futura.
        # Best-effort: falha silenciosa se o store estiver indisponível.
        if 'status' in updates:
            _new_status = str(updates.get('status') or '')
            if _new_status in ('resolvido', 'fechado', 'indeferido'):
                _record_terminal_status(ticket_id, _new_status)

        # Reabertura sem responsável: agenda novo ciclo no modo opt-in.
        # Não reagendar a cada edição e nunca agendar quando atribuído.
        if (('status' in updates and status_prev != 'aberto'
             and ticket.get('status') == 'aberto')
                or (assignment_changed and not ticket.get('assignedToUserId')
                    and ticket.get('status') == 'aberto')):
            if _schedule_chamado_workflow(ticket):
                # Reabertura/desatribuição pode não criar Push para usuário
                # logado: o Workflow precisa do próprio wake-up imediato.
                _request_tick_for_chamados_event(
                    _chamados_event_id('workflow-rescheduled', ticket)
                )

        # `ticket` aqui é a representação COMPLETA devolvida pelo PATCH
        # (Prefer: return=representation). Filtra pela allowlist interna antes
        # de responder — a linha crua não atravessa a API.
        return jsonify({'ticket': _project_internal_ticket(ticket)})

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


def _aggregate_ticket_reports(rows, service_minutes_by_ticket=None, assignment_minutes_by_ticket=None):
    """Agrega chamados do período em métricas para a página de relatórios."""
    total = len(rows)
    by_status = {}
    by_priority = {}
    by_category = {}
    by_area = {}
    by_room = {}
    tech = {}
    resolution_total_ms = 0
    resolution_count = 0
    service_total_minutes = 0
    service_count = 0
    assignment_total_minutes = 0
    assignment_count = 0
    rating_sum = 0
    rating_count = 0
    rating_distribution = {str(star): 0 for star in range(1, 6)}
    by_month = {}
    ticket_summaries = []
    service_minutes_by_ticket = service_minutes_by_ticket or {}
    assignment_minutes_by_ticket = assignment_minutes_by_ticket or {}

    for t in rows:
        status = t.get('status') or 'aberto'
        by_status[status] = by_status.get(status, 0) + 1
        priority = t.get('priority') or 'normal'
        by_priority[priority] = by_priority.get(priority, 0) + 1
        category = t.get('problemCategory') or 'Outros'
        by_category[category] = by_category.get(category, 0) + 1
        area = t.get('problemArea') or ''
        if area:
            by_area[area] = by_area.get(area, 0) + 1
        room = t.get('roomName') or ''
        if room:
            by_room[room] = by_room.get(room, 0) + 1
        name = (t.get('assignedTo') or '').strip()
        created_at = t.get('createdAt')
        start_dt = _parse_iso(created_at, 'createdAt') if created_at else None
        end_dt = _parse_iso(t.get('resolvedAt'), 'resolvedAt') if t.get('resolvedAt') else None
        resolution_minutes = round((end_dt - start_dt).total_seconds() / 60) if start_dt and end_dt else None
        if created_at:
            month = str(created_at)[:7]
            by_month.setdefault(month, {'created': 0, 'resolved': 0})['created'] += 1
        if t.get('resolvedAt'):
            resolved_month = str(t['resolvedAt'])[:7]
            by_month.setdefault(resolved_month, {'created': 0, 'resolved': 0})['resolved'] += 1
        ticket_summaries.append({
            'id': t.get('id'), 'ticketNumber': t.get('ticketNumber'), 'status': status,
            'priority': priority, 'workspaceId': t.get('workspace_id'),
            'category': category, 'area': area, 'roomName': room, 'technician': name,
            'createdAt': created_at, 'resolvedAt': t.get('resolvedAt'),
            'rating': t.get('feedbackRating'), 'comment': (t.get('feedbackComment') or '').strip(), 'feedbackAt': t.get('feedbackAt'),
            'resolutionMinutes': resolution_minutes,
            'serviceMinutes': service_minutes_by_ticket.get(str(t.get('id'))),
            'timeToAssignedMinutes': assignment_minutes_by_ticket.get(str(t.get('id'))),
        })
        assigned_minutes = assignment_minutes_by_ticket.get(str(t.get('id')))
        if assigned_minutes is not None:
            assignment_total_minutes += assigned_minutes
            assignment_count += 1

        if name:
            # Agrupa variações de caixa/espaçamento do mesmo nome e mantém uma apresentação consistente.
            display_name = ' '.join(name.split())
            key = display_name.casefold()
            row = tech.setdefault(key, {'name': display_name, 'open': 0, 'resolved': 0, 'total': 0, 'resolutionMs': 0, 'ratingSum': 0, 'ratingCount': 0, 'reviews': [], 'serviceMinutes': 0, 'serviceCount': 0, 'assignmentMinutes': 0, 'assignmentCount': 0})
            row['total'] += 1
            if status in ('aberto', 'a_caminho', 'em_atendimento'):
                row['open'] += 1
            if status in ('resolvido', 'fechado') or t.get('resolvedAt'):
                row['resolved'] += 1
            if t.get('resolvedAt') and t.get('createdAt'):
                try:
                    row['resolutionMs'] += (_parse_iso(t['resolvedAt'], 'resolvedAt') - _parse_iso(t['createdAt'], 'createdAt')).total_seconds() * 1000
                except Exception:
                    pass
            service_minutes = service_minutes_by_ticket.get(str(t.get('id')))
            if service_minutes is not None:
                row['serviceMinutes'] += service_minutes
                row['serviceCount'] += 1
            assigned_minutes = assignment_minutes_by_ticket.get(str(t.get('id')))
            if assigned_minutes is not None:
                row['assignmentMinutes'] += assigned_minutes
                row['assignmentCount'] += 1
            rating = t.get('feedbackRating')
            if rating:
                try:
                    rating_value = float(rating)
                    row['ratingSum'] += rating_value
                    row['ratingCount'] += 1
                    row['reviews'].append({
                        'rating': int(rating_value),
                        'comment': (t.get('feedbackComment') or '').strip(),
                        'ticketNumber': t.get('ticketNumber'),
                        'feedbackAt': t.get('feedbackAt'),
                    })
                except (TypeError, ValueError):
                    pass

        if t.get('resolvedAt') and t.get('createdAt'):
            try:
                ms = _parse_iso(t['resolvedAt'], 'resolvedAt') - _parse_iso(t['createdAt'], 'createdAt')
                resolution_total_ms += ms.total_seconds() * 1000
                resolution_count += 1
            except Exception:
                pass

        service_minutes = service_minutes_by_ticket.get(str(t.get('id')))
        if service_minutes is not None:
            service_total_minutes += service_minutes
            service_count += 1

        rating = t.get('feedbackRating')
        if rating:
            try:
                rating_sum += float(rating)
                rating_count += 1
                star_key = str(max(1, min(5, int(float(rating)))))
                rating_distribution[star_key] += 1
            except (TypeError, ValueError):
                pass

    by_technician = []
    for row in tech.values():
        by_technician.append({
            'name': row['name'],
            'open': row['open'],
            'resolved': row['resolved'],
            'total': row['total'],
            'avgResolutionHours': round(row['resolutionMs'] / row['resolved'] / 3600000, 1) if row['resolved'] else None,
            'avgResolutionMinutes': round(row['resolutionMs'] / row['resolved'] / 60000) if row['resolved'] else None,
            'rating': round(row['ratingSum'] / row['ratingCount'], 2) if row['ratingCount'] else None,
            'ratingCount': row['ratingCount'],
            'reviews': row['reviews'],
            'avgServiceMinutes': round(row['serviceMinutes'] / row['serviceCount']) if row['serviceCount'] else None,
            'avgTimeToAssignedMinutes': round(row['assignmentMinutes'] / row['assignmentCount']) if row['assignmentCount'] else None,
        })
    by_technician.sort(key=lambda r: -r['total'])

    return {
        'total': total,
        'byStatus': by_status,
        'byPriority': by_priority,
        'byCategory': by_category,
        'byArea': by_area,
        'byRoom': sorted(by_room.items(), key=lambda kv: -kv[1]),
        'byTechnician': by_technician,
        'tickets': ticket_summaries,
        'byMonth': [{'month': month, **counts} for month, counts in sorted(by_month.items())],
        'avgResolutionHours': round(resolution_total_ms / resolution_count / 3600000, 1) if resolution_count else None,
        'avgResolutionMinutes': round(resolution_total_ms / resolution_count / 60000) if resolution_count else None,
        'avgServiceMinutes': round(service_total_minutes / service_count) if service_count else None,
        'avgTimeToAssignedMinutes': round(assignment_total_minutes / assignment_count) if assignment_count else None,
        'feedback': {'count': rating_count, 'average': round(rating_sum / rating_count, 2) if rating_count else None, 'byRating': rating_distribution},
    }


def _parse_iso(value, label):
    try:
        s = value.replace('Z', '+00:00') if isinstance(value, str) else ''
        return datetime.fromisoformat(s)
    except (ValueError, TypeError):
        return None


def _service_minutes_by_ticket(rows, events):
    """Tempo acumulado em `em_atendimento`, baseado em transições de status registradas."""
    legacy_status = {
        'Aguardando técnico': 'aberto', 'Técnico a caminho': 'a_caminho',
        'Atendendo agora': 'em_atendimento', 'Em espera': 'em_espera',
        'Chamado resolvido': 'resolvido', 'Chamado indeferido': 'indeferido',
        'Chamado concluído': 'fechado',
    }
    tickets = {str(row.get('id')): row for row in rows if row.get('id')}
    timeline = {}
    for event in events:
        ticket_id = str(event.get('ticket_id') or '')
        at = _parse_iso(event.get('createdAt'), 'createdAt')
        status = event.get('newStatus') or legacy_status.get(str(event.get('content') or '').strip())
        if ticket_id in tickets and at and status:
            timeline.setdefault(ticket_id, []).append((at, status))
    now = datetime.now(timezone.utc)
    durations = {}
    for ticket_id, ticket in tickets.items():
        ordered = sorted(timeline.get(ticket_id, []), key=lambda item: item[0])
        active_since = None
        elapsed = 0.0
        for at, status in ordered:
            if active_since is not None and status != 'em_atendimento':
                elapsed += max(0.0, (at - active_since).total_seconds())
                active_since = None
            if status == 'em_atendimento' and active_since is None:
                active_since = at
        if active_since is not None and ticket.get('status') == 'em_atendimento':
            end = _parse_iso(ticket.get('resolvedAt'), 'resolvedAt') or now
            elapsed += max(0.0, (end - active_since).total_seconds())
        durations[ticket_id] = round(elapsed / 60) if ordered else None
    return durations


def _time_to_first_assignment_minutes(rows, events):
    assignments = {}
    for event in events:
        if event.get('type') != 'atribuicao':
            continue
        ticket_id = str(event.get('ticket_id') or '')
        at = _parse_iso(event.get('createdAt'), 'createdAt')
        if ticket_id and at and (ticket_id not in assignments or at < assignments[ticket_id]):
            assignments[ticket_id] = at
    result = {}
    for row in rows:
        ticket_id = str(row.get('id') or '')
        created = _parse_iso(row.get('createdAt'), 'createdAt')
        assigned = assignments.get(ticket_id)
        result[ticket_id] = max(0, round((assigned - created).total_seconds() / 60)) if created and assigned else None
    return result


@_route_once('/api/chamados/reports', methods=['GET'])
@require_auth
def chamados_reports():
    """Relatório de chamados (agregação no servidor). Período via from/to (ISO).

    Métricas: total, por status/prioridade/categoria/área/sala, por técnico,
    tempo médio de resolução e satisfação. Fonte: Supabase (chamados_tickets).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = [str(w) for w in (user.get('workspace_ids') or [])]

        now = datetime.now(timezone.utc)
        from_iso = request.args.get('from') or (now - timedelta(days=30)).isoformat()
        to_iso = request.args.get('to') or now.isoformat()
        from_dt = _parse_iso(from_iso, 'from')
        to_dt = _parse_iso(to_iso, 'to')
        if not from_dt or not to_dt:
            return jsonify({'error': 'Período inválido (use ISO, ex.: 2026-06-01T00:00:00Z)'}), 400
        if from_dt > to_dt:
            return jsonify({'error': 'from deve ser anterior a to'}), 400

        url = (
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?select=id,status,priority,problemCategory,problemArea,roomName,assignedTo,createdAt,resolvedAt,feedbackRating,feedbackComment,feedbackAt,ticketNumber,workspace_id'
            f'&createdAt=gte.{quote(from_iso)}&createdAt=lte.{quote(to_iso)}'
        )
        filter_status = str(request.args.get('status') or '').strip()
        filter_technician = str(request.args.get('technician') or '').strip()
        filter_category = str(request.args.get('category') or '').strip()
        if filter_status:
            if filter_status not in CHAMADOS_STATUSES:
                return jsonify({'error': 'Status inválido'}), 400
            url += f'&status=eq.{quote(filter_status, safe="")}'
        if filter_technician:
            url += f'&assignedTo=eq.{quote(filter_technician, safe="")}'
        if filter_category:
            url += f'&problemCategory=eq.{quote(filter_category, safe="")}'
        workspace_id = request.args.get('workspace_id')
        if workspace_id:
            if not is_super_admin and workspace_id not in user_ws_ids:
                return jsonify({'error': 'Acesso negado a este workspace'}), 403
            # Filtro explícito: o workspace do request (já validado como membro)
            # é o escopo real, e `ticket.report` é a autoridade.
            if not is_super_admin:
                g.workspace_id = workspace_id
                err = _require_action_in_handler('ticket.report', scope='workspace',
                                                 resource_type='ticket')
                if err:
                    return err
            url += f'&workspace_id=eq.{quote(workspace_id)}'
        elif not is_super_admin:
            if not user_ws_ids:
                report = _aggregate_ticket_reports([])
                report['period'] = {'from': from_iso, 'to': to_iso}
                return jsonify({'report': report})
            # Sem filtro: só agregam os workspaces onde o usuário tem
            # `ticket.report`. Membership sozinho não autoriza o relatório.
            reportable = [w for w in user_ws_ids
                          if rbac_two_can(user, w, 'ticket.report', 'workspace')]
            if not reportable:
                return _forbidden('Permissão insuficiente')
            if len(reportable) == 1:
                url += f'&workspace_id=eq.{quote(reportable[0])}'
            else:
                ws_filter = ','.join(f'"{w}"' for w in reportable)
                url += f'&workspace_id=in.({quote(ws_filter)})'

        resp = requests.get(url, headers=_supabase_headers(), timeout=15)
        if not resp.ok:
            return jsonify({'error': 'Erro ao gerar relatório'}), 502

        rows = resp.json() or []
        events = []
        ticket_ids = [str(row.get('id') or '') for row in rows if row.get('id')]
        if ticket_ids:
            event_url = (
                f'{_SUPABASE_URL}/rest/v1/ticket_events?select=ticket_id,type,newStatus,content,createdAt'
                f'&type=in.(status,atribuicao)&ticket_id=in.({quote(",".join(ticket_ids), safe="")})'
            )
            try:
                event_resp = requests.get(event_url, headers=_supabase_headers(), timeout=15)
                if event_resp.ok:
                    events = event_resp.json() or []
            except Exception:
                logger.warning('Não foi possível carregar eventos de status para o relatório')
        service_minutes = _service_minutes_by_ticket(rows, events)
        assignment_minutes = _time_to_first_assignment_minutes(rows, events)
        report = _aggregate_ticket_reports(rows, service_minutes, assignment_minutes)
        report['period'] = {'from': from_iso, 'to': to_iso}
        return jsonify({'report': report})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ──────────────────────────────────────────────────────────────────────────────
# Endpoints públicos do chamado (acesso do professor via tracking token)
# ──────────────────────────────────────────────────────────────────────────────
#
# O professor NÃO é autenticado — ele prova posse do chamado através do
# tracking token (hash SHA-256 validado pelo decorator). O ticket_id é SEMPRE
# derivado do token em g.tracking_ticket; nunca confiamos em ticket_id enviado
# pelo cliente. RLS permanece fechado; estas rotas são a única porta pública.

def _project_public_ticket(t: dict) -> dict:
    """Projeção segura do chamado para o professor (sem campos internos)."""
    # Nome de exibição associado ao responsável validado pelo servidor.
    # Não exponha o UUID, e-mail, perfil ou o campo interno de atribuição.
    technician_name = str(t.get('assignedTo') or '').strip() if t.get('assignedToUserId') else ''
    return {
        'technicianName': technician_name or None,
        'id': t.get('id'),
        'ticketNumber': t.get('ticketNumber'),
        'status': t.get('status'),
        'roomName': t.get('roomName'),
        'problemCategory': t.get('problemCategory'),
        'problemArea': t.get('problemArea'),
        'problemDescription': t.get('problemDescription'),
        'reportedBy': t.get('reportedBy'),
        'photos': t.get('photos'),
        'feedbackRating': t.get('feedbackRating'),
        # A avaliação do professor é DELE: devolvê-la é o que permite à tela
        # "Avaliação enviada" mostrar o comentário e a data que a própria pessoa
        # escreveu. Sem estes dois campos o card existia mas nunca renderizava.
        'feedbackComment': t.get('feedbackComment'),
        'feedbackAt': t.get('feedbackAt'),
        'createdAt': t.get('createdAt'),
        'updatedAt': t.get('updatedAt'),
        'closedAt': t.get('closedAt'),
        # Motivo estruturado da espera/indeferimento (#367): é o que permite à
        # consulta do solicitante mostrar CHAMADO INDEFERIDO + motivo +
        # observação, sem apresentar indeferimento como chamado resolvido.
        'reasonCode': t.get('reasonCode'),
        'reasonLabel': t.get('reasonLabel'),
        'reasonNote': t.get('reasonNote'),
    }


@_route_once('/api/public/chamados/<tracking_token>', methods=['GET'])
@require_tracking_token
def public_chamados_detail(tracking_token):
    """Status + dados básicos do chamado, acessível apenas com o token do próprio chamado."""
    ticket = g.tracking_ticket
    resp = requests.get(
        f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket["id"])}&select=*',
        headers=_supabase_headers(),
        timeout=10,
    )
    if not resp.ok or not resp.json():
        return jsonify({'error': 'Chamado não encontrado'}), 404
    return jsonify({'ticket': _project_public_ticket(resp.json()[0])})


@_route_once('/api/public/chamados/<tracking_token>/events', methods=['GET'])
@require_tracking_token
def public_chamados_events(tracking_token):
    """Timeline do chamado, acessível apenas com o token do próprio chamado."""
    ticket = g.tracking_ticket
    resp = requests.get(
        f'{_SUPABASE_URL}/rest/v1/ticket_events?ticket_id=eq.{quote(ticket["id"])}'
        f'&order=createdAt.desc&select=id,type,content,author,photo_urls,createdAt,reasonCode,reasonLabel',
        headers=_supabase_headers(),
        timeout=10,
    )
    if not resp.ok:
        return jsonify({'error': 'Erro ao carregar o histórico'}), 502
    events = []
    for ev in (resp.json() or []):
        try:
            urls = json.loads(ev.get('photo_urls') or '[]')
        except (TypeError, ValueError):
            urls = []
        # reasonCode/reasonLabel saem para o histórico registrar o motivo
        # estruturado da espera/indeferimento (#367) — mesma projeção da
        # timeline interna.
        events.append({
            'id': ev.get('id'),
            'type': ev.get('type'),
            'content': ev.get('content'),
            'author': ev.get('author'),
            'photos': urls if isinstance(urls, list) else [],
            'createdAt': ev.get('createdAt'),
            'reasonCode': ev.get('reasonCode'),
            'reasonLabel': ev.get('reasonLabel'),
        })
    return jsonify({'events': events})


def _parse_feedback_rating(raw):
    """Normaliza a nota recebida para 1..5; qualquer outra coisa devolve 0.

    Aceita SOMENTE um inteiro de 1 a 5 — inclusive quando chega como string
    numérica (`"5"`), comportamento que o fluxo público já tinha. Rejeita:
      · booleanos: `True`/`False` são subtipo de `int` em Python e, sem a guarda
        explícita, `True` viraria silenciosamente a nota 1;
      · frações (`4.5`, `5.0001`); floats inteiros (`5.0`) continuam aceitos,
        como antes;
      · `NaN`/`Infinity`/`-Infinity`: `int(nan)` levanta `ValueError` e
        `int(inf)` levanta `OverflowError` — antes essas exceções escapavam e
        viravam HTTP 500; agora devolvem 0;
      · qualquer tipo incompatível (lista, dicionário, `None`, etc.).

    Nunca lança: 0 é sempre transformado em HTTP 400 pelo chamador
    (`_write_chamado_feedback`), que restringe de novo a `{1,2,3,4,5}`.
    """
    if isinstance(raw, bool):
        return 0
    if isinstance(raw, float):
        if not math.isfinite(raw) or not raw.is_integer():
            return 0
        raw = int(raw)
    if isinstance(raw, int):
        value = raw
    else:
        try:
            value = int(raw)
        except (TypeError, ValueError, OverflowError):
            return 0
    return value if 1 <= value <= 5 else 0


def _write_chamado_feedback(ticket_id, body):
    """NÚCLEO COMPARTILHADO da gravação de feedback (issue #370, caminho C).

    Os DOIS caminhos — público (`POST /api/public/chamados/<token>/feedback`) e
    autenticado (`POST /api/chamados/<id>/feedback`) — escrevem por AQUI. A
    diferença entre eles é só COMO provam o direito ao chamado (token vs.
    `reportedByUserId == g.user_id`), decidido por quem chama ANTES desta função.
    A regra de elegibilidade, a validação da nota/comentário e a condição
    atômica do PATCH são as mesmas, então a corrida entre os dois caminhos não
    permite avaliação dupla.

    - Só grava em `resolvido`/`fechado` (gate rápido; a condição REAL de estado
      vai na mesma escrita, abaixo).
    - Uma única vez: já avaliado → 409.
    - Atômico: o PATCH é condicional a `feedbackRating=is.null` E a
      `status=in.(resolvido,fechado)`. Duas requisições concorrentes (inclusive
      uma pública e uma autenticada) resolvem no banco: só a PRIMEIRA grava; a
      perdedora afeta 0 linhas → 409. Reaberto entre a leitura e a escrita: a
      condição de status deixa de casar → 0 linhas → 409. Nunca reporta sucesso
      sem linha afetada.

    Devolve `(linha_gravada, None)` em sucesso ou `(None, (resposta, status))`
    em falha.
    """
    fetch = requests.get(
        f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=status,feedbackRating',
        headers=_supabase_headers(),
        timeout=10,
    )
    if not fetch.ok or not fetch.json():
        return None, (jsonify({'error': 'Chamado não encontrado'}), 404)
    full = fetch.json()[0]

    if full.get('status') not in ('resolvido', 'fechado'):
        return None, (jsonify({'error': 'Só é possível avaliar após a resolução do chamado'}), 403)
    if full.get('feedbackRating') is not None:
        return None, (jsonify({'error': 'Chamado já avaliado'}), 409)

    # Corpo precisa ser um objeto JSON. Um corpo que não seja dict (lista,
    # string, número, booleano) não tem `.get` e, sem esta guarda, estouraria
    # AttributeError → HTTP 500; tratado como sem nota → 400.
    if not isinstance(body, dict):
        body = {}
    rating = _parse_feedback_rating(body.get('rating'))
    if rating not in (1, 2, 3, 4, 5):
        return None, (jsonify({'error': 'Nota inválida (1 a 5)'}), 400)
    comment = str(body.get('comment') or '').strip()[:500]

    now = datetime.now(timezone.utc).isoformat()
    resp = requests.patch(
        f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
        f'&feedbackRating=is.null&status=in.(resolvido,fechado)',
        headers={**_supabase_headers(), 'Prefer': 'return=representation'},
        json={
            'feedbackRating': rating,
            'feedbackComment': comment,
            'feedbackAt': now,
            'updatedAt': now,
        },
        timeout=10,
    )
    if not resp.ok:
        return None, (jsonify({'error': 'Erro ao registrar o feedback'}), 502)
    rows = resp.json() or []
    if not rows:
        # Race perdida (outra requisição gravou a primeira avaliação) OU o
        # chamado saiu do estado elegível entre a leitura e a escrita. Em ambos
        # os casos a condição atômica deixou de casar e NADA foi gravado.
        return None, (jsonify({'error': 'Chamado já avaliado ou não está mais disponível para avaliação'}), 409)
    return rows[0], None


@_route_once('/api/public/chamados/<tracking_token>/feedback', methods=['POST'])
@require_tracking_token
def public_chamados_feedback(tracking_token):
    """Registra feedback (1-5) do professor para o próprio chamado (caminho A).

    O ticket é derivado do TOKEN, nunca do corpo da requisição. A validação e a
    gravação ATÔMICA ficam no núcleo compartilhado `_write_chamado_feedback`
    (issue #370), o mesmo usado pelo caminho autenticado — assim os dois não
    divergem na regra de elegibilidade nem na proteção contra avaliação dupla:
      · só `resolvido`/`fechado`;
      · uma única vez (já avaliado → 409);
      · PATCH condicional a `feedbackRating=is.null` E
        `status=in.(resolvido,fechado)`: corrida (inclusive com o caminho
        autenticado) e reabertura resolvem no banco, 0 linhas → 409.
    """
    ticket = g.tracking_ticket
    row, error = _write_chamado_feedback(ticket['id'], request.get_json() or {})
    if error:
        return error
    return jsonify({'ticket': _project_public_ticket(row)})


@_route_once('/api/public/chamados/<tracking_token>/subscribe', methods=['POST'])
@require_tracking_token
def public_chamados_subscribe(tracking_token):
    """Registra push do professor para o próprio chamado (escopo limitado ao token)."""
    # O cliente Redis legado não é mais necessário: a disponibilidade é do
    # store de inscrições (PostgreSQL em produção, fake nos testes).
    if not _push_store_available():
        return jsonify({'error': 'Store de inscrições não configurado'}), 500
    ticket = g.tracking_ticket
    body = request.get_json() or {}
    endpoint = body.get('endpoint', '')
    if not endpoint:
        return jsonify({'error': 'endpoint é obrigatório'}), 400

    sub = {
        'key': hashlib.sha256(endpoint.encode()).hexdigest(),
        'endpoint': endpoint,
        'expirationTime': body.get('expirationTime'),
        'keys': body.get('keys') or {},
    }
    subs = [s for s in _chamado_subs(ticket['id']) if s.get('endpoint') != endpoint]
    subs.append(sub)
    _save_chamado_subs(ticket['id'], subs)
    return jsonify({'status': 'ok', 'count': len(subs)})


@_route_once('/api/chamados/push/test', methods=['POST'])
@require_auth
def chamados_push_test():
    """Envia uma push de teste para o próprio usuário logado (módulo chamados).

    Qualquer usuário autenticado pode testar o PRÓPRIO dispositivo — o envio é
    estritamente pessoal (user_id do JWT, escopo do módulo chamados) e não
    expõe dados de outros usuários nem dispara pushes em massa. Os gates de
    super admin continuam em /api/push/send e /api/push/test (envio global).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user_id = g.user_id

        subs = _target_subs(module='chamados', user_id=user_id)
        if not subs:
            return jsonify({
                'sent': 0,
                'total': 0,
                'message': 'Nenhuma inscrição push encontrada para este usuário. Ative as notificações primeiro.',
            })

        title = 'Teste de notificação — Chamados'
        body = 'Push funcionando! Você receberá avisos de novos chamados. 🔔'
        sent = 0
        for sub in subs:
            if _push_outcome(
                push_notify(sub, title, body, url='/chamados')
            ) == PUSH_ACCEPTED:
                sent += 1
        print(f"[chamados] push de teste: {sent}/{len(subs)} enviados (user={user_id})")
        return jsonify({'sent': sent, 'total': len(subs)})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ── Lembretes de chamados não assumidos ──────────────────────────────────────

# Intervalo fixo entre lembretes: 2 minutos (120 segundos).
# Preparado para futura configuração por workspace (sem tela de configuração ainda).
REMINDER_INTERVAL_SECONDS = 120

# TTL do estado do lembrete no PostgreSQL: limpa automaticamente chamados antigos.
REMINDER_STATE_TTL_SECONDS = 7 * 24 * 3600  # 7 dias

# TTL do lock de concorrência. Não é assumido que 30s bastam para percorrer
# todo o histórico: o lock é renovado antes de cada operação externa e cada
# escrita/leitura de estado é "fenciada" pelo token de posse.
REMINDER_LOCK_TTL_SECONDS = 120

# Teto real de processamento por chamado. O lock é renovado durante o ciclo,
# mas nenhum worker pode ficar ativo além deste limite: assim a chamada externa
# mais longa (push) tampouco pode consumir o TTL inteiro sem renovação.
REMINDER_MAX_EXECUTION_SECONDS = 90

# Timeout explícito do Web Push. A biblioteca aceita `timeout`; passá-lo evita
# que uma única requisição travada mantenha o worker ativo indefinidamente.
REMINDER_PUSH_TIMEOUT_SECONDS = 20

# Máximo de lembretes por chamado antes de parar (evita notificações infinitas).
# Validação estrita no Python e nas RPCs PostgreSQL; manter sincronizado.
REMINDER_MAX_COUNT = 10

# Teto de segurança da geração de transição. Valores acima disso são corrupção
# ou abuso e devem falhar fechado — nunca ser normalizados para zero.
REMINDER_GENERATION_MAX = 1_000_000_000

# TTL da marca individual: nunca menor que o TTL do estado/ciclo, senão um
# ciclo incompleto poderia "esquecer" sucessos antigos e reenviá-los. As marcas
# não são apagadas como parte da lógica — a limpeza é apenas manutenção.
REMINDER_SENT_MARK_TTL_SECONDS = 7 * 24 * 3600  # 7 dias (mesmo TTL do estado)

# Status conhecidos do módulo de chamados. Qualquer `newStatus` fora desta
# allowlist invalida o histórico (fail-closed) em vez de ser ignorado.
REMINDER_KNOWN_STATUSES = frozenset(CHAMADOS_STATUSES)

# Fallback conservador para eventos gravados antes da migration 101, que
# preenchiam apenas `content`. Espelha o mapa usado pelo relatório de chamados
# (`_service_minutes_by_ticket`); texto arbitrário NÃO vira status.
REMINDER_LEGACY_STATUS_BY_CONTENT = {
    'Aguardando técnico': 'aberto',
    'Técnico a caminho': 'a_caminho',
    'Atendendo agora': 'em_atendimento',
    'Em espera': 'em_espera',
    'Chamado resolvido': 'resolvido',
    'Chamado indeferido': 'indeferido',
    'Chamado concluído': 'fechado',
}

# Limitação do schema atual: ticket_events não tem coluna sequencial
# confiável (createdAt vem de NOW() e id é UUID aleatório). O UUID é usado
# apenas como cursor de paginação/identificador de ciclo, nunca como relógio.
# Quando um terminal e sua reabertura compartilham o mesmo createdAt, a
# consulta é considerada inconclusiva. Proposta separada (NÃO executada):
# migration com seq BIGINT IDENTITY, previousStatus e is_reopening.
#
# Paginação da consulta a ticket_events. O tamanho da página é apenas um
# parâmetro de transporte: a busca percorre todas as páginas necessárias.
REMINDER_EVENT_PAGE_SIZE = 100
REMINDER_EVENT_MAX_PAGES = 1000  # teto de segurança (100 mil eventos)

# Verificação leve por destinatário: uma única página com os eventos mais
# recentes basta para detectar novo terminal/reabertura durante a onda, sem
# repetir a leitura completa por destinatário. O snapshot completo (duas
# passagens) é feito UMA vez por chamado, antes do loop de envio.
REMINDER_TIP_PAGE_SIZE = 2

# Estados possíveis da consulta ao histórico de status.
# São distintos de propósito: `[]` (consulta válida e vazia) não pode ser
# tratado como falha, e falha não pode ser tratada como histórico vazio.
_TICKET_HISTORY_EMPTY = 'empty'
_TICKET_HISTORY_AVAILABLE = 'available'
_TICKET_HISTORY_INCONCLUSIVE = 'inconclusive'


class _TicketEventHistory:
    """Resultado explícito da consulta ao histórico de status de um chamado."""

    __slots__ = ('state', 'rows')

    def __init__(self, state: str, rows=None):
        self.state = state
        self.rows = tuple(rows or ())

    @property
    def available(self) -> bool:
        return self.state == _TICKET_HISTORY_AVAILABLE

    @property
    def inconclusive(self) -> bool:
        return self.state == _TICKET_HISTORY_INCONCLUSIVE


def _reminder_state_key(ticket_id: str) -> str:
    return f'chamado:reminder:state:{ticket_id}'


def _reminder_lock_key(ticket_id: str) -> str:
    return f'chamado:reminder:lock:{ticket_id}'


def _valid_reminder_count(value) -> bool:
    """Validação estrita de `reminder_count` (espelho do Lua `reminder-count-strict`).

    Aceita somente `int` não-booleano em [0, REMINDER_MAX_COUNT]. Strings
    numéricas, floats (mesmo integrais), booleanos, negativos e valores acima
    do teto são rejeitados — `int()` nunca é usado como validação.
    """
    if isinstance(value, bool) or not isinstance(value, int):
        return False
    return 0 <= value <= REMINDER_MAX_COUNT


def _valid_reminder_state_shape(state) -> bool:
    """Formato mínimo aceito para o estado do lembrete no PostgreSQL.

    Um objeto vazio ou com apenas campos desconhecidos NÃO é estado válido —
    é exigido pelo menos um dos campos conhecidos (`reminder_count`,
    `cycle_id`, `last_reminder_at`, `last_known_status`) com o tipo correto.

    A geração também é validada aqui — antes de qualquer push — para que um
    estado corrompido nunca seja descoberto apenas na escrita final: geração
    presente e válida, ou geração ausente apenas no formato legado (sem
    marcador de migração).
    """
    if not isinstance(state, dict):
        return False

    known = False
    if 'reminder_count' in state:
        if not _valid_reminder_count(state['reminder_count']):
            return False
        known = True
    for campo in ('cycle_id', 'last_reminder_at', 'last_known_status'):
        if campo in state:
            if not isinstance(state[campo], str):
                return False
            known = True
    if not known:
        return False

    if 'transition_generation' in state:
        if not _valid_reminder_generation(state['transition_generation']):
            return False
    elif 'legacy_generation_migrated' in state:
        # O marcador só pode existir acompanhado da geração migrada. Geração
        # ausente após a migração é corrupção e falha fechada.
        return False
    return True


def _read_reminder_state_result(ticket_id: str, lock_token: str | None = None) -> tuple[dict | None, bool]:
    """Lê o estado e distingue "sem estado" de "falha na leitura".

    O segundo elemento é True apenas quando a leitura foi conclusiva
    (inclusive quando a chave não existe). Estado malformado é tratado como
    falha: nunca é convertido em `{}` e reescrito, para não destruir contador,
    intervalo ou cycle_id válidos. Com `lock_token`, a leitura é fenciada:
    perder a posse do lock é falha de leitura (fail-closed).
    """
    store = _active_reminder_store()
    if store is None:
        return None, False
    try:
        envelope = store.reminder_read(ticket_id, token=lock_token)
        if not isinstance(envelope, dict) or not envelope.get('ok'):
            logger.warning("[chamados-reminder] lock perdido ou falha ao ler estado de %s", ticket_id)
            return None, False
        state = envelope.get('state')
        if state is None:
            return None, True
        if isinstance(state, str):
            state = json.loads(state)
        if not _valid_reminder_state_shape(state):
            logger.warning("[chamados-reminder] estado malformado de %s", ticket_id)
            return None, False
        return state, True
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao ler estado {ticket_id}: {e}")
        return None, False


def _read_reminder_state(ticket_id: str, lock_token: str | None = None) -> dict | None:
    """Lê o estado do lembrete; None significa ausência ou falha de leitura."""
    state, _ok = _read_reminder_state_result(ticket_id, lock_token=lock_token)
    return state


def _valid_reminder_generation(value) -> bool:
    """Espelho Python da validação `valid_generation` dos scripts Lua.

    Aceita apenas inteiros (ou floats integralmente representáveis) no
    intervalo [0, REMINDER_GENERATION_MAX]. Booleanos, strings, arrays,
    objetos, negativos, fracionários e NaN são rejeitados.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if value != value:  # NaN
        return False
    if isinstance(value, float) and not value.is_integer():
        return False
    return 0 <= value <= REMINDER_GENERATION_MAX


def _reminder_transition_generation(state: dict | None) -> int:
    """Geração do estado, sem fallback silencioso para zero.

    Estado sem geração é o formato legado: é promovido a 0 uma única vez, com
    o mesmo marcador usado no Lua. Qualquer valor presente e inválido levanta
    exceção — a operação falha fechada em vez de normalizar corrupção.
    """
    if not isinstance(state, dict):
        raise ValueError('estado inválido para leitura de geração')
    # JSON `null` é valor presente e inválido — não é o mesmo que chave ausente.
    if 'transition_generation' not in state:
        if 'legacy_generation_migrated' in state:
            raise ValueError('geração ausente após migração legada')
        return 0
    value = state['transition_generation']
    if not _valid_reminder_generation(value):
        raise ValueError('geração de transição inválida')
    return int(value)


def _write_reminder_state(ticket_id: str, state: dict, lock_token: str,
                          expected_generation: int | None = None,
                          terminal_confirmed: bool = False) -> bool:
    """Escreve a onda somente com lock válido E geração não sobrescrita.

    Não existe caminho sem token: uma escrita direta escaparia do fencing e
    poderia restaurar um ciclo encerrado por uma requisição HTTP. Retorna
    True apenas quando o PostgreSQL confirmou a gravação atômica da RPC.
    """
    store = _active_reminder_store()
    if store is None or not lock_token:
        return False
    if not _valid_reminder_state_shape(state):
        logger.warning("[chamados-reminder] payload de estado inválido em %s", ticket_id)
        return False
    try:
        generation = (
            _reminder_transition_generation(state)
            if expected_generation is None else expected_generation
        )
    except (TypeError, ValueError) as e:
        logger.warning("[chamados-reminder] geração inválida ao gravar estado de %s: %s",
                       ticket_id, e)
        return False
    if not _valid_reminder_generation(generation):
        logger.warning("[chamados-reminder] geração inválida ao gravar estado de %s", ticket_id)
        return False
    generation = int(generation)
    # O payload enviado à RPC SEMPRE carrega a geração validada, sem fallback.
    payload_state = dict(state)
    payload_state['transition_generation'] = generation
    try:
        result = store.reminder_write(
            ticket_id,
            lock_token,
            generation,
            payload_state,
            terminal_confirmed=terminal_confirmed,
        )
        if not result:
            logger.warning(
                "[chamados-reminder] lock perdido, geração alterada ou ciclo encerrado "
                "ao gravar estado de %s", ticket_id,
            )
            return False
        return True
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao escrever estado {ticket_id}: {e}")
        return False


def _reminder_sent_mark_key(ticket_id: str, cycle_id: str, wave: int, identity: str) -> str:
    """Marca de envio escopada por (chamado, ciclo, onda, destinatário).

    `cycle_id` separa reaberturas; `wave` separa os lembretes recorrentes
    dentro do mesmo ciclo. Assim a marca não depende de limpeza posterior:
    a onda seguinte usa namespace distinto e falha parcial de manutenção não
    reabre destinatários já processados.
    """
    return f'chamado:reminder:sent:{ticket_id}:{cycle_id}:{int(wave)}:{identity}'


def _endpoint_hash(endpoint: str) -> str:
    """Identificador estável e seguro de um endpoint de push (hash SHA-256 truncado)."""
    import hashlib as _hashlib
    return _hashlib.sha256(endpoint.encode('utf-8')).hexdigest()[:16]


def _sub_identity(sub: dict) -> str:
    """Identificador de dedup de um destinatário.

    Prefere o endpoint (hash). Se o endpoint estiver ausente, usa o id do
    usuário/key do subscriber para ainda conseguir marcar o envio.
    """
    endpoint = str(sub.get('endpoint') or '').strip()
    if endpoint:
        return _endpoint_hash(endpoint)
    uid = str((sub.get('user') or {}).get('id') or sub.get('key') or '').strip()
    return 'uid:' + _endpoint_hash(uid) if uid else ''


def _mark_sub_sent(ticket_id: str, cycle_id: str, wave: int, identity: str,
                   lock_token: str) -> bool:
    """Registra a evidência individual de envio da onda atual.

    `lock_token` é obrigatório: não existe gravação de marca sem fencing. Um
    worker que perdeu a posse não consegue marcar (nem desmarcar) destinatário.
    """
    store = _active_reminder_store()
    if store is None or not lock_token:
        return False
    try:
        result = store.reminder_mark_sent(
            ticket_id, cycle_id, wave, identity, lock_token,
        )
        if not result:
            logger.warning("[chamados-reminder] lock perdido ao marcar envio de %s", ticket_id)
            return False
        return True
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao marcar envio {ticket_id}:{identity}: {e}")
        return False


def _is_sub_sent(ticket_id: str, cycle_id: str, wave: int, identity: str,
                 lock_token: str | None = None) -> bool:
    """Verifica se o destinatário já tem marca na onda atual.

    Falha de leitura OU perda do lock LEVANTA exceção: o chamador isolado por
    chamado deve pular o envio. Interpretar erro como "sem marca" transformaria
    uma falha transitória do store em duplicata de push.
    """
    store = _active_reminder_store()
    if store is None:
        raise RuntimeError('Store de lembretes indisponível para verificar marca de envio')
    try:
        envelope = store.reminder_is_marked(
            ticket_id, cycle_id, wave, identity, token=lock_token,
        )
        if not isinstance(envelope, dict) or not envelope.get('ok'):
            raise RuntimeError('lock perdido ou falha ao verificar marca de envio')
        return bool(envelope.get('marked'))
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao verificar envio {ticket_id}:{identity}: {e}")
        raise


def _clear_sent_marks(ticket_id: str, cycle_id: str, wave: int, subs: list,
                      lock_token: str) -> None:
    """Manutenção: remove marcas de ondas ANTIGAS do mesmo ciclo.

    Esta função nunca participa da decisão de envio: a onda atual permanece
    marcada até o TTL natural. Uma falha parcial/total aqui é odor de log, não
    reabre nenhum destinatário da onda corrente. `lock_token` é obrigatório e a
    exclusão é feita pela RPC fenciada — não existe `DEL` direto.
    """
    store = _active_reminder_store()
    if store is None or not lock_token or wave <= 1:
        return
    identities = [identity for identity in (_sub_identity(s) for s in subs) if identity]
    try:
        store.reminder_clear_marks(
            ticket_id, cycle_id, wave, identities, lock_token,
        )
    except Exception as e:
        # Best-effort por definição: não aborta nem altera elegibilidade.
        logger.warning("[chamados-reminder] falha ao limpar marcas antigas de %s: %s",
                       ticket_id, e)


def _record_terminal_status(ticket_id: str, status: str) -> None:
    """Registra no PostgreSQL o último status conhecido do chamado (best-effort).

    Esse valor é apenas metadado do estado do lembrete: a detecção de
    reabertura usa exclusivamente o histórico persistente em ticket_events.

    Chamado quando o chamado entra em estado terminal (resolvido, fechado,
    indeferido) ou é assumido (a_caminho), mesmo que nenhum lembrete tenha
    sido enviado. Falha silenciosa se o store estiver indisponível.
    """
    store = _active_reminder_store()
    if store is None:
        return
    try:
        # A RPC lê, incrementa a geração e grava atomicamente. Não há snapshot
        # no cliente: uma escrita HTTP concorrente nunca apaga contador/ciclo
        # mais recentes, nem um worker com leitura antiga consegue desfazê-la.
        result = store.reminder_transition(ticket_id, status)
        if not result:
            # Estado corrompido ou geração inválida: diagnóstico sem expor valor.
            logger.warning(
                "[chamados-reminder] transição recusada para %s (estado/guarda inválidos)",
                ticket_id,
            )
    except Exception as e:
        # Best-effort: falha do store não pode quebrar PATCH/claim nem gravar
        # parcialmente o estado.
        logger.warning("[chamados-reminder] falha ao registrar transição de %s: %s",
                       ticket_id, e)


def _parse_event_datetime(value) -> datetime | None:
    """Converte createdAt de um evento em `datetime` aware em UTC.

    A comparação cronológica de eventos é feita SEMPRE entre objetos
    `datetime` aware: strings ISO permanecem apenas em persistência/transporte
    (inclusive no cursor do PostgREST). Isso preserva microssegundos e evita
    que formatos como `...00+00:00` e `...00.500000+00:00` sejam comparados
    como texto. Valores ausentes, sem timezone ou corruptos retornam None.
    """
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None
    if dt.tzinfo is None:
        # Sem timezone não há como comparar com segurança contra o relógio
        # dos demais eventos/servidores.
        return None
    return dt.astimezone(timezone.utc)


def _status_tie_is_ambiguous(rows: list[dict]) -> bool:
    """Detecta empate de createdAt que possa definir o ciclo vigente.

    Quando um status terminal e um `aberto` compartilham o mesmo instante, o
    schema atual não oferece sequência para dizer qual veio primeiro — e o
    UUID não é relógio. A verificação é independente da ordem de retorno:

      · empate NÃO sucedido por um terminal posterior ⇒ inconclusivo (pode
        ser a reabertura vigente);
      · empate antigo, sucedido por um terminal posterior ⇒ irrelevante,
        pois esse ciclo já foi encerrado.

    Assim um empate antigo não contamina um ciclo atual inequívoco (M1), sem
    transformar a ordem arbitrária de UUIDs em uma decisão cronológica.
    """
    closed_statuses = {'resolvido', 'fechado', 'indeferido'}
    kinds_by_timestamp: dict[datetime, set[str]] = {}

    for row in rows:
        status = str(row.get('newStatus') or '').strip() or None
        at = row.get('createdAt')
        if not isinstance(at, datetime) or at.tzinfo is None:
            continue
        if status in closed_statuses:
            kinds_by_timestamp.setdefault(at, set()).add('terminal')
        elif status == 'aberto':
            kinds_by_timestamp.setdefault(at, set()).add('aberto')

    for at, kinds in kinds_by_timestamp.items():
        if kinds != {'terminal', 'aberto'}:
            continue
        # Um terminal posterior encerra inequivocamente aquele ciclo, mesmo que
        # a ordem interna do empate seja ambígua. Sem terminal posterior, o
        # empate ainda pode definir o ciclo vigente ⇒ inconclusivo.
        if any(
            later_at > at and 'terminal' in later_kinds
            for later_at, later_kinds in kinds_by_timestamp.items()
        ):
            continue
        return True
    return False


def _interpret_event_status(raw: dict) -> str | None:
    """Interpreta `newStatus` de um evento de status de forma conservadora.

    Eventos anteriores à migration 101 gravavam apenas `content`. Só um
    rótulo presente na allowlist explícita é convertido em status; texto
    arbitrário e valores desconhecidos retornam None (histórico inconclusivo).
    """
    status_raw = raw.get('newStatus')
    if status_raw is None:
        content = str(raw.get('content') or '').strip()
        return REMINDER_LEGACY_STATUS_BY_CONTENT.get(content)
    if not isinstance(status_raw, str):
        return None
    status = status_raw.strip().lower()
    return status if status in REMINDER_KNOWN_STATUSES else None


def _normalize_event_row(raw: dict, ticket_id: str) -> dict | None:
    """Valida e normaliza uma linha de ticket_events; None ⇒ inconclusivo."""
    if not isinstance(raw, dict):
        return None
    event_id = raw.get('id')
    created_at = _parse_event_datetime(raw.get('createdAt'))
    if not isinstance(event_id, str) or not event_id or created_at is None:
        return None
    status = _interpret_event_status(raw)
    if status is None:
        logger.warning(
            "[chamados-reminder] status de evento não interpretável em %s: %r",
            ticket_id, raw.get('newStatus'),
        )
        return None
    return {'id': event_id, 'newStatus': status, 'createdAt': created_at}


def _fetch_ticket_events_page(ticket_id: str, cursor_at: datetime | None = None,
                              cursor_id: str | None = None,
                              limit: int | None = None) -> list | None:
    """Busca uma página de ticket_events; None indica falha de transporte.

    `limit` permite a verificação leve da ponta do histórico sem paginar tudo.
    """
    page_size = REMINDER_EVENT_PAGE_SIZE if limit is None else int(limit)
    if page_size <= 0:
        return None
    params = [
        f'ticket_id=eq.{quote(str(ticket_id))}',
        'type=eq.status',
        'select=id,newStatus,content,createdAt',
        'order=createdAt.desc,id.desc',
        f'limit={page_size}',
    ]
    if cursor_at is not None and cursor_id is not None:
        # Keyset: eventos estritamente mais antigos que o último da página
        # anterior. Evita offset (que sofre drift com inserts). O UUID é
        # apenas desempate de transporte dentro do mesmo createdAt.
        # `createdAt` volta a string apenas no transporte (query do PostgREST).
        at = quote(cursor_at.isoformat(), safe='')
        eid = quote(cursor_id, safe='')
        params.append(f'or=(createdAt.lt.{at},and(createdAt.eq.{at},id.lt.{eid}))')

    url = f'{_SUPABASE_URL}/rest/v1/ticket_events?' + '&'.join(params)
    try:
        resp = requests.get(url, headers=_supabase_headers(), timeout=10)
        if not resp.ok:
            logger.warning(
                "[chamados-reminder] falha ao consultar ticket_events %s: %s",
                ticket_id, resp.status_code,
            )
            return None
        payload = resp.json()
    except Exception as e:
        logger.warning("[chamados-reminder] erro ao consultar ticket_events %s: %s",
                       ticket_id, e)
        return None
    if not isinstance(payload, list):
        logger.warning("[chamados-reminder] payload inesperado de ticket_events %s: %s",
                       ticket_id, type(payload).__name__)
        return None
    return payload


def _fetch_ticket_status_events(ticket_id: str, lock_renew=None) -> _TicketEventHistory:
    """Busca TODO o histórico de status de um chamado, com paginação keyset.

    A paginação usa `(createdAt, id)` apenas como cursor de transporte, com
    `order=createdAt.desc,id.desc`. O UUID nunca é tratado como relógio: a
    interpretação cronológica usa somente objetos `datetime` aware.

    Consistência: as migrações versionadas criam `ticket_events` sem coluna
    sequencial e SEM garantia de append-only/imutabilidade (service_role pode
    atualizar/excluir linhas). Portanto NÃO basta reler a primeira página:
    o snapshot completo é coletado duas vezes e comparado por
    `(id, newStatus, createdAt)`. Inserção, exclusão, alteração de status ou
    de timestamp durante a leitura tornam o resultado inconclusivo — nunca um
    snapshot parcial classificado como completo. `lock_renew` é chamado antes
    de cada página para manter a posse do lock durante consultas longas.

    O resultado distingue explicitamente `empty`, `available` e
    `inconclusive`. Nunca transforma erro em histórico vazio.
    """
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return _TicketEventHistory(_TICKET_HISTORY_INCONCLUSIVE)

    inconclusive = lambda: _TicketEventHistory(_TICKET_HISTORY_INCONCLUSIVE)

    def _collect_snapshot() -> list[dict] | None:
        """Uma passada completa; None = inconclusivo, [] = histórico vazio."""
        rows: list[dict] = []
        seen_ids: set[str] = set()
        cursor_at: datetime | None = None
        cursor_id: str | None = None

        for page in range(REMINDER_EVENT_MAX_PAGES):
            if lock_renew is not None and not lock_renew():
                logger.warning("[chamados-reminder] lock perdido durante histórico de %s", ticket_id)
                return None

            payload = _fetch_ticket_events_page(ticket_id, cursor_at, cursor_id)
            if payload is None:
                return None

            page_rows: list[dict] = []
            for raw in payload:
                row = _normalize_event_row(raw, ticket_id)
                if row is None:
                    return None
                if row['id'] in seen_ids:
                    logger.warning(
                        "[chamados-reminder] evento duplicado na paginação de %s: %s",
                        ticket_id, row['id'],
                    )
                    return None
                seen_ids.add(row['id'])
                page_rows.append(row)

            if not page_rows:
                if not rows:
                    return []
                break

            rows.extend(page_rows)
            if len(page_rows) < REMINDER_EVENT_PAGE_SIZE:
                break

            last = page_rows[-1]
            cursor_at, cursor_id = last['createdAt'], last['id']
        else:
            logger.warning(
                "[chamados-reminder] histórico de %s excedeu %s páginas — inconclusivo",
                ticket_id, REMINDER_EVENT_MAX_PAGES,
            )
            return None

        # Ordem estritamente decrescente garante que não houve lacuna,
        # duplicação ou reordenação entre páginas (datas como datetime aware).
        for newer, older in zip(rows, rows[1:]):
            if (older['createdAt'], older['id']) >= (newer['createdAt'], newer['id']):
                logger.warning(
                    "[chamados-reminder] ordem inconsistente em ticket_events %s", ticket_id
                )
                return None
        return rows

    first = _collect_snapshot()
    if first is None:
        return inconclusive()

    # Mesmo o resultado "vazio" precisa da segunda passada: uma inserção
    # concorrente entre a consulta e a decisão não pode virar histórico vazio.
    second = _collect_snapshot()
    if second is None or len(second) != len(first):
        logger.warning("[chamados-reminder] histórico de %s mudou durante a paginação", ticket_id)
        return inconclusive()
    if not first:
        return _TicketEventHistory(_TICKET_HISTORY_EMPTY)

    for antes, depois in zip(first, second):
        fingerprint_antes = (antes['id'], antes['newStatus'], antes['createdAt'])
        fingerprint_depois = (depois['id'], depois['newStatus'], depois['createdAt'])
        if fingerprint_antes != fingerprint_depois:
            logger.warning(
                "[chamados-reminder] evento alterado durante a paginação de %s: %s",
                ticket_id, antes['id'],
            )
            return inconclusive()

    all_rows = list(reversed(first))  # cronológico (mais antigo primeiro)

    if _status_tie_is_ambiguous(all_rows):
        logger.warning(
            "[chamados-reminder] empate ambíguo de timestamp em ticket_events %s", ticket_id
        )
        return inconclusive()

    return _TicketEventHistory(_TICKET_HISTORY_AVAILABLE, all_rows)


def _verify_history_tip(ticket_id: str, history: _TicketEventHistory | None,
                        lock_renew=None) -> bool:
    """Confirma, com UMA consulta leve, que a ponta do histórico não mudou.

    O snapshot completo é obtido uma vez por chamado (duas passagens). Antes
    de cada push basta comparar os eventos mais recentes com aquele snapshot:
    um novo terminal, uma reabertura ou uma alteração do evento mais recente
    muda o `(id, newStatus, createdAt)` da ponta e aborta o envio.

    Não é cache: os dados são relidos do PostgREST a cada destinatário. A
    verificação cobre apenas a ponta (inclusive empate ambíguo nela); a
    consistência integral do restante do histórico já foi garantida pela
    dupla leitura inicial. Qualquer falha/valor não interpretável falha
    fechado.
    """
    if history is None or history.inconclusive:
        return False
    if lock_renew is not None and not lock_renew():
        logger.warning("[chamados-reminder] lock perdido ao verificar ponta de %s", ticket_id)
        return False

    payload = _fetch_ticket_events_page(ticket_id, limit=REMINDER_TIP_PAGE_SIZE)
    if payload is None:
        return False

    tip_rows: list[dict] = []
    for raw in payload:
        row = _normalize_event_row(raw, ticket_id)
        if row is None:
            return False
        tip_rows.append(row)

    # O esperado vem SEMPRE do snapshot original. Derivá-lo de `tip_rows`
    # permitia que uma consulta vazia "confirmasse" um histórico que tinha
    # eventos: o esperado virava [] e a diferença de tamanho desaparecia.
    expected = list(reversed(history.rows[-REMINDER_TIP_PAGE_SIZE:]))
    if len(tip_rows) != len(expected):
        return False
    for atual, esperado in zip(tip_rows, expected):
        fingerprint_atual = (atual['id'], atual['newStatus'], atual['createdAt'])
        fingerprint_esperado = (esperado['id'], esperado['newStatus'], esperado['createdAt'])
        if fingerprint_atual != fingerprint_esperado:
            logger.warning("[chamados-reminder] ponta do histórico de %s mudou antes do envio", ticket_id)
            return False

    # `tip_rows` vem em ordem decrescente; a checagem de empate espera crescer.
    if _status_tie_is_ambiguous(list(reversed(tip_rows))):
        logger.warning("[chamados-reminder] empate ambíguo na ponta de %s", ticket_id)
        return False
    return True


def _history_has_unreopened_terminal(history: _TicketEventHistory | None) -> bool:
    """True se ticket_events mostra um terminal ainda não reaberto.

    Usado apenas como evidência persistente para impedir que o worker reescreva
    `last_known_status='aberto'` sobre um ciclo encerrado. O estado sozinho não
    autoriza nem bloqueia reabertura: o histórico é a fonte da verdade.
    """
    if history is None or not history.available:
        return False
    closed_statuses = {'resolvido', 'fechado', 'indeferido'}
    pending_terminal = False
    for row in history.rows:
        status = str(row.get('newStatus') or '').strip() or None
        if status in closed_statuses:
            pending_terminal = True
        elif status == 'aberto' and pending_terminal:
            pending_terminal = False
    return pending_terminal


def _reopened_terminal_from_events(rows: list[dict]) -> str | None:
    """Retorna o terminal encerrado pela reabertura mais recente dos eventos."""
    closed_statuses = {'resolvido', 'fechado', 'indeferido'}
    last_terminal: str | None = None
    reopened_from: str | None = None

    # 'rows' já vem em ordem cronológica (mais antigo primeiro).
    for row in rows:
        status = str(row.get('newStatus') or '').strip() or None
        if status in closed_statuses:
            # Um novo terminal encerra o ciclo vigente e descarta qualquer
            # reabertura anterior.
            last_terminal = status
            reopened_from = None
        elif status == 'aberto' and last_terminal is not None:
            # Reabertura real: terminal → aberto. Guarda o terminal que foi
            # encerrado para detectar o novo ciclo mesmo havendo eventos
            # posteriores (em_espera, em_atendimento, etc.).
            reopened_from = last_terminal
            last_terminal = None
        # Outros status (aberto sem terminal prévio, a_caminho, em_espera,
        # etc.) não alteram a reabertura registrada.

    return reopened_from


def _get_last_terminal_status(ticket_id: str, history: _TicketEventHistory | None = None) -> str | None:
    """Recupera o último status terminal encerrado por uma reabertura, a partir de ticket_events.

    ticket_events é a fonte da verdade para transições de status. O estado
    do lembrete (last_known_status) NÃO é usado para autorizar reabertura: ele
    é volátil e pode estar desatualizado. Se a consulta ao histórico for
    inconclusiva, o chamado é ignorado pelo fluxo de envio (fail-closed).

    A interpretação é cronológica e robusta a eventos posteriores à reabertura:
    - Percorre os eventos de status do mais antigo para o mais recente.
    - Guarda o último status terminal encontrado (resolvido/fechado/indeferido).
    - Quando encontra uma reabertura (newStatus='aberto' após um terminal),
      registra qual terminal foi encerrado e reinicia a busca.
    - Eventos posteriores que não são terminais (em_espera, em_atendimento,
      a_caminho ou outro 'aberto') não apagam essa informação.
    - Um novo terminal apaga a reabertura anterior, pois encerra o ciclo.
      Se esse terminal for seguido de outra reabertura, o novo terminal é
      registrado.

    Isso cobre sequências como:
      - aberto → resolvido → aberto                    → 'resolvido'
      - aberto → resolvido → aberto → em_espera        → 'resolvido'
      - aberto → resolvido → aberto → em_atendimento   → 'resolvido'
      - aberto → resolvido → aberto → aberto           → 'resolvido'
      - aberto → fechado → aberto → em_espera          → 'fechado'
      - aberto → indeferido → aberto                   → 'indeferido'
      - aberto → resolvido → aberto → resolvido        → None (ciclo encerrado)
      - aberto → resolvido → aberto → resolvido → aberto → 'resolvido'
      - aberto → em_espera → em_atendimento            → None (sem reabertura)
      - aberto → a_caminho                             → None (sem reabertura)

    Retorna o status terminal encerrado pela reabertura mais recente, ou None
    se não houver reabertura ou se o histórico não estiver disponível.
    """
    if history is None:
        history = _fetch_ticket_status_events(ticket_id)
    if not history.available:
        # Histórico vazio ou inconclusivo não autoriza reabertura.
        return None
    return _reopened_terminal_from_events(history.rows)


def _get_cycle_id(ticket_id: str, ticket: dict, history: _TicketEventHistory | None = None) -> str:
    """Retorna o identificador de ciclo de um chamado.

    O ciclo muda quando há uma reabertura real (status terminal → aberto).
    O cycle_id é o UUID do evento de status de reabertura em
    ticket_events, ou o createdAt do chamado se nunca houve reabertura.

    O UUID é um identificador opaco do evento: garante unicidade entre
    ciclos, mas NÃO é usado como relógio. Empates entre um terminal e a
    reabertura seguinte tornam a consulta inconclusiva (fail-closed).

    A interpretação é cronológica: percorre todos os eventos de status e
    identifica o último evento com newStatus='aberto' que sucede um status
    terminal (resolvido/fechado/indeferido), mesmo que existam eventos
    posteriores como em_espera ou em_atendimento. Esse UUID é o
    identificador do ciclo vigente.

    Isso garante que marcas individuais de um ciclo anterior não interfiram
    no ciclo atual.
    """
    if history is None:
        history = _fetch_ticket_status_events(ticket_id)
    if history.inconclusive:
        # Nunca inventar cycle_id a partir de createdAt quando a consulta
        # falhou: isso reaproveitaria marcas de um ciclo anterior.
        return ''
    if not history.available:
        return str(ticket.get('createdAt') or '')

    rows = history.rows
    closed_statuses = {'resolvido', 'fechado', 'indeferido'}
    last_reopening_event_id: str | None = None
    last_terminal: str | None = None

    # 'rows' já vem em ordem cronológica (mais antigo primeiro).
    for row in rows:
        status = str(row.get('newStatus') or '').strip() or None
        event_id = str(row.get('id') or '')

        if status in closed_statuses:
            # Novo terminal encerra o ciclo anterior: descarta a reabertura
            # que o iniciou até que uma nova reabertura apareça.
            last_terminal = status
            last_reopening_event_id = None
        elif status == 'aberto' and last_terminal is not None:
            # Reabertura real: terminal → aberto. Este evento inicia um novo ciclo.
            last_reopening_event_id = event_id
            last_terminal = None  # O terminal foi encerrado pela reabertura
        # Outros status (aberto sem terminal prévio, a_caminho, em_espera,
        # etc.) não alteram o estado do terminal pendente.

    if last_reopening_event_id:
        return last_reopening_event_id
    return str(ticket.get('createdAt') or '')


def _is_reopening(ticket: dict, state: dict | None = None,
                  history: _TicketEventHistory | None = None,
                  cycle_id: str | None = None) -> bool:
    """Detecta uma reabertura AINDA NÃO processada (terminal → aberto).

    O estado persistido NÃO autoriza reabertura; ele apenas registra qual
    cycle_id já foi processado. Assim a mesma transição não dispara lembretes
    em todas as execuções seguintes: se `state['cycle_id'] == cycle_id`, a
    reabertura já foi consumida e o intervalo de 2 minutos volta a valer.

    `em_espera` não é terminal. Comentários, edições e atribuições não criam
    ciclos. Histórico vazio/inconclusivo nunca autoriza reabertura.
    """
    current_status = str(ticket.get('status') or '').strip()
    if current_status != 'aberto':
        return False

    if history is None:
        history = _fetch_ticket_status_events(str(ticket.get('id') or ''))
    if not history.available:
        return False

    reopening = _reopened_terminal_from_events(history.rows)
    if reopening is None:
        return False

    if state and cycle_id and state.get('cycle_id') == cycle_id:
        return False
    return True


# workspace_id do ticket já identificado no lote; a RPC de aquisição exige um
# UUID válido e o helper `_acquire_reminder_lock` mantém a assinatura original.
_REMINDER_TICKET_WORKSPACES = {}


def _reminder_acquire_workspace_id(ticket_id: str) -> str:
    """workspace_id conhecido para a aquisição do lock (sem consulta extra)."""
    workspace_id = str(_REMINDER_TICKET_WORKSPACES.get(ticket_id) or '').strip()
    if workspace_id:
        return workspace_id
    if not isinstance(_active_reminder_store(), pg_store.PostgresStore):
        return ''
    ticket = _fetch_ticket_by_id(ticket_id)
    return str((ticket or {}).get('workspace_id') or '').strip()


def _acquire_reminder_lock(ticket_id: str) -> str | None:
    """Adquire o lock atômico no PostgreSQL e devolve o token de posse.

    None significa "não processa": outro worker já possui o lock ou o store
    falhou (fail-closed). O token UUID é usado para renovação e liberação.
    """
    store = _active_reminder_store()
    if store is None:
        return None
    token = str(uuid.uuid4())
    try:
        acquired = store.reminder_acquire(
            ticket_id,
            _reminder_acquire_workspace_id(ticket_id),
            token,
            REMINDER_LOCK_TTL_SECONDS,
        )
        if not acquired:
            return None
        return token
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao adquirir lock {ticket_id}: {e}")
        return None


def _renew_reminder_lock(ticket_id: str, token: str) -> bool:
    """Renova o lock somente se este worker ainda for o dono do token."""
    store = _active_reminder_store()
    if store is None or not token:
        return False
    try:
        return bool(store.reminder_renew(ticket_id, token, REMINDER_LOCK_TTL_SECONDS))
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao renovar lock {ticket_id}: {e}")
        return False


def _release_reminder_lock(ticket_id: str, token: str) -> None:
    """Libera o lock somente se o token de posse ainda corresponder.

    Um worker cujo lock expirou não pode apagar o lock de quem o sucedeu.
    Falha do store na liberação é logada, nunca propagada: o lock expira
    sozinho pelo TTL.
    """
    store = _active_reminder_store()
    if store is None or not token:
        return
    try:
        store.reminder_release(ticket_id, token)
    except Exception as e:
        logger.warning(f"[chamados-reminder] falha ao liberar lock {ticket_id}: {e}")


def _is_ticket_eligible_for_reminder(ticket: dict) -> bool:
    """Verifica se o chamado ainda é elegível para receber lembretes.

    Elegível:
      - status == 'aberto'
      - assignedToUserId vazio (não assumido)
      - workspace_id válido (UUID). Um workspace vazio faria `_target_subs`
        remover o filtro e entregar o push a todas as organizações.
    """
    status = str(ticket.get('status') or '').strip()
    assigned_to_user_id = str(ticket.get('assignedToUserId') or '').strip()
    if status != 'aberto':
        return False
    if assigned_to_user_id != '':
        return False

    workspace_id = str(ticket.get('workspace_id') or '').strip()
    if not workspace_id:
        return False
    try:
        from uuid import UUID
        UUID(workspace_id)
    except (ValueError, TypeError, AttributeError):
        return False
    return True


def _fetch_ticket_by_id(ticket_id: str) -> dict | None:
    """Relê o chamado no banco para revalidar elegibilidade antes do envio."""
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return None
    url = (
        f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
        f'?id=eq.{quote(str(ticket_id))}'
        f'&select=id,workspace_id,ticketNumber,roomName,problemCategory,createdAt,updatedAt,status,assignedToUserId'
        f'&limit=1'
    )
    try:
        resp = requests.get(url, headers=_supabase_headers(), timeout=15)
        if not resp.ok:
            logger.warning("[chamados-reminder] falha ao reler chamado %s: %s",
                           ticket_id, resp.status_code)
            return None
        rows = resp.json()
        if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
            return None
        return rows[0]
    except Exception as e:
        logger.warning("[chamados-reminder] erro ao reler chamado %s: %s", ticket_id, e)
        return None


def _revalidate_super_admin_subs(subs: list) -> list:
    """Remove inscrições cujo `is_super_admin` snapshot não é confirmado.

    `_target_subs` confia no snapshot gravado no Redis quando o usuário era
    super admin. Aqui, apenas no fluxo de lembretes, o valor é reconfirmado
    contra `profiles`. Em erro de consulta, as inscrições com Snapshot de
    super admin são descartadas (fail-closed) — sem alterar o comportamento
    dos outros módulos de push.
    """
    privileged = [s for s in subs if (s.get('user') or {}).get('is_super_admin')]
    if not privileged:
        return subs
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return [s for s in subs if not (s.get('user') or {}).get('is_super_admin')]

    ids = sorted({str((s.get('user') or {}).get('id') or '') for s in privileged} - {''})
    if not ids:
        return [s for s in subs if not (s.get('user') or {}).get('is_super_admin')]
    in_filter = ','.join(quote(uid, safe='') for uid in ids)
    url = (
        f'{_SUPABASE_URL}/rest/v1/profiles'
        f'?id=in.({in_filter})&select=id,is_super_admin'
    )
    confirmed: set[str] = set()
    try:
        resp = requests.get(url, headers=_supabase_headers(), timeout=10)
        if resp.ok:
            rows = resp.json()
            if isinstance(rows, list):
                confirmed = {
                    str(row.get('id')) for row in rows
                    if isinstance(row, dict) and row.get('is_super_admin')
                }
    except Exception as e:
        logger.warning("[chamados-reminder] falha ao revalidar super admins: %s", e)

    return [
        s for s in subs
        if not (s.get('user') or {}).get('is_super_admin')
        or str((s.get('user') or {}).get('id') or '') in confirmed
    ]


def _eligible_reminder_subs(workspace_id: str) -> list:
    """Destinatários elegíveis no workspace, sem duplicatas de identidade."""
    subs = _target_subs(module='chamados', workspace_id=workspace_id, min_level='claim')
    subs = _revalidate_super_admin_subs(subs)
    out = []
    seen = set()
    for sub in subs:
        identity = _sub_identity(sub)
        if not identity or identity in seen:
            continue
        seen.add(identity)
        out.append(sub)
    return out


def _revalidate_reminder_target(ticket_id: str, expected_cycle_id: str,
                                expected_workspace_id: str, identity: str,
                                lock_token: str, renew_lock,
                                history: _TicketEventHistory) -> str:
    """Revalida o contexto completo imediatamente antes de um push.

    Retorna:
      · 'ok'     — pode enviar;
      · 'skip'   — este destinatário perdeu a elegibilidade;
      · 'abort'  — chamado/histórico/lock mudou: interrompe os demais envios.

    O snapshot completo do histórico é feito UMA vez por chamado e recebido
    aqui por parâmetro. Por destinatário há apenas uma verificação leve da
    ponta do histórico (`_verify_history_tip`), que detecta novo
    terminal/reabertura sem repetir a paginação inteira. Não é cache: a ponta
    é relida do Supabase a cada envio. O restante das validações (linha do
    chamado, workspace, ciclo, lock e preferências) continua intacto.
    """
    if not renew_lock():
        return 'abort'

    if not _verify_history_tip(ticket_id, history, lock_renew=renew_lock):
        logger.warning("[chamados-reminder] histórico mudou antes do envio de %s", ticket_id)
        return 'abort'
    # Estado expirado não autoriza "ressuscitar" um ciclo encerrado:
    # o histórico persistente é a fonte da verdade para terminal/reabertura.
    if _history_has_unreopened_terminal(history):
        logger.warning("[chamados-reminder] terminal sem reabertura antes do envio de %s", ticket_id)
        return 'abort'

    fresh = _fetch_ticket_by_id(ticket_id)
    if fresh is None or not _is_ticket_eligible_for_reminder(fresh):
        return 'abort'
    if str(fresh.get('workspace_id') or '').strip() != expected_workspace_id:
        logger.warning("[chamados-reminder] workspace de %s mudou antes do envio", ticket_id)
        return 'abort'

    cycle_id = _get_cycle_id(ticket_id, fresh, history=history)
    if not cycle_id or cycle_id != expected_cycle_id:
        logger.warning("[chamados-reminder] ciclo de %s mudou antes do envio", ticket_id)
        return 'abort'

    if not renew_lock():
        return 'abort'
    if not any(_sub_identity(s) == identity
               for s in _eligible_reminder_subs(expected_workspace_id)):
        return 'skip'
    return 'ok'


def _parse_aware_iso(value) -> datetime | None:
    """Parse ISO-8601 exigindo timezone explícito; None se inválido."""
    return _parse_event_datetime(value)


def _is_reminder_due(
    ticket: dict,
    state: dict | None,
    now: datetime,
    history: _TicketEventHistory | None = None,
    cycle_id: str | None = None,
) -> bool:
    """Verifica se o lembrete está devido para envio.

    Regras:
      - Reabertura AINDA não processada: devido imediatamente (uma vez).
      - Sem estado prévio: primeiro lembrete só após REMINDER_INTERVAL_SECONDS
        contados a partir de createdAt.
      - Com estado prévio: devido se passou REMINDER_INTERVAL_SECONDS desde
        last_reminder_at.
      - Timestamp ausente/inválido/sem timezone: NÃO devido (fail-closed),
        nunca "envia para não travar".
    """
    # Reabertura reseta o ciclo apenas quando ainda não foi processada.
    if _is_reopening(ticket, state, history=history, cycle_id=cycle_id):
        return True

    last_reminder_at = state.get('last_reminder_at') if state else None

    if not last_reminder_at:
        created_dt = _parse_aware_iso(ticket.get('createdAt'))
        if created_dt is None:
            return False
        return (now - created_dt).total_seconds() >= REMINDER_INTERVAL_SECONDS

    last_dt = _parse_aware_iso(last_reminder_at)
    if last_dt is None:
        return False
    return (now - last_dt).total_seconds() >= REMINDER_INTERVAL_SECONDS


def _finalize_reminder_cycle(ticket_id: str, ticket: dict, state: dict,
                             subs: list, cycle_id: str, wave: int,
                             now: datetime, workspace_id: str,
                             lock_token: str,
                             terminal_confirmed: bool = False) -> bool:
    """Persiste o estado da onda concluída e só depois faz manutenção das marcas.

    As marcas da onda atual NÃO são apagadas: elas expiram naturalmente e são a
    defesa contra duplicidade se o estado não puder ser gravado. A limpeza
    remove apenas ondas antigas e é best-effort; falha parcial não altera a
    elegibilidade de ninguém na onda corrente.
    """
    generation = _reminder_transition_generation(state)
    new_state = {
        'ticket_id': ticket_id,
        'workspace_id': workspace_id,
        'last_reminder_at': now.isoformat(),
        'reminder_count': int(wave),
        'last_known_status': str(ticket.get('status') or 'aberto'),
        'cycle_id': cycle_id,
        'transition_generation': generation,
    }
    if terminal_confirmed:
        written = _write_reminder_state(
            ticket_id, new_state, lock_token=lock_token, terminal_confirmed=True,
        )
    else:
        written = _write_reminder_state(ticket_id, new_state, lock_token=lock_token)
    if not written:
        return False
    _clear_sent_marks(ticket_id, cycle_id, int(wave), subs, lock_token=lock_token)
    return True


def _check_and_send_reminders(ticket_id: str | None = None,
                              workspace_id: str | None = None,
                              job_id: str | None = None) -> dict:
    """Verifica chamados não assumidos e envia lembretes de push quando devido.

    Modelo de entrega: at-least-once com deduplicação por destinatário, ciclo
    e onda. HTTP 2xx do Web Push é apenas aceitação para entrega (2xx), não
    confirmação de exibição no dispositivo. `push_notify` distingue `accepted`,
    `rejected` e `unknown`: timeout/queda de conexão e resposta perdida são
    `unknown`, contabilizados em `ambiguous` SEM marca confirmada. Se a marca
    no PostgreSQL falhar após aceitação, o envio também é ambíguo e pode haver
    duplicidade na execução seguinte. Store indisponível bloqueia o
    processamento quando a integridade não pode ser garantida.

    Sequência por chamado:
      1. lock atômico via RPC PostgreSQL com token de posse e deadline;
      2. histórico completo — UMA vez por chamado, com duas passagens para
         detectar mutação durante a leitura — inconclusivo ⇒ nenhum envio;
      3. refetch do chamado e validação de elegibilidade/workspace;
      4. estado lido com token: falha/perda de posse ⇒ nenhum envio;
      5. `cycle_id` e `wave` derivados do histórico e do contador persistido;
      6. antes de CADA push: lock, ponta do histórico (consulta leve, sem
         repaginar), chamado, ciclo, workspace, destinatário, preferências e
         marca são revalidados;
      7. push com timeout explícito, marca individual fenciada e estado da
         onda persistido somente se todas as marcas existirem;
      8. limpeza de marcas antigas é manutenção best-effort, nunca lógica.

    Consultas Supabase esperadas: por CHAMADO, 1 listagem + 2 passagens do
    histórico + 1 refetch do chamado + 1 consulta de subs (mais páginas
    adicionais se o histórico exceder `REMINDER_EVENT_PAGE_SIZE`). Por
    DESTINATÁRIO, 1 consulta leve de `ticket_events` (`REMINDER_TIP_PAGE_SIZE`),
    1 refetch do chamado e as consultas de elegibilidade de subs. Antes da
    correção eram 2 passagens completas do histórico POR destinatário — a
    amplificação crescia com o número de eventos e de inscritos.

    `sent` conta pushes aceitos (2xx); `confirmed` conta os aceitos que também
    receberam marca de deduplicação; `ambiguous` conta aceitos sem marca mais
    tentativas com resultado indeterminado (`unknown`). Rejeições confirmadas
    não entram em nenhum dos três contadores.
    """
    if not _require_supabase():
        return {'error': 'Supabase não configurado', 'sent': 0, 'checked': 0}

    # Fail-closed: sem PostgreSQL (ou store equivalente) não há lock atômico
    # nem estado persistente seguro.
    if not _reminder_store_available():
        logger.error("[chamados-reminder] store PostgreSQL indisponível — recusando processamento")
        return {'error': 'Store PostgreSQL não configurado', 'sent': 0, 'checked': 0}

    try:
        query_url = (
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?status=eq.aberto'
            f'&assignedToUserId=eq.'
            f'&select=id,workspace_id,ticketNumber,roomName,problemCategory,createdAt,updatedAt,status'
            f'&order=createdAt.asc'
        )
        # Modo Workflow: nunca varrer os chamados de outros workspaces.
        # O payload veio de QStash assinado e ainda é validado localmente.
        if ticket_id is not None:
            scope = _parse_workflow_payload({
                'ticket_id': ticket_id,
                'workspace_id': workspace_id,
                'job_id': job_id,
            })
            # Workflow opt-in: o PostgreSQL é a autoridade do ciclo. Se outro
            # agendamento (reabertura/troca de responsável) já venceu este,
            # a execução antiga termina antes de qualquer lock ou Push.
            expected_job = _chamados_workflow_current_job(
                scope['ticket_id'], scope['workspace_id']
            )
            if not expected_job:
                return {'error': 'Ciclo indisponível', 'sent': 0, 'checked': 0,
                        'candidate_count': 0}
            if expected_job != scope['job_id']:
                return {'ok': True, 'sent': 0, 'checked': 0,
                        'candidate_count': 0, 'stale_cycle': True}
            query_url += (f"&id=eq.{scope['ticket_id']}"
                          f"&workspace_id=eq.{scope['workspace_id']}")
        resp = requests.get(query_url, headers=_supabase_headers(), timeout=30)
        if not resp.ok:
            logger.error(f"[chamados-reminder] erro ao listar chamados: {resp.status_code}")
            return {'error': 'Erro ao listar chamados', 'sent': 0, 'checked': 0}

        tickets = resp.json() or []
        sent_total = 0
        confirmed_total = 0
        ambiguous_total = 0
        checked_total = 0

        for ticket in tickets:
            ticket_id = str(ticket.get('id') or '')
            if not ticket_id:
                continue

            # Primeira checagem usa apenas a linha da listagem; a definitiva
            # acontece depois da consulta ao histórico (ver abaixo).
            if not _is_ticket_eligible_for_reminder(ticket):
                continue

            # A RPC de aquisição exige workspace_id UUID; a linha do lote já
            # traz o valor e evita uma consulta adicional por chamado.
            _REMINDER_TICKET_WORKSPACES[ticket_id] = str(ticket.get('workspace_id') or '')
            lock_token = _acquire_reminder_lock(ticket_id)
            if not lock_token:
                continue

            started_at = time.monotonic()

            def renew_lock():
                if time.monotonic() - started_at > REMINDER_MAX_EXECUTION_SECONDS:
                    logger.warning(
                        "[chamados-reminder] limite de %ss excedido em %s",
                        REMINDER_MAX_EXECUTION_SECONDS, ticket_id,
                    )
                    return False
                return _renew_reminder_lock(ticket_id, lock_token)

            try:
                checked_total += 1

                history = _fetch_ticket_status_events(ticket_id, lock_renew=renew_lock)
                if history.inconclusive:
                    logger.warning(
                        "[chamados-reminder] histórico inconclusivo; pulando chamado %s",
                        ticket_id,
                    )
                    continue
                # Item 6: chave de estado expirada NÃO pode restaurar um ciclo
                # antigo. Terminal sem reabertura no histórico bloqueia o envio
                # mesmo que a linha do chamado ainda diga 'aberto'.
                if _history_has_unreopened_terminal(history):
                    logger.warning(
                        "[chamados-reminder] terminal sem reabertura; pulando chamado %s",
                        ticket_id,
                    )
                    continue

                fresh_ticket = _fetch_ticket_by_id(ticket_id)
                if fresh_ticket is None or not _is_ticket_eligible_for_reminder(fresh_ticket):
                    continue
                ticket = fresh_ticket

                state, state_ok = _read_reminder_state_result(ticket_id, lock_token=lock_token)
                if not state_ok:
                    continue
                state = state or {}

                cycle_id = _get_cycle_id(ticket_id, ticket, history=history)
                if not cycle_id:
                    continue

                # Anti-coerção: `int()` transformaria '2', 2.0, True e até
                # `None or 0` em contadores válidos. O estado é validado na
                # leitura; aqui a ausência da chave é o único fallback seguro
                # para 0 (espelhando os scripts Lua). Qualquer valor presente
                # e inválido fail-closed, sem reescrita do estado.
                raw_count = state.get('reminder_count', 0)
                if not _valid_reminder_count(raw_count):
                    logger.warning(
                        "[chamados-reminder] reminder_count inválido em %s; pulando",
                        ticket_id,
                    )
                    continue
                reminder_count = raw_count
                if reminder_count >= REMINDER_MAX_COUNT:
                    continue
                wave = reminder_count + 1

                if not renew_lock():
                    continue

                # `now` é lido aqui — depois do histórico — e novamente ao
                # persistir: lotes longos não encurtam o intervalo de 2 min.
                if not _is_reminder_due(
                    ticket, state, datetime.now(timezone.utc),
                    history=history, cycle_id=cycle_id,
                ):
                    continue

                workspace_id = str(ticket.get('workspace_id') or '').strip()
                if not workspace_id:
                    continue  # defesa em profundidade (já validado na elegibilidade)

                subs = _eligible_reminder_subs(workspace_id)
                if not subs:
                    continue

                pending_subs = []
                for sub in subs:
                    identity = _sub_identity(sub)
                    if not identity:
                        continue
                    if _is_sub_sent(ticket_id, cycle_id, wave, identity, lock_token=lock_token):
                        continue
                    pending_subs.append(sub)

                if not pending_subs:
                    # Todas as marcas da onda existem, mas o estado não foi
                    # gravado (ex.: falha no commit). Persistir uma vez, sem
                    # reenvio; a limpeza de ondas antigas é best-effort.
                    if _finalize_reminder_cycle(
                        ticket_id, ticket, state, subs, cycle_id, wave,
                        datetime.now(timezone.utc), workspace_id, lock_token=lock_token,
                        terminal_confirmed=_history_has_unreopened_terminal(history),
                    ):
                        logger.info("[chamados-reminder] estado recuperado para %s", ticket_id)
                    continue

                num = ticket.get('ticketNumber')
                title = f"Chamado #{num} sem responsável"
                details = ' · '.join(
                    str(part) for part in (
                        ticket.get('roomName'),
                        ticket.get('problemCategory'),
                    ) if part
                )
                # Insistência progressiva, com limite rígido de dez avisos
                # por ciclo. Tempo de execução não é usado como idade exata:
                # o QStash pode sofrer atrasos e reabertura pode antecipar
                # a primeira onda.
                if wave == 1:
                    urgency = "Chamado ainda sem técnico. Toque para assumir."
                elif wave == 2:
                    urgency = "Atenção: este chamado continua sem responsável!"
                elif wave <= 5:
                    urgency = f"URGENTE: ninguém assumiu o chamado. Aviso {wave}/10."
                else:
                    urgency = f"CRÍTICO: chamado sem atendimento! Aviso {wave}/10. Assuma agora."
                body = f"{urgency} {details}".strip()
                url = f"/chamados/tickets/{ticket.get('id')}"

                accepted_in_wave = 0
                confirmed_in_wave = 0
                ambiguous_in_wave = 0
                skipped_identities: set[str] = set()

                for sub in pending_subs:
                    identity = _sub_identity(sub)

                    status = _revalidate_reminder_target(
                        ticket_id, cycle_id, workspace_id, identity, lock_token, renew_lock,
                        history=history,
                    )
                    if status == 'abort':
                        break
                    if status == 'skip':
                        skipped_identities.add(identity)
                        continue
                    if not renew_lock():
                        logger.warning("[chamados-reminder] lock perdido durante envio de %s", ticket_id)
                        break

                    # A marca é relida depois de todas as validações e
                    # imediatamente antes do push.
                    if _is_sub_sent(ticket_id, cycle_id, wave, identity, lock_token=lock_token):
                        continue

                    push_result = _push_outcome(push_notify(
                        sub, title, body, url=url,
                        module='chamados',
                        tag=f"chamados:{ticket_id}:{cycle_id[:12]}:wave:{wave}",
                        timeout=REMINDER_PUSH_TIMEOUT_SECONDS,
                    ))
                    if push_result == PUSH_ACCEPTED:
                        accepted_in_wave += 1
                        if _mark_sub_sent(ticket_id, cycle_id, wave, identity, lock_token=lock_token):
                            confirmed_in_wave += 1
                        else:
                            ambiguous_in_wave += 1
                            logger.warning(
                                "[chamados-reminder] push aceito mas marca falhou em %s:%s — "
                                "resultado ambíguo; duplicidade possível",
                                ticket_id, identity,
                            )
                    elif push_result == PUSH_UNKNOWN:
                        # O provedor pode ter aceito e a resposta ter se perdido:
                        # indeterminado, sem marca confirmada e sem `sent`.
                        ambiguous_in_wave += 1
                        logger.warning(
                            "[chamados-reminder] resultado desconhecido no push de %s:%s — "
                            "contabilizado como ambíguo; nenhuma marca confirmada gravada",
                            ticket_id, identity,
                        )
                    else:
                        logger.info(
                            "[chamados-reminder] push rejeitado para %s:%s; nenhum contador incrementado",
                            ticket_id, identity,
                        )

                sent_total += accepted_in_wave
                confirmed_total += confirmed_in_wave
                ambiguous_total += ambiguous_in_wave
                if accepted_in_wave == 0:
                    continue

                wave_subs = [
                    s for s in subs if _sub_identity(s) not in skipped_identities
                ]
                all_sent = True
                for sub in wave_subs:
                    identity = _sub_identity(sub)
                    if not identity or not _is_sub_sent(
                        ticket_id, cycle_id, wave, identity, lock_token=lock_token
                    ):
                        all_sent = False
                        break

                if all_sent:
                    if _finalize_reminder_cycle(
                        ticket_id, ticket, state, wave_subs, cycle_id, wave,
                        datetime.now(timezone.utc), workspace_id, lock_token=lock_token,
                        terminal_confirmed=_history_has_unreopened_terminal(history),
                    ):
                        logger.info(
                            "[chamados-reminder] onda %s concluída para chamado #%s "
                            "(%s/%s) ws=%s",
                            wave, num, accepted_in_wave, len(subs), workspace_id,
                        )
                    else:
                        logger.warning(
                            "[chamados-reminder] estado da onda %s não persistido em %s; "
                            "marcas preservadas", wave, ticket_id,
                        )

            except Exception as e:
                # Isola a falha no chamado atual: um estado corrompido ou uma
                # falha transitória do store não aborta os demais do lote.
                logger.warning("[chamados-reminder] falha ao processar %s: %s", ticket_id, e)
            finally:
                _release_reminder_lock(ticket_id, lock_token)

        print(
            f"[chamados-reminder] verificação: {checked_total} checados, "
            f"{sent_total} enviados, {confirmed_total} confirmados, "
            f"{ambiguous_total} ambíguos"
        )
        return {
            'ok': True,
            'checked': checked_total,
            'sent': sent_total,
            'confirmed': confirmed_total,
            'ambiguous': ambiguous_total,
            **({'candidate_count': len(tickets)} if ticket_id is not None else {}),
        }

    except Exception as e:
        logger.error(f"[chamados-reminder] erro interno: {e}")
        return {'error': 'Erro interno', 'sent': 0, 'checked': 0}


# Registrar Workflow assinado apenas com a flag de Staging habilitada.
# Nunca substitui a rota /check nem o cron por padrão.
_register_chamado_workflow(
    app,
    lambda scoped_ticket_id, scoped_workspace_id, scoped_job_id: _check_and_send_reminders(
        ticket_id=scoped_ticket_id, workspace_id=scoped_workspace_id,
        job_id=scoped_job_id,
    ),
    interval_seconds=REMINDER_INTERVAL_SECONDS,
)


@_route_once('/api/chamados/workflow/outbox/dispatch', methods=['POST'])
@require_cron
def chamados_workflow_outbox_dispatch():
    """Publica no QStash apenas as pendências duráveis do PostgreSQL.

    Sem flag, a rota responde `enabled: false` e não faz nada. Protegida por
    CRON_SECRET; o chamador nunca controla URL, workspace ou payload.
    """
    try:
        result = _drain_chamado_workflow_outbox()
    except Exception as exc:
        logger.warning("[chamados-workflow] dispatcher falhou: %s", type(exc).__name__)
        return jsonify({'status': 'error', 'error': type(exc).__name__}), 503
    if result.get('error'):
        return jsonify({'status': 'error', **result}), 503
    return jsonify({'status': 'ok', **result}), 200


@_route_once('/api/chamados/reminders/check', methods=['GET', 'POST'])
@require_cron
def chamados_reminders_check():
    """Endpoint de verificação de lembretes de chamados não assumidos.

    Protegido por require_cron: exige header Authorization: Bearer <CRON_SECRET>.
    Aceita GET (Vercel Cron usa GET) e POST (compatibilidade com chamadas manuais).

    NOTA DE ARQUITETURA: o intervalo de 2 minutos NÃO é garantido pelo
    cron do Vercel (planos Hobby permitem no máximo 1 execução por dia;
    expressões mais frequentes que uma vez ao dia podem falhar durante o deploy).
    Este endpoint deve ser chamado por um cron job externo com a frequência
    desejada (ex.: a cada 2 minutos). Não introduzimos novo serviço pago
    nem nova dependência sem autorização.

    Usa lock atômico no PostgreSQL por chamado e deduplicação por
    (chamado, ciclo, onda, destinatário). A entrega é at-least-once: uma falha
    ambígua do Web Push pode gerar duplicidade; 2xx não prova exibição.
    """
    result = _check_and_send_reminders()
    if 'error' in result:
        return jsonify(result), 503
    return jsonify(result)


# ── Fila centralizada de notificações (PostgreSQL outbox + Upstash) ────────

def _safe_push_action_url(value) -> bool:
    """Aceita rotas internas do PWA sem afrouxar proteção de URLs externas.

    `_is_safe_url` do ReservaLab foi feito para fetch externo e exige
    http(s) absoluto. Links do PWA são root-relative, como /chamados/tickets/id.
    """
    if not isinstance(value, str) or not value:
        return False
    if any(ord(char) < 32 or ord(char) == 127 for char in value):
        return False
    decoded = unquote(value)
    if (
        value.startswith("/") and not value.startswith("//")
        and decoded.startswith("/") and not decoded.startswith("//")
        and "\\" not in decoded
    ):
        parsed = urlparse(value)
        return not parsed.scheme and not parsed.netloc
    return _is_safe_url(value)


def _created_push_still_actionable(action_url, workspace_id):
    """Descarta aviso de ABERTURA obsoleto após claim/indeferimento/fechamento.

    A fila pode ficar parada durante um incidente: o Web Push "Novo chamado"
    só é útil enquanto o ticket permanece aberto e sem responsável.
    Falhas de consulta ao banco NÃO viram ACK silencioso; geram retry.
    """
    match = re.fullmatch(
        r'/chamados/tickets/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})',
        action_url or '',
    )
    if not match or not workspace_id:
        return False
    try:
        ticket_id = str(uuid.UUID(match.group(1)))
        workspace_id = str(uuid.UUID(str(workspace_id)))
    except (ValueError, TypeError, AttributeError):
        return False
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        raise RuntimeError('Banco indisponível para revalidar chamado')

    resp = requests.get(
        f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
        f'?id=eq.{quote(ticket_id)}'
        f'&select=id,workspace_id,status,assignedToUserId'
        f'&limit=1',
        headers=_supabase_headers(),
        timeout=8,
    )
    if not resp.ok:
        raise RuntimeError('Não foi possível revalidar abertura de chamado')
    rows = resp.json()
    if not isinstance(rows, list):
        raise RuntimeError('Resposta inválida ao revalidar chamado')
    if not rows:
        return False
    if len(rows) != 1 or not isinstance(rows[0], dict):
        raise RuntimeError('Resposta ambígua ao revalidar chamado')
    ticket = rows[0]
    return (
        str(ticket.get('workspace_id') or '') == workspace_id
        and _is_ticket_eligible_for_reminder(ticket)
    )


# Only these explicitly opted-in operational events can populate the bell.
_PERIODIC_BELL_LEVELS = {
    ('reservalab', 'tablet'): 'full',
    ('reservalab', 'lab-reserva'): 'full',
    ('stock', 'overdue'): None,
    ('stock', 'stock-expiry'): None,
    ('pc-care', 'pcare-part'): None,
    ('pc-care', 'pcare-maint'): None,
}


def _persist_periodic_bell(event_id, payload, title, message, action_url):
    module, context = payload.get('module'), payload.get('context')
    workspace = payload.get('workspace_id')
    if (module, context) not in _PERIODIC_BELL_LEVELS or not workspace:
        raise ValueError('invalid periodic bell scope')
    # The existing outbox owns delivery. This INSERT must NOT create a
    # second outbox event. Stable ID + conflict ignore makes retry idempotent.
    row = {
        'id': f'periodic:{module}:{context}:{event_id}',
        'title': title, 'body': message, 'module': module,
        'workspace_id': workspace, 'audience': 'workspace',
        'type': 'maintenance' if module == 'pc-care' else ('asset' if module == 'stock' else 'system'),
        'severity': 'warning', 'action_url': action_url,
    }
    if not _require_supabase():
        raise RuntimeError('bell database unavailable')
    response = requests.post(
        f'{_SUPABASE_URL}/rest/v1/app_notifications',
        params={'on_conflict': 'id'},
        headers={**_supabase_headers(), 'Prefer': 'resolution=ignore-duplicates,return=minimal'},
        json=row, timeout=8,
    )
    if not response.ok:
        raise RuntimeError('periodic bell persistence failed')


def _periodic_bell_authorizer(user_id):
    """Resolve RBAC once per list request. Failed reads never grant access.

    Do not reuse push subscription snapshots or helpers that swallow a failed
    override lookup as an empty override map.
    """
    def read(table, params):
        response = requests.get(
            f'{_SUPABASE_URL}/rest/v1/{table}', params=params,
            headers=_supabase_headers(), timeout=6,
        )
        if not response.ok:
            raise RuntimeError('bell authorization unavailable')
        rows = response.json()
        if not isinstance(rows, list):
            raise RuntimeError('invalid bell authorization response')
        return rows

    memberships = read('memberships', {
        'profile_id': f'eq.{user_id}', 'status': 'eq.active',
        'select': 'id,workspace_id,role_id,status',
    })
    memberships = {str(m['workspace_id']): m for m in memberships
                   if m.get('status') == 'active' and m.get('id') and m.get('workspace_id')}
    role_ids = sorted({str(m['role_id']) for m in memberships.values() if m.get('role_id')})
    member_ids = sorted({str(m['id']) for m in memberships.values()})
    roles, overrides = {}, {}
    if role_ids:
        for row in read('role_permissions', {
            'role_id': 'in.(' + ','.join(role_ids) + ')',
            'scope': 'eq.workspace', 'select': 'role_id,action,scope',
        }):
            if row.get('scope') == 'workspace':
                roles.setdefault(str(row['role_id']), set()).add(row['action'])
    if member_ids:
        for row in read('membership_overrides', {
            'membership_id': 'in.(' + ','.join(member_ids) + ')',
            'select': 'membership_id,action,effect',
        }):
            overrides.setdefault(str(row['membership_id']), {})[row['action']] = row['effect']

    def allowed(row):
        parts = str(row.get('id') or '').split(':', 3)
        if len(parts) != 4 or parts[1] != row.get('module'):
            return False
        pair = (parts[1], parts[2])
        if pair not in _PERIODIC_BELL_LEVELS:
            return False
        member = memberships.get(str(row.get('workspace_id')))
        if not member:
            return False
        actions = _MODULE_PUSH_ACTIONS.get(pair[0], {}).get(_PERIODIC_BELL_LEVELS[pair], ())
        base = roles.get(str(member.get('role_id')), set())
        effects = overrides.get(str(member['id']), {})
        return any(effects.get(action) == 'allow' or
                   (effects.get(action) is None and action in base) for action in actions)
    return allowed


def _lab_reminder_current(workspace_id, reservation_id, expires_at, snapshots=None):
    """Fresh per-campus source read; never substitute the global spreadsheet.
    Reuse a successful snapshot for at most 30s within this worker batch only.
    An unavailable/invalid source is a retry, not a confirmed cancellation.
    """
    if not workspace_id or not reservation_id:
        raise ValueError('lab reminder missing identity or scope')
    cached = snapshots.get(workspace_id) if snapshots is not None else None
    if cached is not None and time.monotonic() - cached[0] <= 30:
        rows = cached[1]
    else:
        if not _require_supabase():
            raise RuntimeError('lab revalidation unavailable')
        response = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces',
            params={'id': f'eq.{workspace_id}', 'select': 'id,spreadsheet_url,lab_count'},
            headers=_supabase_headers(), timeout=8,
        )
        if not response.ok:
            raise RuntimeError('lab workspace revalidation failed')
        workspaces = response.json()
        if not isinstance(workspaces, list):
            raise RuntimeError('invalid lab workspace response')
        if not workspaces or not workspaces[0].get('spreadsheet_url'):
            return False
        workspace = workspaces[0]
        today, upcoming = _parse_spreadsheet(
            workspace['spreadsheet_url'], lab_count=int(workspace.get('lab_count') or 2), strict=True,
        )
        rows = [*today, *upcoming]
        if snapshots is not None:
            snapshots[workspace_id] = (time.monotonic(), rows)
    # reservation_id covers date, time, lab(s), professor and booker.
    return any(str(row.get('reservation_id') or '') == str(reservation_id) for row in rows)


def _deliver_outbox_notification(event_id, payload, *, lab_snapshots=None):
    """Entrega um evento persistido no outbox aos subscribers autorizados."""
    if not isinstance(payload, dict):
        raise ValueError('payload de notificação inválido')

    title = str(payload.get('title') or 'LabHub')[:160]
    message = str(payload.get('body') or '')[:2000]
    module = payload.get('module') or None
    workspace_id = payload.get('workspace_id') or None
    user_id = payload.get('target_user_id') or None
    role = payload.get('target_role') or None
    min_level = payload.get('min_level') or None
    target_super_admin = payload.get('target_super_admin')
    action_url = payload.get('action_url') or '/'
    context = payload.get('context') or module or 'app-notification'
    try:
        ttl = max(60, min(int(payload.get('ttl', 86400)), 604800))
    except (TypeError, ValueError):
        ttl = 86400

    if not _safe_push_action_url(action_url):
        action_url = '/'

    if module == 'chamados' and context == 'chamados-created':
        if not _created_push_still_actionable(action_url, workspace_id):
            logger.info('[notifications] aviso de abertura obsoleto descartado: %s', event_id)
            return True

    if payload.get('expires_at'):
        try:
            expires_at = datetime.fromisoformat(str(payload['expires_at']).replace('Z', '+00:00'))
            if expires_at.tzinfo is None:
                raise ValueError('timezone required')
        except (ValueError, TypeError) as exc:
            raise ValueError('invalid notification expiration') from exc
        if datetime.now(timezone.utc) >= expires_at:
            return True  # obsolete reservation: do not deliver after its start

    if module == 'reservalab' and context == 'tablet' and payload.get('reservation_id'):
        # A queued tablet reminder must not outlive a cancellation, reschedule
        # or campus transfer. A failed read leaves the event available for retry.
        try:
            reservation_id = str(uuid.UUID(str(payload['reservation_id'])))
        except (ValueError, TypeError):
            raise ValueError('invalid tablet reservation identity')
        if not workspace_id or not payload.get('expires_at'):
            raise ValueError('tablet reminder missing scope or start time')
        if not _require_supabase():
            raise RuntimeError('tablet revalidation unavailable')
        response = requests.get(
            f'{_SUPABASE_URL}/rest/v1/tablet_reservations',
            params={'id': f'eq.{reservation_id}', 'workspace_id': f'eq.{workspace_id}',
                    'status': 'eq.ativa', 'select': 'horario_inicio'},
            headers=_supabase_headers(), timeout=8,
        )
        if not response.ok:
            raise RuntimeError('tablet revalidation failed')
        rows = response.json()
        if not isinstance(rows, list):
            raise RuntimeError('invalid tablet revalidation response')
        if not rows:
            return True
        current_start = datetime.fromisoformat(str(rows[0]['horario_inicio']).replace('Z', '+00:00'))
        if current_start.tzinfo is None:
            raise ValueError('invalid tablet start time')
        if current_start != expires_at:
            return True

    if module == 'reservalab' and context == 'lab-reserva' and payload.get('reservation_id'):
        if not payload.get('expires_at'):
            raise ValueError('lab reminder missing start time')
        if not _lab_reminder_current(workspace_id, payload['reservation_id'], expires_at, lab_snapshots):
            return True
        # Source reads can take time; recheck before publishing the reminder.
        if datetime.now(timezone.utc) >= expires_at:
            return True

    # Preserve the operational recipient restriction of the legacy reminder.
    if module == 'reservalab' and context in ('lab-reserva', 'tablet'):
        min_level = 'full'

    if module == 'auth' and context == 'pending-user':
        # Recheck the applicant and current active super-admin privileges.
        # A subscription snapshot may be stale after account approval/demotion.
        pending_id = parse_qs(urlparse(action_url).query).get('pending', [''])[0]
        try:
            pending_id = str(uuid.UUID(pending_id))
        except (TypeError, ValueError):
            return True
        if not _require_supabase():
            raise RuntimeError('approval revalidation unavailable')
        pending = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles',
            params={'id': f'eq.{pending_id}', 'status': 'eq.pending', 'select': 'id'},
            headers=_supabase_headers(), timeout=8,
        )
        if not pending.ok:
            raise RuntimeError('approval revalidation failed')
        if not pending.json():
            return True
        admins = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles',
            params={'status': 'eq.active', 'is_super_admin': 'eq.true', 'select': 'id,notify_settings'},
            headers=_supabase_headers(), timeout=8,
        )
        if not admins.ok:
            raise RuntimeError('approval recipient revalidation failed')
        eligible_admins = {}
        for row in admins.json():
            settings = row.get('notify_settings') or {}
            if not settings.get('muted') and (settings.get('apps') or {}).get('auth', {}).get('push', True):
                eligible_admins[str(row['id'])] = row
    else:
        eligible_admins = None

    targeting_module = module
    if module and module not in _MODULE_PUSH_ACTIONS:
        # Eventos de autenticação/aprovação são direcionados ao usuário e não
        # dependem de Action de um módulo de produto. Outros módulos sem regra
        # RBAC cadastrada falham fechados em vez de virar broadcast.
        if user_id or target_super_admin is True:
            targeting_module = None
        else:
            raise ValueError('módulo sem política RBAC de Push')
    strict_stock_movement = module == 'stock' and context in ('stock-loan', 'stock-return')
    if strict_stock_movement and not workspace_id:
        raise ValueError('movimento de estoque sem campus')
    scoped_chamados = module == 'chamados' and (min_level in ('claim', 'full')
        or context in ('chamados-created', 'chamados-claimed', 'chamados-assigned'))
    if scoped_chamados and not workspace_id:
        raise ValueError('aviso operacional de chamados sem campus')
    subs = _target_subs(
        module=targeting_module,
        workspace_id=workspace_id,
        user_id=user_id,
        role=role,
        min_level=min_level,
        strict=True,
    )
    if eligible_admins is not None:
        subs = [sub for sub in subs if str((sub.get('user') or {}).get('id') or '') in eligible_admins]
    elif target_super_admin is True:
        subs = [
            sub for sub in subs
            if bool((sub.get('user') or {}).get('is_super_admin'))
        ]
    exclude_user_id = str(payload.get('exclude_user_id') or '').strip()
    if exclude_user_id:
        subs = [
            sub for sub in subs
            if str((sub.get('user') or {}).get('id') or '') != exclude_user_id
        ]

    if payload.get('persist_inapp') is True:
        _persist_periodic_bell(event_id, payload, title, message, action_url)

    if not subs:
        return True

    accepted, rejected, unknown, skipped, dedup_failed = _push_notify_subs_dedup(
        subs,
        event_id,
        ttl,
        title,
        message,
        url=action_url,
        user_id=user_id,
        workspace_id=workspace_id,
        context=context,
        module=module,
        tag=f"notification:{event_id}",
        actions=payload.get('actions'),
    )

    # Resultado desconhecido e falha de dedup exigem retry. Rejeições são
    # terminais (ex.: subscription expirada removida); skips são dedup válido.
    if unknown or dedup_failed:
        raise RuntimeError(
            f'push inconclusivo: accepted={accepted}, rejected={rejected}, '
            f'unknown={unknown}, skipped={skipped}, dedup_failed={dedup_failed}'
        )
    return True


def _run_notification_worker(publish_limit: int, consume_limit: int) -> tuple[dict, int]:
    """Núcleo compartilhado: cron legado e tick assinado usam os mesmos locks."""
    if redis is None:
        return {'error': 'Upstash Redis não configurado'}, 503
    if not pg_store.is_configured():
        return {'error': 'PostgreSQL não configurado'}, 503
    try:
        worker_id = f"{os.environ.get('VERCEL_REGION', 'worker')}:{uuid.uuid4().hex}"
        if os.environ.get("VERCEL_ENV") == "preview":
            if not _qstash_tick_destination():
                return {"error": "Preview de notificações não habilitada"}, 503
            queue = NotificationQueue(redis, stream="labhub:staging:notifications:stream:v1", group="labhub-staging-notification-workers")
        else:
            queue = NotificationQueue(redis)
        published = publish_pending(
            pg_store.store, queue, worker_id, limit=publish_limit,
        )
        lab_snapshots = {}
        def deliver(event_id, payload):
            return _deliver_outbox_notification(event_id, payload, lab_snapshots=lab_snapshots)
        processed = process_pending(
            pg_store.store, queue, worker_id, deliver,
            count=consume_limit,
        )
        return {
            'status': 'ok',
            'worker_id': worker_id,
            'published': published,
            'processed': processed,
        }, 200
    except Exception as exc:
        logger.exception('notification worker failed: %s', type(exc).__name__)
        return {'error': 'Falha no worker de notificações'}, 503


@_route_once('/api/notifications/worker', methods=['POST'])
@require_cron
def notifications_worker():
    """Endpoint legado protegido por CRON_SECRET (mantido como fallback)."""
    try:
        body = request.get_json(silent=True) or {}
        publish_limit = max(1, min(int(body.get('publish_limit', 20)), 50))
        consume_limit = max(1, min(int(body.get('consume_limit', 10)), 25))
    except (TypeError, ValueError) as exc:
        return jsonify({'error': f'Parâmetros inválidos: {str(exc)[:120]}'}), 400
    result, code = _run_notification_worker(publish_limit, consume_limit)
    return jsonify(result), code


def _periodic_inventory_check(kind, now):
    def read(schema, table, params):
        if not _require_supabase():
            raise RuntimeError('inventory database unavailable')
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/{table}', params=params,
            headers={**_supabase_headers(), 'Accept-Profile': schema}, timeout=6,
        )
        if not resp.ok:
            raise RuntimeError('inventory read failed')
        return resp.json()
    def enqueue(*args, **kwargs):
        return _queue_push_event(*args, **kwargs, persist_inapp=True)
    if redis is None:
        raise RuntimeError('inventory continuation store unavailable')
    prefix = 'labhub:staging:' if os.environ.get('VERCEL_ENV') == 'preview' else 'labhub:'
    key = prefix + 'notifications:inventory-cursor:v1:' + kind
    cursor = redis.get(key)
    if cursor:
        cursor = str(uuid.UUID(str(cursor)))
    result = run_inventory_check(kind, now, read=read, enqueue=enqueue, cursor=cursor)
    if 'next_cursor' in result:
        next_cursor = result.pop('next_cursor')
        if next_cursor:
            next_cursor = str(uuid.UUID(next_cursor))
            if redis.set(key, next_cursor, ex=604800) != 'OK':
                raise RuntimeError('inventory continuation write failed')
        elif cursor:
            redis.delete(key)
    return result


@_route_once(_QSTASH_TICK_PATH, methods=['POST'])
def notifications_qstash_tick():
    """Tick QStash assinado: outbox de push e dispatcher dos workflows.

    O agendador executa, mas só há Push se existir evento/aviso elegível.
    As cobranças em si são por chamado e revalidam status/responsável
    antes de cada envio; concorrência com o cron legado usa locks e dedup.
    """
    if not _qstash_tick_destination():
        return jsonify({'error': 'Não encontrado'}), 404

    # Body e destino têm contrato fixo: sem URL arbitrária, JWT exposto ou
    # parâmetros que permitam alterar lote, campus, destinatários ou intervalo.
    if request.content_length is not None and request.content_length > 256:
        return jsonify({'error': 'Assinatura inválida'}), 401
    raw_body = request.get_data(cache=False)
    try:
        verified = _verify_qstash_tick(
            raw_body,
            request.headers.get('Upstash-Signature', ''),
        )
    except (RuntimeError, ImportError):
        logger.warning('[notifications] QStash tick indisponível: credenciais ou SDK')
        return jsonify({'error': 'Agendador indisponível'}), 503
    if not verified:
        return jsonify({'error': 'Assinatura inválida'}), 401

    if raw_body == _QSTASH_PERIODIC_BODY and _periodic_producers_enabled():
        # Recover critical work before any slow external spreadsheet reads.
        try:
            workflow_result = _drain_chamado_workflow_outbox(limit=5)
        except Exception as exc:
            logger.warning('[notifications] dispatch QStash falhou: %s', type(exc).__name__)
            workflow_result = {'error': type(exc).__name__}
        queue_result, queue_code = _run_notification_worker(5, 5)
        # Distinct signed job: event wake-ups never scan external spreadsheets.
        # This job replaces the 5-minute schedule body only; fast event wakeups
        # continue using the original body. No additional schedule is needed.
        results = {}
        try:
            outcome = _check_pending_users(require_outbox=True)
            results['approval'] = outcome if isinstance(outcome, dict) else {'error': 'invalid result'}
        except Exception as exc:
            logger.warning('[notifications] approval periodic failed: %s', type(exc).__name__)
            results['approval'] = {'error': 'check failed'}
        now = datetime.now(timezone(timedelta(hours=-3)))
        inventory_kind = due_inventory_check(now)
        if inventory_kind:
            try:
                results[inventory_kind] = _periodic_inventory_check(inventory_kind, now)
            except Exception as exc:
                logger.warning('[notifications] inventory periodic failed: %s', type(exc).__name__)
                results[inventory_kind] = {'error': 'check failed'}
        try:
            outcome = _internal_push_check(strict_scope=True)
            results['reservalab'] = outcome if isinstance(outcome, dict) else {'error': 'invalid result'}
        except Exception as exc:
            logger.warning('[notifications] reservation periodic failed: %s', type(exc).__name__)
            results['reservalab'] = {'error': 'check failed'}
        queued = sum(int(result.get('queued') or 0) for result in results.values())
        delivery, code = ({'status': 'not_needed'}, 200)
        if queued:
            delivery, code = _run_notification_worker(5, 5)
        failed = (queue_code != 200 or code != 200 or workflow_result.get('error')
                  or workflow_result.get('reconcile_error')
                  or any(result.get('error') for result in results.values()))
        return jsonify({
            'status': 'error' if failed else 'ok',
            'periodic': results,
            'queue': queue_result,
            'chamados': workflow_result,
            'periodic_delivery': delivery,
        }), (503 if failed else 200)

    queue_result, queue_code = _run_notification_worker(5, 5)
    try:
        workflow_result = _drain_chamado_workflow_outbox(limit=5)
    except Exception as exc:
        logger.warning('[notifications] dispatch QStash falhou: %s', type(exc).__name__)
        workflow_result = {'error': type(exc).__name__}

    failed = (queue_code != 200 or workflow_result.get('error')
              or workflow_result.get('reconcile_error'))
    return jsonify({
        'status': 'error' if failed else 'ok',
        'queue': queue_result,
        'chamados': workflow_result,
    }), (503 if failed else 200)


# ── Notificações in-app (sino) bem-vindo do painel do admin ─────────────────

@_route_once('/api/app-notifications', methods=['POST'])
@require_auth
@require_admin
def app_notifications_persist():
    """Persiste uma notificação in-app (sino) para entrega cross-device.

    Chamado pelo painel do admin junto com /api/push/send (que dispara o push).
    A leitura acontece no GET /api/app-notifications, escopado por workspace.
    """
    if not pg_store.is_configured():
        return jsonify({'error': 'PostgreSQL não configurado'}), 503
    try:
        body = request.get_json() or {}
        ntf_id = str(body.get('id') or '').strip()
        if not ntf_id:
            return jsonify({'error': 'id é obrigatório'}), 400
        payload = {
            'id': ntf_id,
            'workspace_id': body.get('workspace_id') or None,
            'title': str(body.get('title') or ''),
            'body': str(body.get('body') or ''),
            'type': body.get('type') or 'system',
            'severity': body.get('severity') or 'info',
            'module': body.get('module') or None,
            'audience': body.get('audience') or None,
            'target_role': body.get('targetRole') or None,
            'target_super_admin': body.get('targetSuperAdmin'),
            'target_user_id': body.get('targetUserId') or None,
            'action_url': body.get('actionUrl') or '/',
        }
        event_payload = {
            'title': payload['title'],
            'body': payload['body'],
            'module': payload['module'],
            'workspace_id': payload['workspace_id'],
            'target_role': payload['target_role'],
            'target_super_admin': payload['target_super_admin'],
            'target_user_id': payload['target_user_id'],
            'action_url': payload['action_url'],
        }
        created = pg_store.store.notification_create_with_outbox(
            payload, event_payload,
        )
        return jsonify({
            'status': 'queued' if created else 'duplicate',
            'id': ntf_id,
        }), 202 if created else 200
    except Exception as e:
        logger.error("app notifications persist error: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/app-notifications', methods=['GET'])
@require_auth
def app_notifications_list():
    """Lista notificações recentes ou somente as posteriores a um cursor autenticado.

    O snapshot completo mantém a reconciliação periódica. Leituras incrementais
    usam cursor composto (created_at, id), com ordem estável para empates.
    """
    if not _require_supabase():
        return jsonify({'error': 'Serviço de notificações indisponível'}), 503
    try:
        cursor_created_at = request.args.get('after_created_at')
        cursor_id = request.args.get('after_id')
        incremental = cursor_created_at is not None or cursor_id is not None
        if incremental:
            if not cursor_created_at or not cursor_id or len(cursor_created_at) > 64:
                return jsonify({'error': 'Cursor inválido'}), 400
            try:
                parsed_cursor = datetime.fromisoformat(
                    cursor_created_at.replace('Z', '+00:00')
                )
                if parsed_cursor.tzinfo is None:
                    raise ValueError('timezone required')
            except (TypeError, ValueError):
                return jsonify({'error': 'Cursor inválido'}), 400
            if not re.fullmatch(r'[A-Za-z0-9:_-]{1,128}', cursor_id):
                return jsonify({'error': 'Cursor inválido'}), 400

        user = g.user or {}
        is_super = bool(user.get('is_super_admin'))
        ws_ids = set(_get_user_workspace_ids(g.user_id)) if not is_super else None

        # Apply coarse audience constraints before LIMIT, so a different
        # campus's recent events cannot consume the entire query window.
        def safe_id(value):
            value = str(value)
            if not re.fullmatch(r'[A-Za-z0-9_-]+', value):
                raise ValueError('invalid notification audience identifier')
            return value

        filters = [f'or(target_user_id.is.null,target_user_id.eq.{safe_id(g.user_id)})']
        if not is_super:
            filters.append('or(target_super_admin.is.null,target_super_admin.eq.false)')
            scopes = ','.join(safe_id(w) for w in sorted(ws_ids))
            filters.append(f'or(workspace_id.is.null,workspace_id.in.({scopes}))'
                           if scopes else 'workspace_id.is.null')
        page_limit = 100 if incremental else 50
        params = {
            'select': '*',
            'order': 'created_at.asc,id.asc' if incremental else 'created_at.desc,id.desc',
            'limit': page_limit,
            'and': '(' + ','.join(filters) + ')',
        }
        if incremental:
            # Cursor IDs are restricted above to a PostgREST-safe alphabet.
            # The OR expression handles multiple rows sharing the same timestamp.
            params['or'] = (
                f'(created_at.gt.{cursor_created_at},'
                f'and(created_at.eq.{cursor_created_at},id.gt."{cursor_id}"))'
            )
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/app_notifications',
            params=params,
            headers=_supabase_headers(),
            timeout=10,
        )
        if not resp.ok:
            return jsonify({'error': 'Falha ao consultar notificações'}), 503
        rows = resp.json()
        if not isinstance(rows, list):
            return jsonify({'error': 'Resposta inválida de notificações'}), 503
        out = []
        periodic_allowed = None
        for r in rows or []:
            # Notificações direcionadas a uma pessoa são privadas no backend;
            # não confiar no filtro visual do cliente para proteger o conteúdo.
            target_user_id = r.get('target_user_id')
            if target_user_id and str(target_user_id) != str(g.user_id):
                continue
            # Notificações explicitamente restritas ao super admin não devem
            # chegar sequer na resposta da API de usuários comuns.
            if r.get('target_super_admin') is True and not is_super:
                continue
            w = r.get('workspace_id')
            if str(r.get('id') or '').startswith('periodic:') and not is_super:
                if periodic_allowed is None:
                    periodic_allowed = _periodic_bell_authorizer(g.user_id)
                if not periodic_allowed(r):
                    continue
            if is_super:
                out.append(r)
            elif w is None or (w and str(w) in ws_ids):
                out.append(r)

        # Cursor avança pela última linha consultada, mesmo quando a linha é
        # descartada por uma regra fina de autorização. Isso evita repetir a
        # mesma linha em todas as leituras incrementais.
        cursor_row = (rows[-1] if incremental else (rows[0] if rows else None))
        next_cursor = None
        if isinstance(cursor_row, dict) and cursor_row.get('id') and cursor_row.get('created_at'):
            next_cursor = {
                'created_at': str(cursor_row['created_at']),
                'id': str(cursor_row['id']),
            }
        return jsonify({
            'notifications': out[:page_limit],
            'cursor': next_cursor,
            'has_more': bool(incremental and len(rows) == page_limit),
            'periodic_window': not incremental,
        })
    except Exception as e:
        logger.error("app notifications error: %s", e)
        return jsonify({'error': 'Falha ao consultar notificações'}), 503


# ── Zerar dados (factory reset) ──

WIPE_TOKEN = os.environ.get('WIPE_TOKEN', '')

# Tabelas operacionais apagadas no wipe. Config (workspaces/perfis/cargos) é preservada.
WIPE_TABLES = [
    # public (filhos primeiro para respeitar FKs)
    ('public', 'tv_music_tracks'),
    ('public', 'tv_music_queues'),
    ('public', 'tv_gallery_photos'),
    ('public', 'tv_galleries'),
    ('public', 'tv_schedule_targets'),
    ('public', 'tv_schedule_days'),
    ('public', 'tv_schedules'),
    ('public', 'tv_events'),
    ('public', 'tv_playlists'),
    ('public', 'tv_announcements'),
    ('public', 'tv_calendar_cache'),
    ('public', 'tv_urgent_announcements'),
    ('public', 'tv_activation_codes'),
    ('public', 'tablet_reservations'),
    ('public', 'chamados_tickets'),
    # schema stock
    ('stock', 'stock_movements'),
    ('stock', 'stock_maintenance'),
    ('stock', 'inventory_counts'),
    ('stock', 'inventory_cycles'),
    ('stock', 'stock_kits'),
    ('stock', 'notifications'),
    ('stock', 'stock_items'),
    # schema pcare
    ('pcare', 'action_logs'),
    ('pcare', 'pc_checklists'),
    ('pcare', 'checklist_templates'),
    ('pcare', 'part_usage'),
    ('pcare', 'maintenance'),
    ('pcare', 'parts'),
    ('pcare', 'pcs'),
]


@_route_once('/api/admin/wipe', methods=['POST'])
@require_auth
@require_admin
@require_action_rbac('admin.system.wipe', scope='global')
def admin_wipe():
    """Apaga TODAS as linhas das tabelas operacionais (stock, pcare, chamados, TV).

    Requer o header `X-Wipe-Token` igual a WIPE_TOKEN (variável de ambiente).
    Auth required, super admin required.
    """
    token = (request.headers.get('X-Wipe-Token') or '').strip()
    if not WIPE_TOKEN or token != WIPE_TOKEN:
        return jsonify({'error': 'Token inválido ou não configurado'}), 403
    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        results = {}
        for schema, table in WIPE_TABLES:
            headers = dict(_supabase_headers())
            if schema in ('stock', 'pcare'):
                headers['Accept-Profile'] = schema
                headers['Content-Profile'] = schema
            try:
                # WHERE é obrigatório (extensão safeupdate no Supabase).
                # 404 = tabela ainda não criada no projeto (sem dados para apagar).
                resp = requests.delete(
                    f'{_SUPABASE_URL}/rest/v1/{table}?id=neq.00000000-0000-0000-0000-000000000000',
                    headers={**headers, 'Prefer': 'return=minimal'},
                    timeout=20,
                )
                if resp.status_code == 204:
                    results[table] = 'ok'
                elif resp.status_code == 404:
                    results[table] = 'sem-tabela'
                else:
                    results[table] = f'HTTP {resp.status_code}'
            except Exception as e:
                logger.error("Erro ao limpar %s: %s", table, e)
                results[table] = 'erro'
        return jsonify({'wipe': results})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ── App data purge (TV) ──────────────────────────────────────────────────────
#
# Fluxo do PR 5: describe (contagens reais) → backup obrigatório → purge
# transacional → audit. Toda a lógica destrutiva vive em UMA função SQL
# (public.purge_tv_app_data, migration 032) executada via rpc: ou tudo
# acontece (backup + deletes + audit) ou nada acontece.
#
# Autorização: @require_auth + @require_workspace validam identidade e
# membership; o gate de gerência resolve a Action 'admin.app.purge' (escopo
# workspace) no RBAC 2.0 (memberships/role_permissions) — super admin ⇒ allow;
# default deny. Não há fallback por profile.role (F2-C: RBAC 2.0 ON-only).
#
# Workspace NUNCA vem do corpo como autoridade: g.workspace_id é resolvido e
# validado pelo require_workspace (membership contra o JWT); o valor é apenas
# repassado às funções SQL, que escopam todos os predicates por ele.

APP_DATA_PURGE_MAX_ROWS = 50000
APP_DATA_PURGE_MAX_BYTES = 32 * 1024 * 1024  # 32 MB de JSONB

SUPPORTED_PURGE_APPS = ('tv',)


def _require_workspace_app_manager():
    """403 a menos que o usuário tenha permissão de gerência do app do workspace.

    Autoridade única do RBAC 2.0 (ON-only): resolve 'admin.app.purge' no
    workspace via rbac_can — super admin ⇒ allow (bypass); permissões/overrides
    das tabelas RBAC; default deny. Nenhum fallback por profile.role.

    Retorna Response de erro ou None.
    """
    user = getattr(g, 'user', None) or {}
    result = rbac_two_can(user, getattr(g, 'workspace_id', None), 'admin.app.purge', scope='workspace')
    if result:
        return None
    return _forbidden('Permissão insuficiente')


def _validate_purge_app_id():
    """Valida appId/app_id do corpo contra os apps suportados hoje (apenas tv).

    Retorna (app_id, error_response). Campos workspace_id/workspace no corpo são
    ignorados como autoridade — quem manda é g.workspace_id.
    """
    body = request.get_json(silent=True) or {}
    app_id = str(body.get('appId') or body.get('app_id') or '').strip()
    if not app_id:
        return None, (jsonify({'error': 'appId é obrigatório'}), 400)
    if app_id not in SUPPORTED_PURGE_APPS:
        return None, (jsonify({'error': f'App "{app_id}" não suporta limpeza de dados'}), 400)
    if body.get('workspaceId') and str(body['workspaceId']) != str(g.workspace_id):
        # Rejeita explicitamente tentativa de apontar outro workspace.
        return None, _forbidden('Access denied to this workspace')
    return app_id, None


def _rpc(function_name: str, params: dict):
    """Chama uma função SQL via PostgREST RPC com service_role."""
    return requests.post(
        f'{_SUPABASE_URL}/rest/v1/rpc/{function_name}',
        headers=_supabase_headers(),
        json=params,
        timeout=60,
    )


def _supabase_unavailable():
    return jsonify({'error': 'Supabase não configurado'}), 503


@_route_once('/api/admin/app-data/describe', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
@require_action_rbac('admin.app.purge', scope='workspace')
def admin_app_data_describe():
    """Contagens reais dos dados de conteúdo da TV do workspace autenticado.

    Body: {"appId": "tv"} (obrigatório; outros apps → 400).
    Resposta: { ok, appId, workspaceId, tables:{...}, total }
    """
    manager_err = _require_workspace_app_manager()
    if manager_err:
        return manager_err

    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return _supabase_unavailable()

    app_id, err = _validate_purge_app_id()
    if err:
        return err

    try:
        resp = _rpc('describe_tv_app_data', {'p_workspace': g.workspace_id})
        if resp.status_code != 200:
            logger.error("[app-data] describe rpc %s: %s", resp.status_code, resp.text[:300])
            return jsonify({'error': 'Não foi possível calcular as contagens'}), 502
        data = resp.json() or {}
        tables = data.get('tables') or {}
        return jsonify({
            'ok': True,
            'appId': app_id,
            'workspaceId': g.workspace_id,
            'tables': tables,
            'total': data.get('total', 0),
        })
    except Exception as e:
        logger.error("[app-data] describe error: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/app-data/purge', methods=['POST'])
@require_auth
@require_workspace
@require_module_auth('tv')
@require_action_rbac('admin.app.purge', scope='workspace')
def admin_app_data_purge():
    """Limpa os dados de conteúdo da TV do workspace autenticado.

    Ordem garantida server-side (uma única transação SQL):
      contagens → guarda de tamanho → BACKUP → DELETEs → AUDIT.
    Backup falhou/estourou limite ⇒ nada é apagado.

    Body: {"appId": "tv"}. workspace_id do corpo nunca é autoridade.
    Concorrência: advisory lock por workspace dentro da função SQL serializa
    purges simultâneos (o segundo executa depois e encontra zero linhas).
    """
    manager_err = _require_workspace_app_manager()
    if manager_err:
        return manager_err

    if not _SUPABASE_URL or not _SUPABASE_SERVICE_KEY:
        return _supabase_unavailable()

    app_id, err = _validate_purge_app_id()
    if err:
        return err

    actor = g.user or {}
    actor_name = actor.get('name') or actor.get('email') or ''

    try:
        resp = _rpc('purge_tv_app_data', {
            'p_workspace': g.workspace_id,
            'p_actor_id': g.user_id,
            'p_actor_name': actor_name,
            'p_max_rows': APP_DATA_PURGE_MAX_ROWS,
            'p_max_bytes': APP_DATA_PURGE_MAX_BYTES,
        })

        if resp.status_code == 200:
            data = resp.json() or {}
            result_kind = data.get('result')
            deleted = data.get('deleted') or {}
            total = int(data.get('totalDeleted') or 0)
            payload = {
                'ok': True,
                'appId': app_id,
                'backupId': data.get('backupId'),
                'backupExpiresAt': data.get('backupExpiresAt'),
                'deleted': deleted,
                'totalDeleted': total,
                'auditId': data.get('auditId'),
            }
            if result_kind == 'empty':
                payload['empty'] = True
            logger.info(
                "[app-data] purge ws=%s app=%s total=%s backup=%s audit=%s actor=%s",
                g.workspace_id, app_id, total, data.get('backupId'), data.get('auditId'), g.user_id,
            )
            return jsonify(payload)

        text = resp.text or ''
        logger.error("[app-data] purge rpc %s: %s", resp.status_code, text[:300])
        if 'APP_DATA_BACKUP_TOO_LARGE' in text:
            return jsonify({
                'error': (
                    'O volume de dados excede o limite seguro de backup. '
                    'Nada foi removido. Solicite limpeza administrativa específica.'
                ),
                'code': 'backup_too_large',
            }), 413
        if 'WORKSPACE_NOT_FOUND' in text:
            return jsonify({'error': 'Workspace não encontrado'}), 404
        # Qualquer outro erro ⇒ rollback total no banco; mensagem segura.
        return jsonify({'error': 'Não foi possível concluir a limpeza. Nenhum dado foi removido.'}), 500
    except Exception as e:
        logger.error("[app-data] purge error: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/events', methods=['GET'])
@require_auth
def chamados_events_list(ticket_id):
    """Histórico (timeline) de um chamado, do mais novo para o mais antigo.

    Duas vias, nesta ordem (mesma gramática do detalhe do #339):

    · **Via A — operacional:** `ticket.view` no workspace do recurso, pelo
      mecanismo RBAC 2.0 já existente. Inalterada: quem tem a Action continua
      vendo a timeline COMPLETA, sem filtro de tipo nenhum.

    · **Via B — pessoal:** se, e somente se, a Via A negar, o solicitante do
      PRÓPRIO chamado (`reportedByUserId == g.user_id`). O dono acompanha a
      evolução do que abriu; a timeline que ele recebe é a de tipo allowlisted,
      que é a menor possível.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))

        # `reportedByUserId` entra no `select=` porque é o dado da Via B. Ele é
        # lido do BANCO e nunca de um parâmetro do request — é a mesma coluna que
        # a #339 já usa para abrir o detalhe, então a Via B não inventa uma
        # fonte de identidade, reaproveita a que o servidor gravou na criação.
        fetch_ticket = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
            f'&select=workspace_id,reportedByUserId',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch_ticket.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        t_rows = fetch_ticket.json() or []
        if not t_rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket_ws = t_rows[0].get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403
        # Etapa 6 — workspace do recurso resolvido; enforce ticket.view (timeline).
        g.workspace_id = ticket_ws
        err = _require_action_in_handler('ticket.view', scope='workspace',
                                         resource_type='ticket', resource_id=ticket_id)
        via_pessoal = False
        if err:
            # ── Via B — pessoal ─────────────────────────────────────────────────
            # Só entra quando a Via A (operacional) JÁ negou, e é alcançada
            # DEPOIS do check de workspace acima, que continua barrando antes:
            # chamado de outra unidade não chega aqui, então a Via B nunca vira
            # atalho de workspace nem oráculo de existência.
            #
            # A identidade é o `g.user_id`, o `sub` do JWT validado por
            # `@require_auth`. NENHUM dos dois lados vem do request: não há
            # query string, body, header, `mine=true` ou `owner` que mova esta
            # comparação — os testes de IDOR travam exatamente isso.
            #
            # Guardas explícitas porque `str(None or '')` e `str('' or '')`
            # colidem em `''`: sem elas, um chamado anônimo (`reportedByUserId`
            # NULL) casaria com um `g.user_id` vazio.
            actor_id = str(getattr(g, 'user_id', None) or '').strip()
            owner_id = str(t_rows[0].get('reportedByUserId') or '').strip()
            if not (actor_id and owner_id and actor_id == owner_id):
                return err
            via_pessoal = True

        url = (
            f'{_SUPABASE_URL}/rest/v1/ticket_events?ticket_id=eq.{quote(ticket_id)}'
            f'&order=createdAt.desc&select={CHAMADOS_EVENT_READ_SELECT}'
        )
        if via_pessoal:
            url += f'&type={_CHAMADOS_REQUESTER_EVENT_TYPE_FILTER}'

        resp = requests.get(
            url,
            headers=_supabase_headers(),
            timeout=10,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao buscar o histórico'}), 502
        events = []
        for ev in (resp.json() or []):
            # Segunda camada da allowlist de tipo (a primeira é o `type=in.(...)`
            # acima, que evita buscar o que não será devolvido). Um `type`
            # desconhecido, ausente ou fora da allowlist nunca vira resposta —
            # `ticket_events.type` é texto livre, sem CHECK no banco.
            if via_pessoal and ev.get('type') not in _CHAMADOS_REQUESTER_EVENT_TYPE_SET:
                continue
            try:
                urls = json.loads(ev.get('photo_urls') or '[]')
            except (TypeError, ValueError):
                urls = []
            # Projeção explícita, espelhando o endpoint público: só o que o
            # consumidor lê. `ticket_id` e `workspace_id` não saem — o segundo
            # é dado de escopo interno, e ambos são redundantes numa timeline que
            # já é de um chamado só. reasonCode/reasonLabel saem para o histórico
            # registrar o motivo estruturado da espera/indeferimento (#367).
            events.append({
                'id': ev.get('id'),
                'type': ev.get('type'),
                'content': ev.get('content'),
                'author': ev.get('author'),
                'photos': urls if isinstance(urls, list) else [],
                'createdAt': ev.get('createdAt'),
                'reasonCode': ev.get('reasonCode'),
                'reasonLabel': ev.get('reasonLabel'),
            })
        return jsonify({'events': events})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/events', methods=['POST'])
@require_auth
def chamados_events_create(ticket_id):
    """Comentário/suporte visual no chamado (solicitante ou técnico), com até 2 fotos."""
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        fetch = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=id,workspace_id,status,assignedToUserId',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        rows = fetch.json() or []
        if not rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket = rows[0]

        # SEC-01: Verify ticket belongs to user's workspace
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))
        ticket_ws = ticket.get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403
        # Etapa 6 — workspace do recurso resolvido; enforce ticket.comment ANTES
        # de criar o evento (timeline auditable).
        g.workspace_id = ticket_ws
        err = _require_action_in_handler('ticket.comment', scope='workspace',
                                         resource_type='ticket', resource_id=ticket_id)
        if err:
            return err

        # Ownership (sempre ativo): outro técnico não pode comentar/operar um
        # chamado que já pertence a outro técnico. Líder/admin/super podem.
        err = _enforce_ownership(user, ticket, ticket_ws, ticket_id)
        if err:
            return err

        body = request.get_json() or {}
        content = str(body.get('content') or '').strip()[:1000]
        author = str(user.get('name') or '').strip()[:120]
        photos = body.get('photos') or []

        if not isinstance(photos, list):
            return jsonify({'error': 'photos deve ser uma lista'}), 400
        if len(photos) > 2:
            return jsonify({'error': 'Máximo de 2 fotos por evento'}), 400
        for p in photos:
            pv = str(p or '').strip()
            if not _is_valid_photo(pv):
                return jsonify({'error': 'Foto inválida'}), 400
        if not content and not photos:
            return jsonify({'error': 'Escreva um comentário ou anexe uma foto'}), 400

        event = _record_ticket_event(
            ticket_id,
            ticket.get('workspace_id'),
            'comentario',
            content=content,
            author=author or 'Anônimo',
            photo_urls=json.dumps([str(p) for p in photos], ensure_ascii=False),
        )
        if not event:
            return jsonify({'error': 'Erro ao gravar o evento'}), 502
        try:
            event['photos'] = json.loads(event.get('photo_urls') or '[]')
        except (TypeError, ValueError):
            event['photos'] = []
        record_app_audit(
            workspace_id=ticket.get('workspace_id'),
            actor_id=user.get('id'),
            actor_name=user.get('name'),
            action='commented',
            entity='ticket',
            entity_id=ticket_id,
            entity_label=f'#{ticket.get("ticketNumber") or ""} · {ticket.get("roomName") or ""}',
            meta={'len': len(content), 'photos': len(photos)},
        )
        return jsonify({'event': event}), 201

    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/feedback', methods=['POST'])
@require_auth
def chamados_feedback(ticket_id):
    """AVALIAR ATENDIMENTO — caminho AUTENTICADO do feedback (issue #370).

    O próprio solicitante avalia o seu chamado concluído de QUALQUER
    dispositivo: não depende do tracking token do navegador onde o chamado foi
    aberto (o caso PC → celular). O caminho público por token continua existindo
    para quem não tem conta.

    Autorização (resolvida inteiramente no servidor; NADA de identidade,
    workspace ou posse vem do corpo da requisição):
      1. sessão válida (`@require_auth`, o `sub` do JWT validado);
      2. o chamado precisa estar num workspace do usuário (membership ativa),
         como em `mine=true` — super admin é capacidade de plataforma e não
         passa por este passo;
      3. `reportedByUserId == g.user_id` — a MESMA identidade do `mine=true` e
         da Via B do detalhe. Conhecer o id NÃO basta: um não-dono recebe 403,
         mesmo sabendo o UUID e com `ticket.view`.

    A gravação usa o núcleo compartilhado `_write_chamado_feedback`, então nota,
    elegibilidade (`resolvido`/`fechado`) e atomicidade (inclusive a corrida
    entre uma tentativa pública e uma autenticada) são idênticas ao caminho por
    token. Não há `ticket.view` nem Action RBAC aqui: é o dono avaliando o
    próprio chamado, o mesmo recorte pessoal de `mine=true`.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))

        fetch = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
            f'&select=workspace_id,reportedByUserId',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        rows = fetch.json() or []
        if not rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404

        ticket_ws = rows[0].get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403

        # Posse: só o PRÓPRIO solicitante. A identidade é `g.user_id` (o `sub` do
        # JWT); o `reportedByUserId` do banco é comparado aqui. Nunca do corpo.
        # Comparação com ambos não-vazios: um `reportedByUserId` NULL/'' (chamado
        # sem dono) nunca casa com uma identidade — fail-closed.
        actor_id = str(getattr(g, 'user_id', None) or user.get('id') or '').strip()
        owner_id = str(rows[0].get('reportedByUserId') or '').strip()
        if not actor_id or not owner_id or actor_id != owner_id:
            return jsonify({'error': 'Acesso negado a este chamado'}), 403

        row, error = _write_chamado_feedback(ticket_id, request.get_json() or {})
        if error:
            return error
        return jsonify({'ticket': _project_internal_ticket(row)})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/claim', methods=['POST'])
@require_auth
def chamados_claim(ticket_id):
    """COMEÇAR ATENDIMENTO — técnico assume o chamado para si.

    Modelo definitivo de atribuição:
      - Um técnico comum SÓ pode assumir um chamado SEM responsável.
      - Super admin também pode assumir, atuando como técnico (o chamado fica
        travado pelo nome/matrícula dele como responsável, igual a qualquer
        técnico — o cargo de super admin NÃO aparece como responsável).
      - A assunção é ATÔMICA no banco: a atualização só alcança linhas com
        assignedToUserId IS NULL. Se outro técnico assumiu primeiro, a atualização
        afeta 0 linhas e este request recebe 409 (já assumido).
      - Ao assumir, o status vai direto para 'a_caminho' (etapa manual removida).
      - Registra evento de atribuição + auditoria + notificações.

    Autorização:
      - Precisa ser membro do workspace do chamado.
      - RBAC ON → exige Action `ticket.claim` (técnico tem; líder passa).
      - RBAC OFF → qualquer membro autenticado do workspace pode claim (legado).
      - Se o chamado estiver `resolvido` ou `fechado`, o claim é uma
        REABERTURA e exige também `ticket.reopen` (RBAC 2.0, PR #327).
        `ticket.claim` NÃO implica `ticket.reopen`. A checagem extra acontece
        ANTES de qualquer mutação.
      - Apenas o responsável ou o líder/assigner podem (re)assumir um chamado
        já atribuído (geralmente desnecessário, mas a rota rejeita se não).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))

        fetch = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}&select=id,workspace_id,status,assignedTo,assignedToUserId,ticketNumber,roomName,problemCategory',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        rows = fetch.json() or []
        if not rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket = rows[0]
        ticket_ws = ticket.get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403

        g.workspace_id = ticket_ws

        # RBAC ON → Action `ticket.claim`. OFF → no-op (legado).
        err = _require_action_in_handler('ticket.claim', scope='workspace',
                                         resource_type='ticket', resource_id=ticket_id)
        if err:
            return err

        # Reabertura sob demanda: assumir um chamado `resolvido`/`fechado` é uma
        # REABERTURA — o claim o traz de volta para o fluxo ativo. Desde a PR #327
        # a reabertura exige `ticket.reopen`, e `ticket.claim` NÃO a implica.
        # Checagem feita ANTES de qualquer mutação (o PATCH atômico vem abaixo),
        # para que uma Action negada não deixe ticket parcialmente assumido.
        prev_status = str(ticket.get('status') or '').strip()
        is_reopening = prev_status in ('resolvido', 'fechado')
        if is_reopening:
            err = _require_action_in_handler('ticket.reopen', scope='workspace',
                                             resource_type='ticket', resource_id=ticket_id)
            if err:
                return err

        # Issue #367 — estados fora da fila operacional ativa não são assumidos:
        #   · `indeferido` é FINAL (nunca retomado, nunca reaberto por claim);
        #   · `em_espera` só sai pela retomada (→ em_atendimento), que é uma
        #     mudança de status e não uma assunção — o motivo anterior precisa
        #     ser preservado, o que o claim não faria.
        # Bloqueados ANTES de qualquer mutação (mesma fronteira do reopen).
        if prev_status == 'indeferido':
            return jsonify({'error': 'Este chamado foi indeferido e não pode ser assumido'}), 409
        if prev_status == 'em_espera':
            return jsonify({'error': 'Este chamado está em espera — retome o atendimento para assumir'}), 409

        # Ownership: se já tem responsável, só o próprio responsável, o
        # líder/assigner ou o super admin podem (re)assumir.
        err = _enforce_ownership(user, ticket, ticket_ws, ticket_id)
        if err:
            return err

        claimer_id = str(user.get('id') or '').strip()
        claimer_name = str(user.get('name') or '').strip() or 'Técnico'
        if not claimer_id:
            return jsonify({'error': 'Usuário inválido'}), 400

        # UPDATE ATÔMICO: só alcança linhas SEM responsável. 0 linhas ⇒ já assumido.
        # Já leva o status para 'a_caminho' (etapa manual removida da UI).
        # "Sem responsável" é gravado como string VAZIA (schema TEXT DEFAULT '',
        # formulário público grava ''), não NULL — logo o guard cobre '' e NULL
        # para não devolver 409 em chamado recém-aberto.
        now = datetime.now(timezone.utc).isoformat()
        claim_payload = {
            'assignedToUserId': claimer_id,
            'assignedTo': claimer_name,
            'status': 'a_caminho',
            'updatedAt': now,
        }
        if is_reopening:
            # Reabertura: limpa as marcas de conclusão para o chamado não ficar
            # 'a_caminho' com archived=true / closedAt preenchido. Mesmo conjunto
            # de campos que o PATCH (<id>) limpa na reabertura.
            claim_payload.update({
                'archived': False,
                'closedAt': None,
                'closedBy': '',
                'resolvedAt': None,
            })
        upd_resp = requests.patch(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?id=eq.{quote(ticket_id)}'
            f'&or=(assignedToUserId.is.null,assignedToUserId.eq.)',
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json=claim_payload,
            timeout=10,
        )
        if not upd_resp.ok:
            return jsonify({'error': 'Erro ao assumir chamado'}), 502
        updated_rows = upd_resp.json() or []
        if not updated_rows:
            # Chamado já foi assumido por outro técnico (race perdida).
            return jsonify({'error': 'Este chamado já foi assumido por outro técnico'}), 409

        updated = updated_rows[0]

        # Evento de atribuição no histórico.
        _record_ticket_event(
            ticket_id,
            ticket_ws,
            'atribuicao',
            content=f'{claimer_name} assumiu o chamado e está a caminho',
            author=claimer_name,
        )

        # Grava o status pós-claim no PostgreSQL para detecção de reabertura futura.
        # Best-effort: falha silenciosa se o store estiver indisponível.
        _record_terminal_status(ticket_id, 'a_caminho')

        # Auditoria do app (tabela 054): assunção — quem assumiu quando.
        record_app_audit(
            workspace_id=ticket_ws,
            actor_id=claimer_id,
            actor_name=claimer_name,
            action='claim',
            entity='ticket',
            entity_id=ticket_id,
            entity_label=f"#{ticket.get('ticketNumber') or ''} · {ticket.get('roomName') or ''}",
            meta={'prev_owner': str(ticket.get('assignedToUserId') or ''), 'new_owner': claimer_id},
        )

        # Auditoria do claim (side-channel RBAC).
        rbac_record_audit(
            actor_id=claimer_id,
            actor_is_super=user.get('is_super_admin'),
            action='ticket.claim',
            workspace_id=ticket_ws,
            scope='workspace',
            effect='allow',
            outcome='success',
            resource_type='ticket',
            resource_id=ticket_id,
            meta={'prev_owner': str(ticket.get('assignedToUserId') or ''), 'new_owner': claimer_id},
        )

        # Notifica quem assumiu e os demais técnicos do workspace.
        _notify_ticket_claimed(updated, claimer_name)

        # Mesma.allowlist interna da criação e do PATCH: `updated` é a
        # representação completa do PATCH no Supabase.
        return jsonify({'ticket': _project_internal_ticket(updated)})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/resume', methods=['POST'])
@require_auth
def chamados_resume(ticket_id):
    """Retomada atômica de chamado em `em_espera` por outro técnico do mesmo
    workspace (P3 #371).

    É a exceção ESTRITA ao ownership: um chamado em espera NÃO pode ficar
    travado pela disponibilidade do responsável anterior. Qualquer técnico
    autenticado com membership ativa + Actions `ticket.status` e `ticket.claim`
    no workspace pode retomar (reassumir) o chamado, tornando-se o novo
    responsável. A Action `ticket.claim` (migration 038) garante que quem assume
    a fila é alguém que EFETIVAMENTE atende — cargos de gestão/visualização
    (sem `ticket.claim`) não viram responsáveis por esta via. Isso NÃO libera o
    ownership nas demais rotas: comentar, editar, mudar status ou assumir o
    chamado de outro técnico seguem exigindo responsável, assigner ou super
    admin (PR #373).

    Concorrência (mesmo padrão do claim e do PATCH): UMA única atualização
    condicional — status anterior = `em_espera`. Se dois técnicos retomam ao
    mesmo tempo, um vence e o outro recebe 409 SEM eventos, auditoria ou
    notificação. A troca de responsável preserva o histórico: nada é apagado;
    o chamado ganha um evento `status` (retomada) e continua o mesmo
    `ticketNumber`, ficha e participantes.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))
        actor_id = str(user.get('id') or '').strip()
        actor_name = str(user.get('name') or '').strip() or 'Técnico'

        fetch = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
            '&select=id,workspace_id,status,assignedTo,assignedToUserId,ticketNumber,roomName,problemCategory',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        rows = fetch.json() or []
        if not rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket = rows[0]
        ticket_ws = ticket.get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403

        status_norm = str(ticket.get('status') or '')
        if status_norm != 'em_espera':
            return jsonify({
                'error': 'Retomada só é permitida para chamados em espera',
                'status': status_norm,
            }), 400

        g.workspace_id = ticket_ws
        err = _require_action_in_handler('ticket.status', scope='workspace',
                                         resource_type='ticket', resource_id=ticket_id)
        if err:
            return err

        # Elegibilidade para ATENDER (P3 #371): a retomada torna o ATOR o novo
        # responsável do atendimento, então ele precisa poder atender o chamado
        # (Action `ticket.claim`, migration 038) — cargos de gestão/visualização
        # não viram responsáveis pela fila em espera. Checado ANTES do PATCH
        # atômico para não deixar o chamado parcialmente assumido.
        err = _require_action_in_handler('ticket.claim', scope='workspace',
                                         resource_type='ticket', resource_id=ticket_id)
        if err:
            return err

        # Update ATÔMICO: só alcança linhas que AINDA estão em `em_espera`.
        # 0 linhas ⇒ outro técnico retomou (ou mudou o chamado) entre a leitura
        # e a escrita → 409, sem eventos, auditoria ou notificação.
        now = datetime.now(timezone.utc).isoformat()
        upd_resp = requests.patch(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?id=eq.{quote(ticket_id)}'
            f'&status=eq.em_espera',
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json={
                'status': 'em_atendimento',
                'assignedToUserId': actor_id,
                'assignedTo': actor_name,
                'updatedAt': now,
            },
            timeout=10,
        )
        if not upd_resp.ok:
            return jsonify({'error': 'Erro ao retomar chamado'}), 502
        updated_rows = upd_resp.json() or []
        if len(updated_rows) != 1:
            logger.warning(
                'Resume conflict: ticket %s no longer em_espera (rows=%s)',
                ticket_id,
                len(updated_rows),
            )
            return jsonify({'error': 'Conflito: outro técnico retomou este chamado'}), 409
        updated = updated_rows[0]

        prev_owner = str(ticket.get('assignedToUserId') or '')
        prev_name = str(ticket.get('assignedTo') or '')

        # Histórico: evento de status documentando a retomada e quem retomou.
        _record_ticket_event(
            ticket_id,
            ticket_ws,
            'status',
            content=f'{actor_name} retomou o atendimento',
            author=actor_name,
            new_status='em_atendimento',
        )

        # Auditoria do app (mudou de responsável).
        record_app_audit(
            workspace_id=ticket_ws,
            actor_id=actor_id,
            actor_name=actor_name,
            action='resume',
            entity='ticket',
            entity_id=ticket_id,
            entity_label=f"#{ticket.get('ticketNumber') or ''} · {ticket.get('roomName') or ''}",
            meta={
                'prev_owner': prev_owner,
                'prev_name': prev_name,
                'new_owner': actor_id,
                'new_name': actor_name,
            },
        )

        # Audit trail próprio para a Action `ticket.status` (reuso do claim).
        rbac_record_audit(
            actor_id=actor_id,
            actor_is_super=is_super_admin,
            action='ticket.status',
            workspace_id=ticket_ws,
            scope='workspace',
            effect='allow',
            outcome='success',
            resource_type='ticket',
            resource_id=ticket_id,
            meta={
                'via': 'resume',
                'prev_owner': prev_owner,
                'new_owner': actor_id,
            },
        )

        # Notifica os técnicos do workspace (quem assumiu não é re-notificado).
        _notify_ticket_claimed(updated, actor_name)

        return jsonify({'ticket': _project_internal_ticket(updated)})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/chamados/<ticket_id>/transfer', methods=['POST'])
@require_auth
def chamados_transfer(ticket_id):
    """Transferência atômica de chamado em atendimento ATIVO (P3 #371).

    Somente durante `a_caminho`/`em_atendimento`. Dois atores permitidos:
      - o RESPONSÁVEL ATUAL do chamado (ownership — pode repassar o próprio
        atendimento a outro técnico ativo do mesmo workspace), ou
      - o ASSIGNER do workspace (Action `ticket.assign`, inclui super admin).
    Técnico comum NÃO ganha `ticket.assign`: transferir o chamado de OUTRO
    técnico segue exigindo o assigner. Destinatário precisa ser membro ATIVO do
    workspace DO CHAMADO (nunca o workspace ativo do assigner — hardening P2),
    com PERFIL ATIVO e ELEGÍVEL para atender (Action `ticket.claim`, RBAC 2.0 —
    migration 038). Perfil suspenso, visualizador ou cargo que apenas gerencia
    não pode receber o atendimento.

    Concorrência (condicional): guarda pelo status ANTERIOR E pelo responsável
    ANTERIOR (ID+nome; preserva NULL vs ''). Duas transferências simultâneas:
    uma vence; a outra, 409 SEM eventos/auditoria/notificação.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = set(str(w) for w in (user.get('workspace_ids') or []))
        actor_id = str(user.get('id') or '').strip()
        actor_name = str(user.get('name') or '').strip() or 'Técnico'
        if not actor_id:
            return jsonify({'error': 'Usuário inválido'}), 400

        fetch = requests.get(
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
            '&select=id,workspace_id,status,assignedTo,assignedToUserId,ticketNumber,roomName,problemCategory',
            headers=_supabase_headers(),
            timeout=10,
        )
        if not fetch.ok:
            return jsonify({'error': 'Erro ao buscar chamado'}), 502
        rows = fetch.json() or []
        if not rows:
            return jsonify({'error': 'Chamado não encontrado'}), 404
        ticket = rows[0]
        ticket_ws = ticket.get('workspace_id') or ''
        if not is_super_admin and (not ticket_ws or ticket_ws not in user_ws_ids):
            return jsonify({'error': 'Acesso negado a este chamado'}), 403

        status_norm = str(ticket.get('status') or '')
        if status_norm not in ('a_caminho', 'em_atendimento'):
            return jsonify({
                'error': 'Transferência só é permitida durante o atendimento ativo',
                'status': status_norm,
            }), 400

        g.workspace_id = ticket_ws

        # Ator permitido: responsável ATUAL (ownership) OU assigner (`ticket.assign`).
        prev_owner = str(ticket.get('assignedToUserId') or '')
        is_owner = prev_owner and prev_owner == actor_id
        via_assign = False
        if not is_owner and not is_super_admin:
            err = _require_action_in_handler('ticket.assign', scope='workspace',
                                             resource_type='ticket', resource_id=ticket_id)
            if err:
                return err
            via_assign = True

        data = request.get_json(silent=True) or {}
        target_user_id = str(data.get('assignedToUserId') or '').strip()
        if not target_user_id:
            return jsonify({'error': 'Informe o ID do responsável (assignedToUserId)'}), 400
        if target_user_id == actor_id:
            return jsonify({'error': 'O destino deve ser um técnico diferente do atual'}), 400

        target_name, err_response, err_status = _resolve_assignee_profile(
            target_user_id, ticket_ws
        )
        if err_response is not None:
            return err_response, err_status
        if not target_name:
            return jsonify({'error': 'Não foi possível validar o responsável'}), 400
        err = _validate_field_length('assignedTo', target_name)
        if err:
            return jsonify({'error': err}), 400

        prev_raw_name = ticket.get('assignedTo')
        prev_name = '' if prev_raw_name is None else str(prev_raw_name)
        prev_name_is_null = prev_raw_name is None

        # PATCH ÚNICO E CONDICIONAL: só alcança a linha que AINDA está no
        # status E com o responsável lidos antes. 0 linhas → 409 sem efeitos
        # parciais (nunca uma segunda escrita — sem last-write-wins).
        patch_url = f'{_SUPABASE_URL}/rest/v1/chamados_tickets?id=eq.{quote(ticket_id)}'
        patch_url += f'&status=eq.{quote(status_norm)}'
        if prev_owner:
            patch_url += f'&assignedToUserId=eq.{quote(prev_owner)}'
        else:
            patch_url += '&or=(assignedToUserId.is.null,assignedToUserId.eq.)'
        if prev_name != target_name:
            # Preserva a diferença NULL vs '' do valor ORIGINAL do banco:
            # `is.null` casa NULL; `eq.` casa string vazia.
            if prev_name_is_null:
                patch_url += '&assignedTo=is.null'
            elif prev_name == '':
                patch_url += '&assignedTo=eq.'
            else:
                patch_url += f'&assignedTo=eq.{quote(prev_name)}'

        now = datetime.now(timezone.utc).isoformat()
        upd_resp = requests.patch(
            patch_url,
            headers={**_supabase_headers(), 'Prefer': 'return=representation'},
            json={
                'assignedToUserId': target_user_id,
                'assignedTo': target_name,
                'updatedAt': now,
            },
            timeout=10,
        )
        if not upd_resp.ok:
            return jsonify({'error': 'Erro ao transferir chamado'}), 502
        updated_rows = upd_resp.json() or []
        if len(updated_rows) != 1:
            logger.warning(
                'Transfer conflict: ticket %s changed concurrently (rows=%s)',
                ticket_id,
                len(updated_rows),
            )
            return jsonify({'error': 'Conflito: outro técnico mudou o chamado'}), 409
        updated = updated_rows[0]

        # Histórico: atribuição documenta a transferência (mesmo tipo do PATCH).
        _record_ticket_event(
            ticket_id,
            ticket_ws,
            'atribuicao',
            content=f'{target_name} passou a atender este chamado',
            author=actor_name,
        )

        # Auditoria do app: transferência.
        record_app_audit(
            workspace_id=ticket_ws,
            actor_id=actor_id,
            actor_name=actor_name,
            action='transfer',
            entity='ticket',
            entity_id=ticket_id,
            entity_label=f"#{ticket.get('ticketNumber') or ''} · {ticket.get('roomName') or ''}",
            meta={
                'prev_owner': prev_owner,
                'prev_name': prev_name,
                'new_owner': target_user_id,
                'new_name': target_name,
                'transferor_id': actor_id,
                'transferor_name': actor_name,
            },
        )

        # Audit trail do `ticket.assign` quando a transferência foi mediada pela
        # Action (o caminho de ownership dispensa checagem RBAC — quem assumiu
        # já foi auditado em `_require_action_in_handler`, quando houve).
        if via_assign:
            rbac_record_audit(
                actor_id=actor_id,
                actor_is_super=is_super_admin,
                action='ticket.assign',
                workspace_id=ticket_ws,
                scope='workspace',
                effect='allow',
                outcome='success',
                resource_type='ticket',
                resource_id=ticket_id,
                meta={
                    'via': 'transfer',
                    'prev_owner': prev_owner,
                    'new_owner': target_user_id,
                },
            )

        # Notifica o novo responsável e os demais técnicos do workspace.
        _notify_ticket_assigned(updated)

        return jsonify({'ticket': _project_internal_ticket(updated)})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


def _send_email_via_resend(to, subject, html):
    """Envia email via Resend (API REST). Retorna (ok, erro)."""
    api_key = os.environ.get('RESEND_API_KEY', '').strip()
    from_addr = os.environ.get('EMAIL_FROM', '').strip() or 'LabHub <labhub@resend.dev>'
    if not api_key:
        return False, 'RESEND_API_KEY não configurado no servidor'
    if not to:
        return False, 'Informe o destinatário do email'
    try:
        resp = requests.post(
            'https://api.resend.com/emails',
            headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json'},
            json={'from': from_addr, 'to': [to], 'subject': subject, 'html': html},
            timeout=15,
        )
        if not resp.ok:
            return False, f'Resend retornou {resp.status_code}: {resp.text[:200]}'
        return True, ''
    except Exception as e:
        logger.error('Erro ao enviar email via Resend: %s', e)
        return False, 'Falha de rede ao enviar o email'


def _build_weekly_report_html(report, workspace_name):
    """Monta o HTML do resumo semanal de chamados (usado no email)."""
    total = report.get('total', 0)
    by_status = report.get('byStatus', {})
    by_room = report.get('byRoom', []) or []
    by_tech = report.get('byTechnician', []) or []
    feedback = report.get('feedback', {})

    status_rows = ''.join(
        f'<tr><td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{label}</td>'
        f'<td style="padding:6px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right;font-weight:600">{by_status.get(status, 0)}</td></tr>'
        for status, label in [
            ('aberto', 'Abertos'),
            ('a_caminho', 'Técnico a caminho'),
            ('em_atendimento', 'Em atendimento'),
            ('resolvido', 'Resolvidos'),
            ('fechado', 'Fechados'),
        ]
    )

    room_rows = ''.join(
        f'<tr><td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{room}</td>'
        f'<td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right;font-weight:600">{count}</td></tr>'
        for room, count in by_room[:8]
    ) or '<tr><td style="padding:6px 12px;color:#6b7280">Sem chamados no período</td></tr>'

    tech_rows = ''.join(
        f'<tr><td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#374151">{t["name"]}</td>'
        f'<td style="padding:5px 12px;border-bottom:1px solid #e5e7eb;color:#111827;text-align:right">{t["resolved"]} resolvido(s)</td></tr>'
        for t in by_tech[:6]
    ) or '<tr><td style="padding:6px 12px;color:#6b7280">Nenhum técnico com chamados no período</td></tr>'

    avg = report.get('avgResolutionHours')
    avg_txt = f'{avg}h' if avg is not None else '—'
    fb_count = feedback.get('count', 0)
    fb_avg = feedback.get('average')
    fb_txt = f'{fb_avg:.1f} / 5 ({fb_count} avaliações)' if fb_avg is not None else f'{fb_count} avaliações' if fb_count else 'Sem avaliações'

    ws_name = workspace_name or 'todas as unidades'

    return f"""\
<!DOCTYPE html>
<html lang="pt-BR">
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:12px;overflow:hidden">
    <div style="background:linear-gradient(135deg,#f59e0b,#ea580c);padding:24px 28px">
      <h1 style="margin:0;color:#ffffff;font-size:20px">LabHub · Resumo Semanal</h1>
      <p style="margin:6px 0 0;color:#fef3c7;font-size:13px">{ws_name}</p>
    </div>
    <div style="padding:24px 28px">
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">
        <tr>
          <td style="text-align:center;background:#fef3c7;border-radius:8px;padding:14px">
            <p style="margin:0;font-size:28px;font-weight:700;color:#111827">{total}</p>
            <p style="margin:2px 0 0;font-size:12px;color:#6b7280">chamados na semana</p>
          </td>
          <td style="width:12px"></td>
          <td style="text-align:center;background:#ecfdf5;border-radius:8px;padding:14px">
            <p style="margin:0;font-size:28px;font-weight:700;color:#111827">{avg_txt}</p>
            <p style="margin:2px 0 0;font-size:12px;color:#6b7280">tempo médio de resolução</p>
          </td>
        </tr>
      </table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Por status</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{status_rows}</table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Top salas</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{room_rows}</table>

      <h2 style="margin:0 0 8px;font-size:15px;color:#111827">Técnicos</h2>
      <table style="width:100%;border-collapse:collapse;margin-bottom:24px">{tech_rows}</table>

      <p style="margin:0;font-size:13px;color:#374151">
        Satisfação dos professores: <strong>{fb_txt}</strong>
      </p>
    </div>
    <div style="padding:14px 28px;background:#f9fafb;border-top:1px solid #e5e7eb">
      <p style="margin:0;font-size:11px;color:#9ca3af">Gerado automaticamente pelo LabHub · {datetime.now(timezone.utc).strftime('%d/%m/%Y %H:%M UTC')}</p>
    </div>
  </div>
</body>
</html>
"""


@_route_once('/api/chamados/reports/weekly-email', methods=['POST'])
@require_auth
@require_admin
@require_action_rbac('ticket.weeklyEmail', scope='global')
def chamados_reports_weekly_email():
    """Envia por email o resumo semanal de chamados (últimos 7 dias)."""
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        now = datetime.now(timezone.utc)
        from_iso = (now - timedelta(days=7)).isoformat()
        to_iso = now.isoformat()

        body = request.get_json() or {}
        workspace_id = str(body.get('workspace_id') or '').strip()
        workspace_name = ''

        # SEC-01: Validate workspace access
        user = g.user
        is_super_admin = bool(user.get('is_super_admin'))
        user_ws_ids = [str(w) for w in (user.get('workspace_ids') or [])]
        if workspace_id and not is_super_admin and workspace_id not in user_ws_ids:
            return jsonify({'error': 'Acesso negado a este workspace'}), 403

        if workspace_id:
            ws_resp = requests.get(
                f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=name',
                headers=_supabase_headers(),
                timeout=10,
            )
            if ws_resp.ok and ws_resp.json():
                workspace_name = (ws_resp.json()[0].get('name') or '').strip()

        url = (
            f'{_SUPABASE_URL}/rest/v1/chamados_tickets'
            f'?select=status,priority,problemCategory,problemArea,roomName,assignedTo,createdAt,resolvedAt,feedbackRating'
            f'&createdAt=gte.{quote(from_iso)}&createdAt=lte.{quote(to_iso)}'
        )
        if workspace_id:
            url += f'&workspace_id=eq.{quote(workspace_id)}'
        resp = requests.get(url, headers=_supabase_headers(), timeout=15)
        if not resp.ok:
            return jsonify({'error': 'Erro ao gerar o resumo'}), 502

        report = _aggregate_ticket_reports(resp.json() or [])
        html = _build_weekly_report_html(report, workspace_name)

        to = str(body.get('to') or '').strip() or os.environ.get('REPORT_EMAIL_TO', '').strip()
        ok, err = _send_email_via_resend(to, f'LabHub · Resumo semanal de chamados ({report["total"]})', html)
        if not ok:
            return jsonify({'error': err}), 400 if 'não configurado' in err or 'destinatário' in err else 502

        return jsonify({'ok': True, 'total': report['total'], 'sent_to': to})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


def _photo_purge_eligible(ticket, cutoff):
    """Indeferido has no closedAt; updatedAt is a conservative retention bound."""
    status = ticket.get('status')
    stamp = ticket.get('closedAt') if status == 'fechado' else ticket.get('updatedAt') if status == 'indeferido' else None
    try:
        dt = datetime.fromisoformat(str(stamp).replace('Z', '+00:00'))
        return dt.tzinfo is not None and dt < cutoff
    except (TypeError, ValueError):
        return False


def _photo_purge_read(table, params):
    # No destructive work starts until a complete bounded reference snapshot exists.
    rows = []
    for offset in range(0, 10000, 500):
        response = requests.get(
            f'{_SUPABASE_URL}/rest/v1/{table}',
            params={**params, 'order': 'id.asc', 'limit': 500, 'offset': offset},
            headers=_supabase_headers(), timeout=15,
        )
        if not response.ok:
            raise RuntimeError('photo reference read failed')
        page = response.json()
        if not isinstance(page, list):
            raise RuntimeError('invalid photo reference response')
        rows.extend(page)
        if len(page) < 500:
            return rows
    raise RuntimeError('photo reference scan limit exceeded')


@_route_once('/api/chamados/photos/purge', methods=['POST'])
@require_cron
def chamados_photos_purge():
    """Daily retention: only scoped terminal ticket assets, no orphan deletion."""
    if os.environ.get('VERCEL_ENV') == 'preview':
        return jsonify({'error': 'Photo purge is production-only'}), 403
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return jsonify({'error': 'Invalid body'}), 400
    return _run_photo_purge(dry_run=body.get('dry_run') is True)


@_route_once(_QSTASH_PHOTO_PURGE_PATH, methods=['POST'])
def chamados_photos_qstash_purge():
    if not _qstash_photo_purge_destination():
        return jsonify({'error': 'Não encontrado'}), 404
    if request.content_length is not None and request.content_length > 256:
        return jsonify({'error': 'Assinatura inválida'}), 401
    raw = request.get_data(cache=False)
    try:
        verified = _verify_qstash_photo_purge(raw, request.headers.get('Upstash-Signature', ''))
    except (RuntimeError, ImportError):
        return jsonify({'error': 'Agendador indisponível'}), 503
    if not verified:
        return jsonify({'error': 'Assinatura inválida'}), 401
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    # Until explicit activation, signed scheduled messages are audit-only.
    dry_run = raw != _QSTASH_PHOTO_PURGE_BODY or os.environ.get('LABHUB_QSTASH_PHOTO_PURGE_ENABLED') != '1'
    return _run_photo_purge(dry_run=dry_run)


def _run_photo_purge(*, dry_run):
    # Both the signed scheduler and manual recovery share a lease when active.
    # Dry runs never mutate; the legacy job remains unchanged until cutover.
    if dry_run or os.environ.get('LABHUB_QSTASH_PHOTO_PURGE_ENABLED') != '1':
        return _photo_purge_impl(dry_run=dry_run)
    if redis is None:
        return jsonify({'error': 'Photo purge lease unavailable'}), 503
    key = 'labhub:chamados:photo-purge:lease:v1'
    owner = uuid.uuid4().hex
    try:
        if redis.set(key, owner, ex=900, nx=True) != 'OK':
            return jsonify({'error': 'Photo purge busy; retry'}), 503
    except Exception:
        return jsonify({'error': 'Photo purge lease unavailable'}), 503
    try:
        return _photo_purge_impl(dry_run=False)
    finally:
        try:
            redis.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then "
                       "return redis.call('DEL', KEYS[1]) end return 0", [key], [owner])
        except Exception:
            logger.warning('[photo-purge] lease release failed; TTL will expire')


def _photo_purge_impl(*, dry_run):
    cutoff = datetime.now(timezone.utc) - timedelta(days=2)
    try:
        # Fetch only photo-bearing records, regardless of status.
        # An active ticket may share an asset with a closed one.
        ticket_fields = 'id,workspace_id,status,closedAt,updatedAt,photos'
        tickets = _photo_purge_read('chamados_tickets', {
            'select': ticket_fields, 'photos': 'neq.',
        })
        events = _photo_purge_read('ticket_events', {
            'select': 'id,ticket_id,workspace_id,photo_urls,'
                      'parent:chamados_tickets!ticket_events_ticket_id_fkey(' + ticket_fields + ')',
            'photo_urls': 'not.in.("","[]")',
        })
        by_id = {t['id']: t for t in tickets}
        for event in events:
            # LEFT embedding preserves missing parents for fail-closed validation.
            # Event-only attachments are included even without ticket photos.
            parent = event.get('parent')
            parent_id = event.get('ticket_id')
            if not isinstance(parent, dict) or not parent_id or parent.get('id') != parent_id:
                raise RuntimeError('photo event parent unavailable')
            if parent_id in by_id and by_id[parent_id] != parent:
                raise RuntimeError('photo reference changed during scan')
            by_id[parent_id] = parent
        eligible = {t['id'] for t in by_id.values() if _photo_purge_eligible(t, cutoff)}
        references = {}
        failures = 0
        def add(url, parent, table, row, original):
            if not isinstance(url, str) or not url.startswith('https://res.cloudinary.com/'):
                return
            public_id = _cloudinary_public_id(url)
            if not public_id or not re.fullmatch(r'chamados/[A-Za-z0-9_-]+', public_id):
                return  # Never purge avatars, stock, other clouds or ambiguous URLs.
            references.setdefault(public_id, []).append((url, parent, table, row, original))
        for t in by_id.values():
            add(t.get('photos'), t['id'], 'chamados_tickets', t, t.get('photos'))
        for e in events:
            raw = e.get('photo_urls')
            try:
                urls = json.loads(raw or '[]')
            except (TypeError, ValueError):
                urls = None
            # Legacy single data URLs are local-only and cannot refer to a
            # remote asset. All other malformed records block deletion rather
            # than guessing whether a substring represents a Cloudinary URL.
            if isinstance(urls, str) and urls.startswith('data:image/'):
                continue
            if not isinstance(urls, list) or any(not isinstance(u, str) for u in urls):
                raise RuntimeError('ambiguous photo reference')
            for url in urls:
                add(url, e.get('ticket_id'), 'ticket_events', e, raw)
        candidates = {pid: refs for pid, refs in references.items()
                      if all(parent in eligible and row.get('workspace_id') == by_id[parent].get('workspace_id')
                             and row.get('workspace_id') for _, parent, _, row, _ in refs)}
        result = {'tickets_scanned': len(eligible), 'tickets_cleared': 0, 'events_cleared': 0,
                  'photos_deleted': 0, 'eligible_assets': len(candidates), 'failures': 0,
                  'dry_run': dry_run}
        if dry_run:
            return jsonify(result)
        removed = set()
        # Bound destructive work; the daily run retries remaining references.
        for pid, refs in list(candidates.items())[:20]:
            # Re-read the current parent status and retention before deleting.
            parents = sorted({parent for _, parent, _, _, _ in refs})
            current = _photo_purge_read('chamados_tickets', {
                'id': 'in.(' + ','.join(parents) + ')',
                'select': 'id,workspace_id,status,closedAt,updatedAt,photos',
            })
            current_by_id = {t['id']: t for t in current}
            if any(not _photo_purge_eligible(current_by_id.get(parent, {}), cutoff)
                   or current_by_id[parent] != by_id[parent] for parent in parents):
                failures += 1
                continue
            if _cloudinary_destroy(refs[0][0]):
                removed.add(pid)
            else:
                failures += 1
        updates = {}
        for pid in removed:
            for url, parent, table, row, original in candidates[pid]:
                entry = updates.setdefault((table, row['id']), (parent, row, original, set()))
                entry[3].add(url)
        for (table, row_id), (parent, row, original, urls_removed) in updates.items():
            field = 'photos' if table == 'chamados_tickets' else 'photo_urls'
            params = {'id': 'eq.' + row_id, 'workspace_id': 'eq.' + row['workspace_id'],
                      field: 'eq.' + original}
            if table == 'chamados_tickets':
                params['status'] = 'eq.' + row['status']
                stamp = 'closedAt' if row['status'] == 'fechado' else 'updatedAt'
                params[stamp] = 'eq.' + row[stamp]
                value = ''
            else:
                params['ticket_id'] = 'eq.' + parent
                value = json.dumps([u for u in json.loads(original) if u not in urls_removed], ensure_ascii=False)
            response = requests.patch(
                f'{_SUPABASE_URL}/rest/v1/{table}', params=params,
                headers={**_supabase_headers(), 'Prefer': 'return=representation'},
                json={field: value}, timeout=10,
            )
            if not response.ok or not response.json():
                failures += 1
                continue
            result['tickets_cleared' if table == 'chamados_tickets' else 'events_cleared'] += 1
        result['photos_deleted'] = len(removed)
        result['failures'] = failures
        result['remaining_candidates'] = len(candidates) - len(removed)
        # Fail visibly so scheduled runs cannot report false success.
        return jsonify(result), (503 if failures else 200)
    except Exception as exc:
        logger.warning('[photo-purge] failed: %s', type(exc).__name__)
        return jsonify({'error': 'Photo cleanup incomplete'}), 503


# ──────────────────────────────────────────────────────────────────────────────
# Workspace Backups & Audit Logs — backend-only (super_admin)
# ──────────────────────────────────────────────────────────────────────────────

_BACKUP_TTL_DAYS = 2
_UUID_RE = re.compile(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
)


def _require_super_admin():
    """Return None if the current user is super_admin, otherwise a 403 response."""
    user = getattr(g, 'user', None) or {}
    if not user.get('is_super_admin'):
        return _forbidden('Super admin access required')
    return None


@_route_once('/api/admin/backups', methods=['GET'])
@require_auth
def admin_backups_list():
    """List non-expired workspace backups. Super_admin only."""
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups'
            f'?expires_at=gt.{datetime.now(timezone.utc).isoformat()}'
            f'&select=*&order=created_at.desc',
            headers=_supabase_headers(),
            timeout=15,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao buscar backups'}), 502
        return jsonify({'backups': resp.json() or []})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/backups/prune', methods=['POST'])
@require_auth
@require_action_rbac('admin.backup.delete', scope='global')
def admin_backups_prune():
    """Delete expired backups. Super_admin only."""
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        resp = requests.delete(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups'
            f'?expires_at=lt.{datetime.now(timezone.utc).isoformat()}',
            headers=_supabase_headers(),
            timeout=15,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao limpar backups'}), 502
        return jsonify({'ok': True})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/backups/<backup_id>/restore', methods=['POST'])
@require_auth
@require_action_rbac('admin.backup.restore', scope='global')
def admin_backups_restore(backup_id):
    """Restore a workspace from backup. Super_admin only.

    Flow: validate → read backup → check TTL → upsert workspace →
          audit log → delete consumed backup → return success.
    """
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not backup_id or not _UUID_RE.match(backup_id):
        return jsonify({'error': 'ID de backup inválido'}), 400
    try:
        # 1. Read backup
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups'
            f'?id=eq.{quote(backup_id)}&select=*',
            headers=_supabase_headers(),
            timeout=15,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao buscar backup'}), 502
        rows = resp.json() or []
        if not rows:
            return jsonify({'error': 'Backup não encontrado'}), 404

        backup = rows[0]
        expires_at = backup.get('expires_at', '')
        if expires_at and datetime.fromisoformat(expires_at.replace('Z', '+00:00')) < datetime.now(timezone.utc):
            return jsonify({'error': 'Backup expirado'}), 410

        workspace_data = backup.get('workspace_data')
        if not workspace_data or not isinstance(workspace_data, dict):
            return jsonify({'error': 'Dados do backup inválidos'}), 422

        # 2. Restore workspace via upsert
        upsert_resp = requests.post(
            f'{_SUPABASE_URL}/rest/v1/workspaces',
            headers={**_supabase_headers(), 'Prefer': 'resolution=merge-duplicates,return=minimal'},
            json=workspace_data,
            timeout=15,
        )
        if not upsert_resp.ok:
            return jsonify({'error': 'Falha ao restaurar workspace'}), 502

        # 3. Audit log
        user = g.user or {}
        actor_name = user.get('name') or user.get('id') or 'desconhecido'
        requests.post(
            f'{_SUPABASE_URL}/rest/v1/workspace_audit_logs',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json={
                'action': 'restore',
                'workspace_id': workspace_data.get('id'),
                'workspace_name': workspace_data.get('name'),
                'actor_id': g.user_id,
                'actor_name': actor_name,
            },
            timeout=15,
        )

        # 4. Delete consumed backup
        requests.delete(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups?id=eq.{quote(backup_id)}',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            timeout=15,
        )

        return jsonify({'ok': True, 'workspace_id': workspace_data.get('id')})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/backups/<backup_id>', methods=['DELETE'])
@require_auth
@require_action_rbac('admin.backup.delete', scope='global')
def admin_backups_delete(backup_id):
    """Delete a specific backup. Super_admin only."""
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not backup_id or not _UUID_RE.match(backup_id):
        return jsonify({'error': 'ID de backup inválido'}), 400
    try:
        resp = requests.delete(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups?id=eq.{quote(backup_id)}',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            timeout=15,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao excluir backup'}), 502
        return jsonify({'ok': True})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/audit-logs', methods=['GET'])
@require_auth
@require_action_rbac('admin.audit.view', scope='global')
def admin_audit_logs_list():
    """List workspace audit logs (last 100). Super_admin only."""
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    try:
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspace_audit_logs'
            f'?select=*&order=created_at.desc&limit=100',
            headers=_supabase_headers(),
            timeout=15,
        )
        if not resp.ok:
            return jsonify({'error': 'Erro ao buscar logs'}), 502
        return jsonify({'logs': resp.json() or []})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/workspaces/<workspace_id>/delete', methods=['POST'])
@require_auth
@require_action_rbac('admin.workspace.delete', scope='global')
def admin_workspace_delete_with_backup(workspace_id):
    """Delete a workspace with backup + audit. Super_admin only.

    Atomic flow: validate → backup → delete workspace → audit → prune.
    """
    admin_err = _require_super_admin()
    if admin_err:
        return admin_err
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not workspace_id or not _UUID_RE.match(workspace_id):
        return jsonify({'error': 'ID de workspace inválido'}), 400

    try:
        # 1. Fetch workspace data for backup
        ws_resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}&select=*',
            headers=_supabase_headers(),
            timeout=15,
        )
        if not ws_resp.ok:
            return jsonify({'error': 'Erro ao buscar workspace'}), 502
        ws_rows = ws_resp.json() or []
        if not ws_rows:
            return jsonify({'error': 'Workspace não encontrado'}), 404

        ws_data = ws_rows[0]
        ws_name = ws_data.get('name', '')

        # 2. Create backup
        expires_at = (datetime.now(timezone.utc) + timedelta(days=_BACKUP_TTL_DAYS)).isoformat()
        user = g.user or {}
        actor_name = user.get('name') or user.get('id') or 'desconhecido'
        backup_resp = requests.post(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json={
                'workspace_id': workspace_id,
                'workspace_name': ws_name,
                'workspace_data': ws_data,
                'deleted_by': g.user_id,
                'deleted_by_name': actor_name,
                'expires_at': expires_at,
            },
            timeout=15,
        )
        if not backup_resp.ok:
            return jsonify({'error': 'Falha ao criar backup'}), 502

        # 3. Delete workspace
        del_resp = requests.delete(
            f'{_SUPABASE_URL}/rest/v1/workspaces?id=eq.{quote(workspace_id)}',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            timeout=15,
        )
        if not del_resp.ok:
            return jsonify({'error': 'Falha ao excluir workspace'}), 502

        # 4. Audit log
        requests.post(
            f'{_SUPABASE_URL}/rest/v1/workspace_audit_logs',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            json={
                'action': 'delete',
                'workspace_id': workspace_id,
                'workspace_name': ws_name,
                'actor_id': g.user_id,
                'actor_name': actor_name,
            },
            timeout=15,
        )

        # 5. Prune expired (best-effort)
        requests.delete(
            f'{_SUPABASE_URL}/rest/v1/workspace_backups'
            f'?expires_at=lt.{datetime.now(timezone.utc).isoformat()}',
            headers={**_supabase_headers(), 'Prefer': 'return=minimal'},
            timeout=15,
        )

        return jsonify({'ok': True, 'backup_name': ws_name})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ── Admin: memberships do usuário (RBAC 2.0) ──
# PR-3 (#296): o endpoint legado `POST /api/admin/users/:id/memberships`
# (RPC 052 `admin_set_user_memberships` — conjunto de workspaces + cargo
# único, espelhado em profiles.workspace_ids) foi REMOVIDO, junto com a
# função no banco (migration 075). A configuração de acesso é feita
# exclusivamente pelas rotas por unidade da migration 072 (abaixo), que
# expressam cargo DIFERENTE por unidade. A aprovação global continua
# separada (profiles.status) e não cria memberships.

# Cargo do frontend (roleId) → slug estável de public.roles. Cargos
# personalizados não têm representação no servidor (o trigger 041 também os
# ignora) — nesses casos o endpoint responde 400 em vez de atribuir errado.
_ROLE_ID_TO_SLUG = {
    'role-technician': 'tec',
    'role-viewer': 'vis',
    'role-admin': 'adm',
    'role-coordinator': 'coordinator',
    'role-lider': 'lider',
}


# ── Admin: membership por unidade (RBAC 2.0, PR #284) ──
# Configuração de acesso pós-aprovação: cargo DIFERENTE por unidade
# (Unidade A → Técnico, Unidade B → Líder). A RPC 052 (conjunto + cargo
# único) não expressa isso — estas rotas usam as RPCs singulares da
# migration 072 (upsert/remove/manager), mesmos padrões: service_role,
# atômico, managed_by preservado no upsert, conta active exigida para
# conceder acesso. Super-admin-only (plataforma).


def _admin_membership_rpc_error(resp, log_tag):
    """Extrai a mensagem de erro da RPC (sem vazar SQL) para mapeamento."""
    try:
        msg = (resp.json() or {}).get('message') or ''
    except Exception:
        msg = ''
    logger.error("[admin] %s rpc %s: %s", log_tag, resp.status_code, (resp.text or '')[:300])
    return msg


@_route_once('/api/admin/users/<user_id>/membership', methods=['POST'])
@require_auth
@require_admin
def admin_upsert_membership(user_id):
    """Cria ou atualiza a membership de UMA unidade (migration 072).

    Body: {"workspace_id": uuid, "role": "role-technician"}.
    Sempre ativa (reativa suspensas/removidas); managed_by preservado.
    Exige conta active — pending não recebe acesso (403).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not user_id or not _UUID_RE.match(user_id):
        return jsonify({'error': 'ID de usuário inválido'}), 400
    try:
        body = request.get_json(silent=True) or {}
        workspace_id = body.get('workspace_id')
        if not isinstance(workspace_id, str) or not _UUID_RE.match(workspace_id):
            return jsonify({'error': 'workspace_id inválido'}), 400
        slug = _ROLE_ID_TO_SLUG.get(str(body.get('role') or ''))
        if not slug:
            return jsonify({'error': 'Cargo desconhecido ou sem representação no servidor'}), 400

        resp = _rpc('admin_upsert_membership', {
            'p_user_id': user_id,
            'p_workspace_id': str(workspace_id),
            'p_role_slug': slug,
        })
        if resp.status_code != 200:
            msg = _admin_membership_rpc_error(resp, 'upsert_membership')
            if 'profile not found' in msg:
                return jsonify({'error': 'Usuário não encontrado'}), 404
            if 'workspace not found' in msg:
                return jsonify({'error': 'Unidade não encontrada'}), 404
            if 'not active' in msg:
                return jsonify({'error': 'A conta precisa estar ativa para receber acesso'}), 403
            return jsonify({'error': 'Não foi possível gravar a membership'}), 502
        return jsonify({'ok': True, 'membership': resp.json() or {}})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/users/<user_id>/membership', methods=['DELETE'])
@require_auth
@require_admin
def admin_remove_membership(user_id):
    """Remove a membership de UMA unidade (migration 072).

    Body: {"workspace_id": uuid}. Idempotente (inexistente → removed=false).
    Dependentes de managed_by caem para NULL (FK 045). Não exige conta
    active (limpeza só reduz acesso).
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not user_id or not _UUID_RE.match(user_id):
        return jsonify({'error': 'ID de usuário inválido'}), 400
    try:
        body = request.get_json(silent=True) or {}
        workspace_id = body.get('workspace_id')
        if not isinstance(workspace_id, str) or not _UUID_RE.match(workspace_id):
            return jsonify({'error': 'workspace_id inválido'}), 400

        resp = _rpc('admin_remove_membership', {
            'p_user_id': user_id,
            'p_workspace_id': str(workspace_id),
        })
        if resp.status_code != 200:
            msg = _admin_membership_rpc_error(resp, 'remove_membership')
            if 'profile not found' in msg:
                return jsonify({'error': 'Usuário não encontrado'}), 404
            return jsonify({'error': 'Não foi possível remover a membership'}), 502
        return jsonify({'ok': True, 'removed': bool(resp.json())})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


@_route_once('/api/admin/users/<user_id>/manager', methods=['POST'])
@require_auth
@require_admin
def admin_set_manager(user_id):
    """Define/limpa o responsável (managed_by) da membership da unidade (072).

    Body: {"workspace_id": uuid, "manager_membership_id": uuid|null}.
    Guarda estrutural no trigger 045 (mesma unidade, gestor ativo, sem
    ciclo) — violações viram 400. Exige conta active.
    """
    if not _require_supabase():
        return jsonify({'error': 'Supabase não configurado'}), 503
    if not user_id or not _UUID_RE.match(user_id):
        return jsonify({'error': 'ID de usuário inválido'}), 400
    try:
        body = request.get_json(silent=True) or {}
        workspace_id = body.get('workspace_id')
        if not isinstance(workspace_id, str) or not _UUID_RE.match(workspace_id):
            return jsonify({'error': 'workspace_id inválido'}), 400
        manager_id = body.get('manager_membership_id')
        if manager_id is not None and (not isinstance(manager_id, str) or not _UUID_RE.match(manager_id)):
            return jsonify({'error': 'manager_membership_id inválido'}), 400

        resp = _rpc('admin_set_manager', {
            'p_user_id': user_id,
            'p_workspace_id': str(workspace_id),
            'p_manager_membership_id': str(manager_id) if manager_id else None,
        })
        if resp.status_code != 200:
            msg = _admin_membership_rpc_error(resp, 'set_manager')
            if 'profile not found' in msg or 'membership not found' in msg:
                return jsonify({'error': 'Membership não encontrada'}), 404
            if 'not active' in msg:
                return jsonify({'error': 'A conta precisa estar ativa para configurar responsável'}), 403
            if ('same workspace' in msg or 'must be active' in msg
                    or 'cycle' in msg or 'itself' in msg):
                return jsonify({'error': 'Responsável inválido para esta unidade'}), 400
            return jsonify({'error': 'Não foi possível definir o responsável'}), 502
        return jsonify({'ok': True, 'membership': resp.json() or {}})
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


# ──────────────────────────────────────────────────────────────────────────────
# Rejeição global de conta (#286 PR-1, migration 074)
# ──────────────────────────────────────────────────────────────────────────────
# Substitui o `DELETE` em `public.profiles` por um fluxo explícito e auditável:
#   pending -> rejected  +  identidade Auth DESATIVADA (nunca apagada).
#
# Por que não basta o status: o micro-audit no DEV comprovou que o Supabase Auth
# segue emitindo sessão para uma identidade sem profile. Por que não deletamos o
# profile: o `DELETE` não revoga a identidade e torna a conta inalcançável pela
# fila (que lê `profiles`). Por que não apagamos `auth.users`: perderíamos o
# histórico e o mesmo e-mail poderia se cadastrar de novo como `pending`.
#
# FALHA PARCIAL (Postgres + Auth são dois sistemas, sem transação conjunta):
#   A) profile=rejected + Auth desativado ....... OK
#   B) falha ao desativar o Auth ................ COMPENSA: volta o status para
#      o valor anterior e devolve 502 com o erro do Auth (nada fica rejeitado
#      "por Half"); a conta segue pendente e visível na fila.
#   C) a compensação também falha ............... 502 fail-closed: o profile
#      PERMANECE `rejected` e o `require_auth` continua negando `rejected`, ou
#      seja, a conta rejeitada NÃO fica operacional mesmo sem o ban. O erro do
#      Auth é registrado e devolvido (nunca engolido).
#   A ordem (profile -> Auth) é deliberada: `require_auth` é o portão do LabHub
#   e já nega `rejected`, então o invariante "rejeitada => não opera no LabHub"
#   vale nos três desfechos.
#
# As helpers abaixo (constantes, `_auth_admin_ban`, `_profiles_patch` e
# `_log_rejection_audit`) moram no módulo legado `src/apps/reservalab/api/app.py`
# e são importadas no topo deste arquivo (PR-4D-A): o legado é importado por
# este módulo e o contrário criaria import circular. A semântica é idêntica.


@_route_once('/api/admin/users/<user_id>/reject', methods=['POST'])
@require_auth
@require_admin
def admin_reject_user(user_id):
    """Rejeita uma conta pendente: status terminal + identidade Auth desativada.

    Super-admin-only (require_admin). Só transiciona `pending` -> `rejected`.
    `rejected` -> `rejected` é idempotente (200, sem nova escrita); qualquer
    outro estado (`active`, `blocked`) é 409 — não há transição silenciosa.
    O profile NUNCA é apagado e `auth.users` NUNCA é apagado.
    """
    if not _require_supabase():
        return _supabase_unavailable()
    if not user_id or not _UUID_RE.match(user_id):
        return jsonify({'error': 'ID de usuário inválido'}), 400

    actor = g.user or {}

    try:
        # 1. Carrega o alvo (service_role, ignora RLS).
        resp = requests.get(
            f'{_SUPABASE_URL}/rest/v1/profiles',
            params={'id': f'eq.{user_id}', 'select': 'id,email,name,status'},
            headers=_supabase_headers(),
            timeout=30,
        )
        if not resp.ok:
            logger.error("[reject] leitura do profile falhou: %s %s",
                         resp.status_code, resp.text[:300])
            return jsonify({'error': 'Não foi possível ler a conta'}), 502
        rows = resp.json() or []
        if not rows:
            return jsonify({'error': 'Conta não encontrada'}), 404

        target = rows[0]
        current = target.get('status')

        # 2. Valida a transição.
        if current == _REJECTED_STATUS:
            return jsonify({
                'ok': True,
                'status': _REJECTED_STATUS,
                'idempotent': True,
            })
        if current != _REJECTABLE_STATUS:
            return jsonify({
                'error': ('Conta não está pendente; rejeição só se aplica a '
                          'contas aguardando decisão'),
                'status': current,
            }), 409

        # 3. pending -> rejected. A escrita é CONDICIONAL: a condição
        #    `status = 'pending'` mora no próprio UPDATE (PostgREST), então o
        #    banco decide atomicamente. A leitura acima serve apenas para
        #    classificar o caso (404 / idempotente / 409) e para a auditoria —
        #    NÃO é a garantia da transição (isso seria TOCTOU).
        upd = _profiles_patch(user_id, {
            'status': _REJECTED_STATUS,
            'updated_at': datetime.now(timezone.utc).isoformat(),
        }, expected_status=_REJECTABLE_STATUS)
        if not upd.ok:
            logger.error("[reject] update do profile falhou: %s %s",
                         upd.status_code, upd.text[:300])
            return jsonify({'error': 'Não foi possível rejeitar a conta'}), 502

        # 3b. HTTP 200 NAO significa transição: a condição pode não ter casado
        #     porque outro fluxo (ex.: aprovação) mudou o registro. Nesse caso
        #     NÃO bane — banir aqui poderia banir uma conta já aprovada.
        try:
            updated_rows = upd.json() or []
        except Exception:  # noqa: BLE001 - resposta inesperada do PostgREST
            updated_rows = []
        if not updated_rows:
            logger.warning(
                "[reject] transicao condicional nao casou (id=%s, status lido=%s); "
                "conflito concorrente, sem ban", user_id, current)
            fresh = requests.get(
                f'{_SUPABASE_URL}/rest/v1/profiles',
                params={'id': f'eq.{user_id}', 'select': 'id,status'},
                headers=_supabase_headers(),
                timeout=30,
            )
            fresh_rows = (fresh.json() if fresh.ok else []) or []
            if not fresh_rows:
                return jsonify({'error': 'Conta não encontrada'}), 404
            now = fresh_rows[0].get('status')
            if now == _REJECTED_STATUS:
                return jsonify({
                    'ok': True,
                    'status': _REJECTED_STATUS,
                    'idempotent': True,
                })
            return jsonify({
                'error': ('Conta não está pendente; rejeição só se aplica a '
                          'contas aguardando decisão'),
                'status': now,
            }), 409

        # 4. Desativa a identidade Auth (nunca apaga).
        ban = _auth_admin_ban(user_id, _REJECT_BAN_DURATION)
        if not ban.ok:
            auth_err = (ban.text or '')[:300]
            logger.error("[reject] desativacao do Auth falhou: %s %s",
                         ban.status_code, auth_err)
            # 4b. COMPENSAÇÃO: volta o status anterior para não deixar a conta
            #     rejeitada pela metade (e ainda visível/recuperável na fila).
            #     Também condicional: só reverte se a linha ainda estiver no
            #     estado que NÓS gravamos.
            back = _profiles_patch(user_id, {
                'status': current,
                'updated_at': datetime.now(timezone.utc).isoformat(),
            }, expected_status=_REJECTED_STATUS)
            try:
                back_rows = (back.json() if back.ok else []) or []
            except Exception:  # noqa: BLE001
                back_rows = []
            if back.ok and back_rows:
                return jsonify({
                    'error': 'Não foi possível desativar a identidade da conta',
                    'auth_disabled': False,
                    'rolled_back': True,
                }), 502
            # Compensação falhou: fail-closed. O profile segue `rejected` e o
            # require_auth já o nega — a conta NÃO fica operacional no LabHub.
            return jsonify({
                'error': 'Rejeição aplicada, mas a identidade não pôde ser '
                         'desativada nem revertida; conta não tem acesso ao LabHub',
                'auth_disabled': False,
                'rolled_back': False,
            }), 502

        # 5. Auditoria (não derruba a operação; o estado já está correto).
        audited = _log_rejection_audit(actor, target, current)

        return jsonify({
            'ok': True,
            'status': _REJECTED_STATUS,
            'auth_disabled': True,
            'audited': audited,
        })
    except Exception as e:
        logger.error("Erro interno na API: %s", e)
        return jsonify({'error': 'Erro interno'}), 500


if __name__ == '__main__':
    app.run(debug=False, host='0.0.0.0', port=5000, use_reloader=False)

