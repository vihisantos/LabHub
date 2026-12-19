"""Pure access policies for the Admin module."""


def is_super_admin(user):
    """Return whether a profile has the platform-level super-admin flag."""
    return bool((user or {}).get('is_super_admin'))
