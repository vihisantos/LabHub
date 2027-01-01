"""Contrato estático do E2E das três ondas em Staging."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "ci" / "chamados_workflow_waves_e2e_staging.py"
WORKFLOW = ROOT / ".github" / "workflows" / "staging-reminders-integration.yml"
DOCS = ROOT / "docs" / "operations" / "chamados-qstash-workflow-staging.md"
CLEANUP = ROOT / "scripts" / "ci" / "cleanup_chamados_workflow_e2e.py"

CODE = SCRIPT.read_text(encoding="utf-8")
YAML = WORKFLOW.read_text(encoding="utf-8")
DOC = DOCS.read_text(encoding="utf-8")
CLEANUP_CODE = CLEANUP.read_text(encoding="utf-8")


def test_script_existe_e_e_opt_in() -> None:
    assert SCRIPT.is_file()
    assert "SCENARIOS = (\"both\", \"unassigned\", \"assigned\")" in CODE
    assert "_staging_api()" in CODE
    assert "_dispatch_url()" in CODE
    assert "VERCEL_AUTOMATION_BYPASS_SECRET" in CODE
    assert "WAVE_INTERVAL_SECONDS = 120" in CODE
    assert "wf-e2e-" in CODE
    assert "KEEP_E2E_DATA" in CODE
    # Nenhuma credencial pode ser impressa; só IDs sintéticos e janelas ISO.
    assert "print(" in CODE
    assert "QSTASH_TOKEN" not in CODE
    assert "SUPABASE_SERVICE_KEY" not in CODE


def test_script_cobre_as_tres_ondas_e_a_atribuicao() -> None:
    assert "for wave in (1, 2, 3):" in CODE
    assert "atribuição persistida e confirmada por SELECT" in CODE
    assert "baseline_after_assignment" in CODE
    assert "current_job" in CODE
    assert "chamado_reminder_sent_marks" in CODE
    assert "janela de correlação" in CODE
    assert "publicação REAL confirmada" in CODE
    assert 'onda de parada após atribuição' in CODE
    assert 'parada-apos-onda-3' in CODE
    assert 'stop_baseline = snapshots[2]' in CODE
    assert 'stop_invariants = (' in CODE
    assert '"sent_marks", "mark_waves"' in CODE
    assert 'onda 4 produziu efeito após atribuição' in CODE
    assert 'if scenario == "unassigned":' in CODE


def test_workflow_expoe_os_dois_cenarios_sem_tocar_no_cron() -> None:
    assert "run_workflow_waves_e2e:" in YAML
    assert "wave_scenario:" in YAML
    assert "chamados_workflow_waves_e2e_staging.py" in YAML
    assert "timeout-minutes: 25" in YAML
    assert "push-cron.yml" not in YAML


def test_documentacao_registra_limite_e_risco_do_runner() -> None:
    assert "20 candidatos por tick" in DOC
    assert "24 h" in DOC
    assert "Antes do merge na `main`" in DOC
    assert "115–120" in DOC
    assert "backup/restore" in DOC
    assert "Revisão estática já feita" in DOC


def test_documentacao_registra_as_medicoes_das_tres_ondas() -> None:
    assert "## Validação funcional das três ondas" in DOC
    assert "44918925820" in DOC
    assert "44920500824" in DOC
    assert "14 POSTs" in DOC
    assert "HTTP 200" in DOC
    assert "2/2" in DOC


def test_cleanup_so_acontece_depois_da_condicao_de_parada() -> None:
    stop = CODE.index('onda de parada após atribuição')
    cleanup = CODE.index('CLEANUP_IDS=')
    assert stop < cleanup
    assert 'KEEP_E2E_DATA' in CODE


def test_e2e_real_aguarda_duas_retomas_antes_de_limpar() -> None:
    simple = ROOT / "scripts" / "ci" / "chamados_workflow_e2e_staging.py"
    code = simple.read_text(encoding="utf-8")
    published = code.index('publicação REAL confirmada')
    update = code.index('UPDATE public.chamados_tickets')
    verify = code.index('SELECT "assignedToUserId", "updatedAt"')
    wait = code.index('aguardando primeira retomada e encerramento')
    cleanup_ids = code.index('CLEANUP_IDS=')
    assert published < update < verify < wait < cleanup_ids
    assert '130 <= wait <= 240' in code
    assert 'DELETE FROM public.chamados_workflow_outbox' not in code



def test_atribuicao_sintetica_e_confirmada_antes_da_espera() -> None:
    simple = ROOT / "scripts" / "ci" / "chamados_workflow_e2e_staging.py"
    code = simple.read_text(encoding="utf-8")
    update = code.index('UPDATE public.chamados_tickets')
    verify = code.index('SELECT "assignedToUserId", "updatedAt"')
    wait = code.index('aguardando primeira retomada e encerramento')
    assert update < verify < wait
    assert "condição de parada não foi persistida" in code


def test_scripts_preservam_dados_ate_confirmacao_terminal_externa() -> None:
    simple = (ROOT / "scripts" / "ci" / "chamados_workflow_e2e_staging.py").read_text(encoding="utf-8")
    assert "estado terminal do Workflow não for" in simple
    assert "cleanup_e2e_ids" in simple
    assert "após a verificação externa" in simple
    assert "DELETE FROM public.chamados_workflow_outbox" not in simple
    assert "RUN_SUCCESS" in CODE
    assert "inspeção independente no QStash" in CODE
    assert "cleanup_e2e_ids somente após confirmação" in CODE
    assert "DELETE FROM public.chamados_workflow_outbox" not in CODE


def test_atribuicao_das_ondas_e_confirmada_no_banco() -> None:
    assign = CODE.index('def _assign')
    verify = CODE.index('SELECT "assignedToUserId", "updatedAt"', assign)
    return_id = CODE.index('return technician_id', verify)
    assert assign < verify < return_id
    assert "atribuição sintética não foi persistida" in CODE


def test_cleanup_exige_confirmacao_terminal_do_qstash_antes_de_conectar() -> None:
    main = CLEANUP_CODE.index('def main()')
    confirmation = CLEANUP_CODE.index('QSTASH_TERMINAL_CONFIRMATION', main)
    staging_api = CLEANUP_CODE.index('api = _staging_api()', main)
    assert confirmation < staging_api
    assert 'ALL_QSTASH_RUNS_TERMINAL' in CLEANUP_CODE
    assert 'Confirmação ausente' in CLEANUP_CODE


def test_workflow_expoe_confirmacao_obrigatoria_para_limpeza() -> None:
    assert 'confirm_qstash_terminal:' in YAML
    assert 'QSTASH_TERMINAL_CONFIRMATION: ${{ inputs.confirm_qstash_terminal }}' in YAML
    assert 'ALL_QSTASH_RUNS_TERMINAL' in YAML


def test_cleanup_valida_todos_os_ids_antes_de_conectar() -> None:
    parse = CLEANUP_CODE.index("items = _parse_cleanup_ids(")
    staging_api = CLEANUP_CODE.index("api = _staging_api()")
    assert parse < staging_api
    assert "ID repetido na lista de limpeza" in CLEANUP_CODE
    assert "IDs workspace, ticket e job devem ser distintos" in CLEANUP_CODE


def test_cleanup_confere_vinculos_e_workspace_sintetico() -> None:
    assert "COALESCE(workspace_slug, '') NOT LIKE 'wf-e2e-%'" in CLEANUP_CODE
    assert '"workspace_id" = item.workspace_id' in CLEANUP_CODE
    assert "job_id = item.job_id" in CLEANUP_CODE
    assert "ticket_id = item.ticket_id" in CLEANUP_CODE
    assert "workspace_id = item.workspace_id" in CLEANUP_CODE
    assert "FOR UPDATE" in CLEANUP_CODE


def test_cleanup_e_atomico_e_falha_com_contagem_inesperada() -> None:
    assert 'api.query(_cleanup_sql(items))' in CLEANUP_CODE
    assert 'DO $cleanup$' in CLEANUP_CODE
    assert 'GET DIAGNOSTICS affected = ROW_COUNT' in CLEANUP_CODE
    assert 'IF affected <> 1 THEN' in CLEANUP_CODE
    assert 'RAISE EXCEPTION' in CLEANUP_CODE
    assert 'removido(s) atomicamente' in CLEANUP_CODE
