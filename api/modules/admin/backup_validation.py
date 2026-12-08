"""Validation helpers for workspace backup restoration."""


def is_valid_workspace_backup_data(value):
    """Match the legacy restore guard for a non-empty workspace dictionary."""
    return bool(value and isinstance(value, dict))
