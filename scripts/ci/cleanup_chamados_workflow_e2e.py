"""Limpeza controlada dos dados sintéticos deixados por E2Es preservados.

Uso: E2E_CLEANUP_IDS="workspace:ticket:job[,workspace:ticket:job...]"
     QSTASH_TERMINAL_CONFIRMATION="ALL_QSTASH_RUNS_TERMINAL"

A confirmação do QStash é uma atestação operacional manual, não uma consulta
à API. Todos os IDs e vínculos são validados antes da conexão com Staging.
A validação e as exclusões rodam em um único bloco PostgreSQL: qualquer erro
aborta o bloco inteiro, sem limpeza parcial.
"""

from __future__ import annotations

import os
import uuid

from chamados_workflow_e2e_staging import _staging_api

_CONFIRMATION = "ALL_QSTASH_RUNS_TERMINAL"


def _canonical_uuid(value: str, label: str) -> str:
    value = value.strip()
    try:
        parsed = uuid.UUID(value)
    except (ValueError, AttributeError, TypeError) as exc:
        raise SystemExit(f"{label} inválido: {value!r}") from exc
    if str(parsed) != value.lower():
        raise SystemExit(f"{label} não canônico: {value!r}")
    return str(parsed)


def _parse_cleanup_ids(raw: str) -> list[tuple[str, str, str]]:
    if not raw.strip():
        raise SystemExit("E2E_CLEANUP_IDS vazio; nada foi removido.")
    parsed: list[tuple[str, str, str]] = []
    seen: set[str] = set()
    for item in raw.split(","):
        parts = item.strip().split(":")
        if len(parts) != 3:
            raise SystemExit("item de limpeza deve ser workspace:ticket:job")
        workspace_id = _canonical_uuid(parts[0], "workspace")
        ticket_id = _canonical_uuid(parts[1], "ticket")
        job_id = _canonical_uuid(parts[2], "job")
        if len({workspace_id, ticket_id, job_id}) != 3:
            raise SystemExit("IDs workspace, ticket e job devem ser distintos.")
        for value in (workspace_id, ticket_id, job_id):
            if value in seen:
                raise SystemExit(f"ID repetido na lista de limpeza: {value}")
            seen.add(value)
        parsed.append((workspace_id, ticket_id, job_id))
    return parsed


def _cleanup_sql(items: list[tuple[str, str, str]]) -> str:
    values = ",\n        ".join(
        f"('{workspace_id}'::uuid, '{ticket_id}'::uuid, '{job_id}'::uuid)"
        for workspace_id, ticket_id, job_id in items
    )
    return f"""
DO $cleanup$
DECLARE
    item RECORD;
    workspace_slug TEXT;
    affected INTEGER;
BEGIN
    -- Pré-valida TODOS os conjuntos antes de iniciar qualquer exclusão.
    FOR item IN
        SELECT * FROM (VALUES
        {values}
        ) AS requested(workspace_id, ticket_id, job_id)
    LOOP
        SELECT slug INTO workspace_slug
          FROM public.workspaces
         WHERE id = item.workspace_id
         FOR UPDATE;
        IF NOT FOUND OR COALESCE(workspace_slug, '') NOT LIKE 'wf-e2e-%' THEN
            RAISE EXCEPTION 'workspace % ausente ou não sintético', item.workspace_id;
        END IF;

        PERFORM 1
          FROM public.chamados_tickets
         WHERE id = item.ticket_id
           AND "workspace_id" = item.workspace_id
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'ticket % não pertence ao workspace %',
                item.ticket_id, item.workspace_id;
        END IF;

        PERFORM 1
          FROM public.chamados_workflow_outbox
         WHERE job_id = item.job_id
           AND ticket_id = item.ticket_id
           AND workspace_id = item.workspace_id
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'job % não pertence ao ticket %',
                item.job_id, item.ticket_id;
        END IF;
    END LOOP;

    -- A mesma instrução é transacional: qualquer divergência causa rollback.
    FOR item IN
        SELECT * FROM (VALUES
        {values}
        ) AS requested(workspace_id, ticket_id, job_id)
    LOOP
        DELETE FROM public.chamados_workflow_outbox
         WHERE job_id = item.job_id
           AND ticket_id = item.ticket_id;
        GET DIAGNOSTICS affected = ROW_COUNT;
        IF affected <> 1 THEN
            RAISE EXCEPTION 'quantidade inesperada de outbox removida para job %: %',
                item.job_id, affected;
        END IF;

        DELETE FROM public.chamados_tickets
         WHERE id = item.ticket_id
           AND "workspace_id" = item.workspace_id;
        GET DIAGNOSTICS affected = ROW_COUNT;
        IF affected <> 1 THEN
            RAISE EXCEPTION 'quantidade inesperada de tickets removida para %: %',
                item.ticket_id, affected;
        END IF;

        DELETE FROM public.workspaces
         WHERE id = item.workspace_id
           AND slug LIKE 'wf-e2e-%';
        GET DIAGNOSTICS affected = ROW_COUNT;
        IF affected <> 1 THEN
            RAISE EXCEPTION 'quantidade inesperada de workspaces removida para %: %',
                item.workspace_id, affected;
        END IF;
    END LOOP;
END
$cleanup$;
"""


def main() -> int:
    confirmation = os.environ.get("QSTASH_TERMINAL_CONFIRMATION", "").strip()
    if confirmation != _CONFIRMATION:
        raise SystemExit(
            "Confirmação ausente: inspecione cada Workflow no QStash e informe "
            f"QSTASH_TERMINAL_CONFIRMATION={_CONFIRMATION} somente quando todos estiverem em estado terminal."
        )

    # Parse e validação local acontecem antes de qualquer conexão com Staging.
    items = _parse_cleanup_ids(os.environ.get("E2E_CLEANUP_IDS", ""))
    api = _staging_api()
    api.query(_cleanup_sql(items))
    print(f"[cleanup] {len(items)} conjunto(s) sintético(s) removido(s) atomicamente.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
