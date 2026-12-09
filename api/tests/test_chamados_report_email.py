from datetime import datetime, timezone

from modules.chamados.report_email import build_weekly_report_html


def test_weekly_report_html_renders_summary_and_injected_timestamp():
    report = {
        "total": 12,
        "byStatus": {"aberto": 3, "resolvido": 9},
        "byRoom": [("Lab 01", 4)],
        "byTechnician": [{"name": "Ana", "resolved": 7}],
        "avgResolutionHours": 2.5,
        "feedback": {"count": 4, "average": 4.75},
    }
    generated_at = datetime(2026, 12, 9, 18, 30, tzinfo=timezone.utc)

    html = build_weekly_report_html(report, "Piracicaba", generated_at)

    assert "<html lang=\"pt-BR\">" in html
    assert "Piracicaba" in html
    assert "12" in html
    assert "Abertos" in html
    assert "3" in html
    assert "Lab 01" in html
    assert "Ana" in html
    assert "2.5h" in html
    assert "4.8 / 5 (4 avaliações)" in html
    assert "09/12/2026 18:30 UTC" in html


def test_weekly_report_html_uses_empty_state_fallbacks():
    html = build_weekly_report_html(
        {"total": 0, "byStatus": {}, "byRoom": [], "byTechnician": [], "feedback": {}},
        "",
        datetime(2026, 1, 2, tzinfo=timezone.utc),
    )

    assert "todas as unidades" in html
    assert "Sem chamados no período" in html
    assert "Nenhum técnico com chamados no período" in html
    assert "Sem avaliações" in html


def test_weekly_report_html_keeps_existing_top_limits():
    report = {
        "byRoom": [(f"Sala {i}", i) for i in range(10)],
        "byTechnician": [{"name": f"Técnico {i}", "resolved": i} for i in range(8)],
    }

    html = build_weekly_report_html(report, None, datetime(2026, 1, 2, tzinfo=timezone.utc))

    assert "Sala 7" in html
    assert "Sala 8" not in html
    assert "Técnico 5" in html
    assert "Técnico 6" not in html
