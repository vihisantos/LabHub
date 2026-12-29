def merge_photo_event_parent_snapshot(by_id, event):
    """Merge an embedded ticket parent, failing closed on missing or conflicting data."""
    parent = event.get('parent')
    parent_id = event.get('ticket_id')
    if not isinstance(parent, dict) or not parent_id or parent.get('id') != parent_id:
        raise RuntimeError('photo event parent unavailable')
    if parent_id in by_id and by_id[parent_id] != parent:
        raise RuntimeError('photo reference changed during scan')
    by_id[parent_id] = parent
