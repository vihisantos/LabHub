"""Pure status classification for global account rejection."""


def classify_rejection_status(status, rejected_status, rejectable_status):
    """Classify a profile status without performing any state transition."""
    if status == rejected_status:
        return 'idempotent'
    if status == rejectable_status:
        return 'reject'
    return 'conflict'
