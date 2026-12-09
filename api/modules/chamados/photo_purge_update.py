"""Build conditional Supabase updates for photo-retention cleanup."""

from modules.chamados.photo_purge_event_payload import remaining_event_photo_urls


def build_photo_purge_update(table, row_id, parent, row, original, urls_removed):
    """Return the legacy field, optimistic-concurrency filters, and replacement value."""
    field = 'photos' if table == 'chamados_tickets' else 'photo_urls'
    params = {
        'id': 'eq.' + row_id,
        'workspace_id': 'eq.' + row['workspace_id'],
        field: 'eq.' + original,
    }
    if table == 'chamados_tickets':
        params['status'] = 'eq.' + row['status']
        stamp = 'closedAt' if row['status'] == 'fechado' else 'updatedAt'
        params[stamp] = 'eq.' + row[stamp]
        value = ''
    else:
        params['ticket_id'] = 'eq.' + parent
        value = remaining_event_photo_urls(original, urls_removed)
    return field, params, value
