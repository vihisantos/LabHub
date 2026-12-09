"""Pure candidate selection for the Chamados photo-retention job."""


def eligible_photo_purge_candidates(references, eligible_ticket_ids, tickets_by_id):
    """Keep an asset only when every reference belongs to an eligible ticket
    and the reference row and ticket snapshot agree on a non-empty workspace.
    """
    return {
        public_id: refs
        for public_id, refs in references.items()
        if all(
            parent_id in eligible_ticket_ids
            and row.get("workspace_id") == tickets_by_id[parent_id].get("workspace_id")
            and row.get("workspace_id")
            for _, parent_id, _, row, _ in refs
        )
    }
