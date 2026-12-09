"""Pure helpers for rebuilding event photo URL payloads during retention cleanup."""

import json


def remaining_event_photo_urls(original, urls_removed):
    """Serialize the original event URLs after removing the successfully purged URLs."""
    return json.dumps(
        [url for url in json.loads(original) if url not in urls_removed],
        ensure_ascii=False,
    )
