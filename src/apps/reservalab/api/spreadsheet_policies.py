"""Pure URL and diagnostic policies for ReservaLab spreadsheet sources."""

import hashlib
import re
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


def is_spreadsheet_link_access_error(error):
    """Only HTTP 401/403/404 is sufficient evidence of an access problem."""
    return bool(re.search(r'HTTP (401|403|404)\\b', str(error or '')))


def is_spreadsheet_login_response(content):
    """Recognize HTML login responses; arbitrary invalid bytes are not proof of expiry."""
    if not isinstance(content, (bytes, bytearray)):
        return False
    sample = bytes(content[:4096]).lstrip().lower()
    return (
        sample.startswith(b'<!doctype html')
        or sample.startswith(b'<html')
        or b'<html' in sample[:512]
    )


def spreadsheet_status_key(spreadsheet_url):
    """Hash the possibly signed spreadsheet URL before using it as an in-memory key."""
    digest = hashlib.sha256(str(spreadsheet_url or '').encode('utf-8')).hexdigest()[:24]
    return f'reservalab:spreadsheet-status:{digest}'


def spreadsheet_alert_key(workspace_slug):
    """Build a stable alert key from a normalized workspace slug."""
    safe_slug = str(workspace_slug or 'default').strip().lower()
    digest = hashlib.sha256(safe_slug.encode('utf-8')).hexdigest()[:24]
    return f'reservalab:spreadsheet-link-alert:{digest}'
