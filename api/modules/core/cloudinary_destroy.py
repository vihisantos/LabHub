"""Deterministic signing helper for Cloudinary image destroy requests."""

import hashlib


def build_cloudinary_destroy_signature(public_id, api_secret, timestamp):
    """Build the exact signed fields used by the Cloudinary Upload API destroy call."""
    fields = {'public_id': public_id, 'invalidate': 'true', 'timestamp': str(timestamp)}
    signed = '&'.join(f'{key}={fields[key]}' for key in sorted(fields))
    signature = hashlib.sha256((signed + api_secret).encode()).hexdigest()
    return fields, signature
