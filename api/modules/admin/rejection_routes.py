"""Global account rejection endpoint registration for the Admin API."""


def register_admin_rejection_routes(
    *,
    _route_once,
    require_auth,
    require_admin,
    jsonify,
    logger,
    _require_supabase,
    _supabase_unavailable,
    _is_valid_admin_uuid,
    g,
    requests,
    _SUPABASE_URL,
    _supabase_headers,
    datetime,
    timezone,
    _classify_rejection_status,
    _REJECTED_STATUS,
    _REJECTABLE_STATUS,
    _profiles_patch,
    _auth_admin_ban,
    _REJECT_BAN_DURATION,
    _log_rejection_audit,
):
    """Register the legacy-compatible global account rejection route."""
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
        if not _is_valid_admin_uuid(user_id):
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
            rejection_status = _classify_rejection_status(
                current, _REJECTED_STATUS, _REJECTABLE_STATUS
            )
            if rejection_status == 'idempotent':
                return jsonify({
                    'ok': True,
                    'status': _REJECTED_STATUS,
                    'idempotent': True,
                })
            if rejection_status == 'conflict':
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
                if _classify_rejection_status(
                        now, _REJECTED_STATUS, _REJECTABLE_STATUS
                ) == 'idempotent':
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
    

    return {"admin_reject_user": admin_reject_user}
