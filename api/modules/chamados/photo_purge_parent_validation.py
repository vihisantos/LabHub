"""Fail-closed validation of parent ticket snapshots before photo deletion."""


def photo_purge_parents_unchanged(current_by_id, parents, scanned_by_id, cutoff, is_eligible):
    """Ensure every referenced parent is still eligible and unchanged since scanning."""
    return all(
        is_eligible(current_by_id.get(parent, {}), cutoff)
        and current_by_id[parent] == scanned_by_id[parent]
        for parent in parents
    )
