"""Projeções públicas e normalização de dados de Chamados.

Funções puras: sem Flask, rede, banco, cache ou estado global. A camada HTTP
mantém a autorização e decide quando cada projeção pode ser usada.
"""

import math


def project_public_ticket(t: dict) -> dict:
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


def parse_feedback_rating(raw):
    """Normaliza a nota recebida para 1..5; qualquer outra coisa devolve 0.

    Aceita SOMENTE um inteiro de 1 a 5 — inclusive quando chega como string
    numérica ("5"), comportamento que o fluxo público já tinha. Rejeita:
      · booleanos: True/False são subtipo de int em Python e, sem a guarda
        explícita, True viraria silenciosamente a nota 1;
      · frações (4.5, 5.0001); floats inteiros (5.0) continuam aceitos;
      · NaN/Infinity/-Infinity e tipos incompatíveis.

    Nunca lança: 0 é sempre transformado em HTTP 400 pelo chamador.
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
