"""Agregação e métricas de relatórios do módulo Chamados."""
from datetime import datetime, timezone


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
