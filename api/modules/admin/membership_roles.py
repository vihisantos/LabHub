"""Role identifier mapping for Admin workspace memberships."""

ROLE_ID_TO_SLUG = {
    'role-technician': 'tec',
    'role-viewer': 'vis',
    'role-admin': 'adm',
    'role-coordinator': 'coordinator',
    'role-lider': 'lider',
}


def membership_role_slug(role_id):
    """Resolve a frontend role identifier to its stable database slug."""
    return ROLE_ID_TO_SLUG.get(str(role_id or ''))
