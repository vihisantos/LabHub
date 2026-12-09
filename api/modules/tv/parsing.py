"""Pure parsers for LabHub TV external content inputs.

No Flask, network, database, cache, or filesystem side effects.
"""
import hashlib
import re
from datetime import date, datetime
from io import BytesIO
from urllib.parse import parse_qs, urlparse

from openpyxl import load_workbook

TV_SOURCE_PARSE_ROW_CAP = 5000

def iso_duration_to_seconds(duration: str) -> int:
    if not duration or not isinstance(duration, str) or len(duration) > 20:
        return 0
    duration = duration.upper()
    if not duration.startswith('PT'):
        return 0
    total = 0
    remaining = duration[2:]
    for suffix, multiplier in (('H', 3600), ('M', 60), ('S', 1)):
        if suffix in remaining:
            idx = remaining.index(suffix)
            num = remaining[:idx]
            if num.isdigit() and num:
                total += int(num) * multiplier
            remaining = remaining[idx + 1:]
    return total


def parse_youtube_url(url: str) -> dict | None:
    try:
        u = urlparse(url)
        host = u.hostname.replace('www.', '') if u.hostname else ''
        qs = parse_qs(u.query)

        if host in ('youtube.com', 'm.youtube.com'):
            playlist_id = qs.get('list', [None])[0]
            video_id = qs.get('v', [None])[0]
            if playlist_id and video_id:
                return {'type': 'playlist', 'videoId': video_id, 'playlistId': playlist_id}
            elif playlist_id:
                return {'type': 'playlist', 'playlistId': playlist_id}
            elif video_id:
                return {'type': 'video', 'videoId': video_id}
        elif host == 'youtu.be':
            video_id = u.path.lstrip('/').split('/')[0]
            if video_id:
                return {'type': 'video', 'videoId': video_id}
    except Exception:
        pass
    return None

_TV_FIELD_ALIASES = {
    'title': ('title', 'título', 'titulo', 'evento', 'nome'),
    'date': ('date', 'data', 'início', 'inicio'),
    'endDate': ('enddate', 'end date', 'data final', 'fim'),
    'description': ('description', 'descrição', 'descricao', 'obs', 'observação'),
    'location': ('location', 'local', 'sala'),
    'category': ('category', 'categoria', 'tipo'),
}


def _tv_normalize_header(value):
    return re.sub(r'\s+', ' ', str(value)).strip().lower()


def _tv_parse_date(value):
    """Converte célula de data em ISO yyyy-mm-dd; None quando inválida."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%d-%m-%Y'):
            try:
                return datetime.strptime(s[:10], fmt).date().isoformat()
            except ValueError:
                continue
    return None


def _tv_parse_events_xlsx(content, sheet_name=None, field_map=None):
    """Normaliza XLSX em eventos genéricos (sem persistir nada).

    Sobrevive a: aba inexistente/vazia, colunas ausentes, datas inválidas,
    linhas vazias/duplicadas, workbook malformado — linhas ruins viram
    ignoredCount sem derrubar a importação. Duplicatas dentro do arquivo são
    contabilizadas como ignoradas (primeira ocorrência vence).
    """
    result = {'events': [], 'validCount': 0, 'ignoredCount': 0}
    fm = {}
    if isinstance(field_map, dict):
        for key, val in field_map.items():
            if key in _TV_FIELD_ALIASES and isinstance(val, str) and val.strip():
                fm[key] = _tv_normalize_header(val)
    try:
        wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except Exception:
        result['error'] = 'Workbook inválido ou corrompido'
        return result
    names = list(wb.sheetnames)
    if not names:
        wb.close()
        result['error'] = 'Workbook sem abas'
        return result
    if sheet_name:
        if sheet_name not in names:
            wb.close()
            result['error'] = f'Aba "{sheet_name}" não encontrada'
            return result
        ws = wb[sheet_name]
    else:
        ws = wb[names[0]]
    rows = ws.iter_rows(min_row=1, max_row=TV_SOURCE_PARSE_ROW_CAP, values_only=True)
    header = []
    for row in rows:
        header = [_tv_normalize_header(c) if c is not None else '' for c in row]
        break

    def _find_col(field):
        wanted = fm.get(field)
        if wanted and wanted in header:
            return header.index(wanted)
        for alias in _TV_FIELD_ALIASES[field]:
            if alias in header:
                return header.index(alias)
        return -1

    idx = {field: _find_col(field) for field in _TV_FIELD_ALIASES}
    seen = set()
    for row in rows:
        if row is None or all(c is None or str(c).strip() == '' for c in row):
            continue
        title = ''
        if idx['title'] >= 0 and idx['title'] < len(row) and row[idx['title']] is not None:
            title = str(row[idx['title']]).strip()
        date_iso = _tv_parse_date(row[idx['date']]) if idx['date'] >= 0 and idx['date'] < len(row) else None
        if not title or not date_iso:
            result['ignoredCount'] += 1
            continue

        def _cell(field, max_len):
            i = idx[field]
            if i < 0 or i >= len(row) or row[i] is None:
                return ''
            return str(row[i]).strip()[:max_len]

        end_iso = _tv_parse_date(row[idx['endDate']]) if idx['endDate'] >= 0 and idx['endDate'] < len(row) else None
        external_id = hashlib.sha256('|'.join([
            title[:300], date_iso, end_iso or '', _cell('location', 200),
        ]).encode('utf-8')).hexdigest()[:16]
        if external_id in seen:
            result['ignoredCount'] += 1
            continue
        seen.add(external_id)
        event = {
            'externalId': external_id,
            'title': title[:300],
            'date': date_iso,
            'origin': 'sharepoint_excel',
        }
        if end_iso:
            event['endDate'] = end_iso
        description = _cell('description', 500)
        location = _cell('location', 200)
        category = _cell('category', 80)
        if description:
            event['description'] = description
        if location:
            event['location'] = location
        if category:
            event['category'] = category
        result['events'].append(event)
        result['validCount'] += 1
    wb.close()
    return result
