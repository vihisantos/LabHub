"""Testes unitários dos helpers puros de projeção pública de Chamados."""

import math

import pytest

from modules.chamados.public_projection import (
    parse_feedback_rating,
    project_public_ticket,
)


def test_public_projection_has_exact_allowlist_and_hides_internal_fields():
    source = {
        "id": "ticket-1",
        "ticketNumber": 42,
        "status": "resolvido",
        "roomName": "Lab 01",
        "problemCategory": "Computador",
        "problemArea": "academica",
        "problemDescription": "Não liga",
        "reportedBy": "Professora",
        "photos": [],
        "feedbackRating": 5,
        "feedbackComment": "Atendimento ótimo",
        "feedbackAt": "2026-12-01T10:00:00Z",
        "createdAt": "2026-12-01T09:00:00Z",
        "updatedAt": "2026-12-01T10:00:00Z",
        "closedAt": "2026-12-01T10:00:00Z",
        "reasonCode": "aguardando_peca",
        "reasonLabel": "Aguardando peça",
        "reasonNote": "Prazo informado",
        "assignedTo": "  Técnico  ",
        "assignedToUserId": "internal-user-id",
        "reportedByUserId": "requester-id",
        "reportedByEmail": "private@example.test",
        "tracking_token_hash": "secret-hash",
        "workspace_id": "internal-workspace",
    }

    result = project_public_ticket(source)

    assert set(result) == {
        "technicianName", "id", "ticketNumber", "status", "roomName",
        "problemCategory", "problemArea", "problemDescription", "reportedBy",
        "photos", "feedbackRating", "feedbackComment", "feedbackAt",
        "createdAt", "updatedAt", "closedAt", "reasonCode", "reasonLabel",
        "reasonNote",
    }
    assert result["technicianName"] == "Técnico"
    assert result["feedbackComment"] == "Atendimento ótimo"
    assert result["reasonNote"] == "Prazo informado"
    assert "tracking_token_hash" not in result
    assert "assignedToUserId" not in result
    assert "reportedByUserId" not in result


def test_public_projection_does_not_expose_unvalidated_technician_name():
    assert project_public_ticket({"assignedTo": "Técnico"})["technicianName"] is None
    assert project_public_ticket({
        "assignedTo": "  Técnico  ",
        "assignedToUserId": "validated-user",
    })["technicianName"] == "Técnico"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (1, 1), (5, 5), ("1", 1), ("5", 5), (5.0, 5), ("03", 3),
        (0, 0), (6, 0), (-1, 0), (True, 0), (False, 0),
        (4.5, 0), (5.0001, 0), (float("nan"), 0),
        (float("inf"), 0), (float("-inf"), 0), (None, 0),
        ([], 0), ({}, 0), ("invalid", 0),
    ],
)
def test_feedback_rating_is_normalized_without_raising(raw, expected):
    assert parse_feedback_rating(raw) == expected


def test_feedback_rating_accepts_only_values_in_range():
    assert [parse_feedback_rating(value) for value in range(1, 6)] == [1, 2, 3, 4, 5]
