"""Parsing and fail-closed validation of legacy Chamados photo references."""

import json


def parse_photo_event_urls(raw):
    """Return parsed URLs, None for local data URLs, or fail closed."""
    try:
        urls = json.loads(raw or '[]')
    except (TypeError, ValueError):
        urls = None

    # Legacy single data URLs are local-only and cannot refer to a remote asset.
    if isinstance(urls, str) and urls.startswith('data:image/'):
        return None
    if not isinstance(urls, list) or any(not isinstance(url, str) for url in urls):
        raise RuntimeError('ambiguous photo reference')
    return urls
