"""Testes unitários das projeções puras de Chamados exibidas na TV."""

from modules.tv.chamados_projection import project_tv_ticket, summarize_tv_chamados


def test_project_tv_ticket_exposes_only_explicit_safe_fields():
    row = {
        "ticketNumber": 123,
        "roomName": "Lab 204",
        "problemArea": "Computador",
        "problemCategory": "Hardware",
        "priority": "alta",
        "status": "aberto",
        "createdAt": "2026-08-20T08:00:00+00:00",
        "resolvedAt": None,
        "reportedBy": "PRIVATE-name",
        "reportedByEmail": "PRIVATE-email",
        "problemDescription": "PRIVATE-description",
        "photos": ["PRIVATE-photo"],
        "workspace_id": "PRIVATE-workspace",
        "tracking_token_hash": "PRIVATE-secret",
    }

    result = project_tv_ticket(row)

    assert result == {
        "ticketNumber": 123,
        "roomName": "Lab 204",
        "problemArea": "Computador",
        "problemCategory": "Hardware",
        "priority": "alta",
        "status": "aberto",
        "createdAt": "2026-08-20T08:00:00+00:00",
        "resolvedAt": None,
    }
    assert not any("PRIVATE" in str(value) for value in result.values())


def test_project_tv_ticket_preserves_existing_defaults():
    assert project_tv_ticket({}) == {
        "ticketNumber": None,
        "roomName": "",
        "problemArea": "",
        "problemCategory": "",
        "priority": "normal",
        "status": "aberto",
        "createdAt": None,
        "resolvedAt": None,
    }


def test_summarize_tv_chamados_preserves_counts_and_metrics():
    active = [
        {"status": "aberto", "priority": "urgente"},
        {"status": "em_atendimento", "priority": "alta"},
        {"status": "a_caminho", "priority": "normal"},
        {"status": "em_espera", "priority": "alta"},
    ]
    window = [
        {
            "createdAt": "2026-08-01T09:00:00+00:00",
            "resolvedAt": "2026-08-01T11:00:00+00:00",
            "feedbackRating": 4,
        },
        {
            "createdAt": "2026-08-02T09:00:00+00:00",
            "resolvedAt": "2026-08-02T10:00:00+00:00",
            "feedbackRating": "5",
        },
    ]

    assert summarize_tv_chamados(active, window) == {
        "total": 4,
        "open": 1,
        "inProgress": 2,
        "highPriority": 2,
        "avgResolutionHours": 1.5,
        "satisfaction": 4.5,
    }


def test_summarize_tv_chamados_empty_and_invalid_feedback():
    assert summarize_tv_chamados([], [{"feedbackRating": "invalid"}]) == {
        "total": 0,
        "open": 0,
        "inProgress": 0,
        "highPriority": 0,
        "avgResolutionHours": None,
        "satisfaction": None,
    }


def test_summarize_tv_chamados_does_not_count_negative_resolution_time():
    window = [{
        "createdAt": "2026-08-01T11:00:00+00:00",
        "resolvedAt": "2026-08-01T09:00:00+00:00",
    }]

    assert summarize_tv_chamados([], window)["avgResolutionHours"] == 0.0
