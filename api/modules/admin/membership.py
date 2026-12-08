"""Pure parsing helpers for Admin membership RPC responses."""


def membership_rpc_error_message(response):
    """Return the RPC message, or an empty string for malformed responses."""
    try:
        return (response.json() or {}).get('message') or ''
    except Exception:
        return ''
