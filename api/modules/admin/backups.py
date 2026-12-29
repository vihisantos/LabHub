"""Pure policies for workspace backup retention."""

from datetime import datetime


def is_backup_expired(expires_at, now):
    """Return whether a backup expiry timestamp is earlier than now.

    Empty timestamps retain the legacy behavior and are treated as not expired.
    Invalid timestamps intentionally propagate parsing errors to the caller.
    """
    return bool(
        expires_at
        and datetime.fromisoformat(expires_at.replace("Z", "+00:00")) < now
    )
