"""Safe diagnostics for external source URLs shared by backend modules."""

from urllib.parse import urlparse

_LOG_HOST_MAX = 120


def safe_url_for_log(url):
    """Return scheme://host[:port], never exposing credentials, path, query or fragment."""
    if not isinstance(url, str) or not url:
        return '<sem url>'
    try:
        parsed = urlparse(url)
    except Exception:
        return '<url invalida>'
    scheme = (parsed.scheme or '').lower()
    try:
        host = parsed.hostname or ''
        port = parsed.port
    except ValueError:
        return '<url invalida>'
    if not host:
        return '<sem host>'
    if len(host) > _LOG_HOST_MAX:
        host = host[:_LOG_HOST_MAX] + '…'
    if not scheme:
        return host
    return f'{scheme}://{host}' if not port else f'{scheme}://{host}:{port}'
