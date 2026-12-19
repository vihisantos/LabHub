"""Pure helpers for Admin audit identity."""


def actor_display_name(user):
    """Resolve the legacy display name used in admin audit and backup records."""
    user = user or {}
    return user.get('name') or user.get('id') or 'desconhecido'
