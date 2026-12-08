"""Leitura paginada e limitada de referências de fotos de Chamados."""


def read_photo_references(table, params, *, base_url, headers, get):
    """Lê um snapshot completo e limitado antes de qualquer operação destrutiva."""
    rows = []
    for offset in range(0, 10000, 500):
        response = get(
            f'{base_url}/rest/v1/{table}',
            params={**params, 'order': 'id.asc', 'limit': 500, 'offset': offset},
            headers=headers, timeout=15,
        )
        if not response.ok:
            raise RuntimeError('photo reference read failed')
        page = response.json()
        if not isinstance(page, list):
            raise RuntimeError('invalid photo reference response')
        rows.extend(page)
        if len(page) < 500:
            return rows
    raise RuntimeError('photo reference scan limit exceeded')
