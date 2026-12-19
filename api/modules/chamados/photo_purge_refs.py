"""Política de inclusão de referências remotas no expurgo de fotos."""

import re


def add_photo_purge_reference(references, url, parent, table, row, original, public_id_from_url):
    """Inclui apenas assets Cloudinary inequívocos da pasta de Chamados."""
    if not isinstance(url, str) or not url.startswith('https://res.cloudinary.com/'):
        return
    public_id = public_id_from_url(url)
    if not public_id or not re.fullmatch(r'chamados/[A-Za-z0-9_-]+', public_id):
        return  # Never purge avatars, stock, other clouds or ambiguous URLs.
    references.setdefault(public_id, []).append((url, parent, table, row, original))
