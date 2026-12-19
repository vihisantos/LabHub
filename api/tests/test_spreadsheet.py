import importlib.util
import json
import sys
from datetime import date, timedelta, time as datetime_time
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import Workbook

API_FILE = Path(__file__).resolve().parents[2] / 'src' / 'apps' / 'reservalab' / 'api' / 'app.py'


class FakeDownloadResponse:
    """Resposta HTTP fake do download da planilha (só o que o parser usa)."""

    def __init__(self, content: bytes):
        self.content = content
        self.status_code = 200
        self.ok = True
        self.headers = {}

    def raise_for_status(self):
        return None

    def iter_content(self, chunk_size=64 * 1024):
        yield self.content

    def close(self):
        return None


def _dns_publico(host, *args, **kwargs):
    """Qualquer hostname de exemplo resolve para um IP público (#193)."""
    import socket as _socket
    return [(_socket.AF_INET, _socket.SOCK_STREAM, 6, '', ('93.184.216.34', 0))]


def _make_workbook(today: date) -> bytes:
    """Monta uma planilha no formato real ('RESERVA LAB. INFORMÁTICA')."""
    wb = Workbook()
    ws = wb.active
    ws.title = 'RESERVA LAB. INFORMÁTICA'
    ws.append(['Reserva feita por', 'Professor', 'Email', 'Data', 'Horário', 'Alunos', 'Obs', '', 'Lab'])
    ws.append(['Maria', 'Prof. A', 'a@x', today, '07h30', 30, 'Aula prática', None, 'Lab 01'])
    ws.append(['João', 'Prof. B', 'b@x', today + timedelta(days=3), '09h20', 25, 'Prova', None, 'Lab 01 e 02'])
    ws.append(['Ana', 'Prof. C', 'c@x', today + timedelta(days=10), '10h00', 10, '', None, 'Lab 02'])
    ws.append(['Sem data', 'Prof. D', 'd@x', None, '11h00', 5, '', None, 'Lab 01'])
    ws.append(['Carlos', 'Prof. E', 'e@x', '2026-06-27', '13h30', 20, '', None, 'Lab 02'])
    ws.append(['Bruno', 'Prof. F', 'f@x', today + timedelta(days=40), '15h00', 12, '', None, 'Lab 01'])
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.fixture(scope='session')
def spread_module():
    spec = importlib.util.spec_from_file_location('reservalab_spreadsheet', API_FILE)
    mod = importlib.util.module_from_spec(spec)
    sys.modules['reservalab_spreadsheet'] = mod
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture()
def cache_isolado(spread_module, monkeypatch, tmp_path):
    """Cache em arquivo num diretório temporário e Redis desligado (testes herméticos)."""
    monkeypatch.setattr(spread_module, 'redis', None)
    monkeypatch.setattr(spread_module, '_cache_path', lambda key: str(tmp_path / f'.cache_{key}.json'))
    return spread_module


def _route_download(spread_module, monkeypatch, workbook_bytes):
    """Monta o download falso da planilha.

    Desde a #193 o fetch externo resolve DNS e valida TODOS os IPs antes de
    qualquer request, então o host de exemplo (`sharepoint`, `x`) precisa
    resolver para um IP público. `getaddrinfo` é substituído aqui — num lugar só,
    para todos os testes deste arquivo — porque resolver de verdade exigiria
    internet, e teste que depende de internet não é hermético.

    O mock expõe `Session()` porque o download endurecido abre uma sessão para
    preservar cookies entre hops de redirect (regressão #349 do SharePoint);
    `get` aceita os kwargs do fetch (`stream`, `allow_redirects`, `timeout` como
    tupla).
    """
    class FakeRequests:
        """Mock de requests que inclui Session para suporte a cookies em redirects."""
        exceptions = __import__('requests').exceptions

        class _Session:
            def __init__(self, parent):
                self._parent = parent
                self.cookies = {}

            def get(self, url, **kwargs):
                return FakeDownloadResponse(self._parent._content)

            def close(self):
                pass

        def __init__(self, content):
            self._content = content

        def get(self, url, **kwargs):
            return FakeDownloadResponse(self._content)

        def Session(self):
            return self._Session(self)

    monkeypatch.setattr(spread_module, 'requests', FakeRequests(workbook_bytes))
    monkeypatch.setattr(spread_module.socket, 'getaddrinfo', _dns_publico)


# ── Parser da planilha ──


def test_parse_spreadsheet_filtra_hoje_e_proximos_30_dias(spread_module, monkeypatch):
    today = date(2026, 6, 25)
    monkeypatch.setattr(spread_module, 'get_today_sp', lambda: today)
    _route_download(spread_module, monkeypatch, _make_workbook(today))

    reservas_hoje, reservas_semana = spread_module._parse_spreadsheet('https://sharepoint/fake.xlsx')

    assert len(reservas_hoje) == 1
    assert reservas_hoje[0]['responsavel'] == 'Prof. A'
    assert reservas_hoje[0]['data'] == today
    assert reservas_hoje[0]['labs'] == ['LAB01']
    assert reservas_hoje[0]['origem'] == 'planilha'

    # Janela: hoje < data <= hoje+30 (exclui a de +40 dias e a sem data)
    assert len(reservas_semana) == 3
    profs = {r['responsavel'] for r in reservas_semana}
    assert profs == {'Prof. B', 'Prof. C', 'Prof. E'}
    # "Lab 01 e 02" vira os dois labs; data em string também é aceita
    joao = next(r for r in reservas_semana if r['responsavel'] == 'Prof. B')
    assert joao['labs'] == ['LAB01', 'LAB02']
    carlos = next(r for r in reservas_semana if r['responsavel'] == 'Prof. E')
    assert carlos['data'] == date(2026, 6, 27)


def test_parse_spreadsheet_planilha_invalida_retorna_vazio(spread_module, monkeypatch):
    class FakeRequests:
        exceptions = __import__('requests').exceptions
        class Session:
            def __init__(self):
                self.cookies = {}
            def get(self, url, **kwargs):
                return FakeDownloadResponse(b'nao-e-um-xlsx')
            def close(self):
                pass
        def get(self, url, **kwargs):
            return FakeDownloadResponse(b'nao-e-um-xlsx')
    monkeypatch.setattr(spread_module, 'requests', FakeRequests())
    monkeypatch.setattr(spread_module.socket, 'getaddrinfo', _dns_publico)

    reservas_hoje, reservas_semana = spread_module._parse_spreadsheet('https://sharepoint/fake.xlsx')
    assert reservas_hoje == []
    assert reservas_semana == []


def test_parse_spreadsheet_sem_url_retorna_vazio(spread_module):
    reservas_hoje, reservas_semana = spread_module._parse_spreadsheet('')
    assert reservas_hoje == []
    assert reservas_semana == []



def test_horario_nativo_excel_na_planilha_e_na_api(cache_isolado, monkeypatch):
    """Hora real do Excel não pode quebrar /api/reservas nem o cache."""
    today = date(2026, 11, 23)
    monkeypatch.setattr(cache_isolado, 'get_today_sp', lambda: today)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url',
                        lambda slug: 'https://sharepoint/reservas.xlsx')
    monkeypatch.setattr(cache_isolado, '_get_workspace_lab_count', lambda slug: 2)

    wb = Workbook()
    ws = wb.active
    ws.title = 'RESERVA LAB. INFORMÁTICA'
    ws.append(['Reserva feita por', 'Professor', 'Email', 'Data', 'Horário',
               'Alunos', 'Obs', '', 'Lab'])
    ws.append(['Maria', 'Prof. A', 'a@x', today, datetime_time(9, 30),
               30, '', None, 'Lab 01'])
    ws.append(['João', 'Prof. B', 'b@x', today + timedelta(days=1),
               datetime_time(14, 15, 30), 20, '', None, 'Lab 02'])
    buffer = BytesIO()
    wb.save(buffer)
    _route_download(cache_isolado, monkeypatch, buffer.getvalue())

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')
    assert resp.status_code == 200
    body = resp.get_json()
    assert body['lab1_reservas'][0]['horario'] == '09:30'
    assert body['lab1_reservas'][0]['horario_inicio'] == 570
    assert body['lab1_reservas'][0]['horario_fim'] is None
    assert body['reservas_semana'][0]['horario'] == '14:15:30'
    assert body['reservas_semana'][0]['horario_inicio'] == 855

    # Segunda chamada lê arquivo serializado, sem alterar os dados.
    again = client.get('/api/reservas?workspace=ws-a')
    assert again.status_code == 200
    assert again.get_json()['lab1_reservas'][0]['horario'] == '09:30'
    assert not list(Path(cache_isolado._cache_path('reservas_ws-a')).parent.glob('*.tmp'))


def test_date_encoder_serializa_hora_nativa_do_excel(spread_module):
    payload = {'hora': datetime_time(9, 30), 'hora_com_segundos': datetime_time(14, 15, 30)}
    serialized = json.dumps(payload, cls=spread_module.DateEncoder)
    assert json.loads(serialized) == {'hora': '09:30', 'hora_com_segundos': '14:15:30'}


def test_cache_redis_serializa_horario_nativo(cache_isolado, monkeypatch):
    class FakeRedis:
        def __init__(self):
            self.saved = {}

        def set(self, key, value, ex=None):
            self.saved[key] = value

        def get(self, key):
            return self.saved.get(key)

    redis = FakeRedis()
    monkeypatch.setattr(cache_isolado, 'redis', redis)
    cache_key = 'reservas_ws-a'
    cache_isolado.set_cached_reservas(
        cache_key, ([{'horario': datetime_time(9, 30), 'data': date(2026, 11, 23)}], []),
    )
    stored = json.loads(redis.saved[f'cache:{cache_key}'])
    assert stored['data'][0][0]['horario'] == '09:30'
    assert stored['data'][0][0]['data'] == '23/11/2026'
    assert cache_isolado.get_cached_reservas(cache_key)[0][0]['horario'] == '09:30'


def test_cache_arquivo_preserva_anterior_em_erro_de_serializacao(cache_isolado):
    cache_key = 'reservas_ws-a'
    cache_path = Path(cache_isolado._cache_path(cache_key))
    previous = '{"data": [[{"horario": "08:00"}], []], "timestamp": 123}'
    cache_path.write_text(previous, encoding='utf-8')

    cache_isolado.set_cached_reservas(cache_key, ([{'invalido': object()}], []))

    assert cache_path.read_text(encoding='utf-8') == previous
    assert not list(cache_path.parent.glob('*.tmp'))


def test_cache_arquivo_preserva_anterior_se_replace_falhar(cache_isolado, monkeypatch):
    cache_key = 'reservas_ws-a'
    cache_path = Path(cache_isolado._cache_path(cache_key))
    previous = '{"data": [[{"horario": "08:00"}], []], "timestamp": 123}'
    cache_path.write_text(previous, encoding='utf-8')

    def fail_replace(src, dst):
        raise OSError('falha simulada na substituição')

    monkeypatch.setattr(cache_isolado.os, 'replace', fail_replace)
    cache_isolado.set_cached_reservas(cache_key, ([{'horario': '09:30'}], []))

    assert cache_path.read_text(encoding='utf-8') == previous
    assert not list(cache_path.parent.glob('*.tmp'))


# ── Cache por workspace (bug: cache global cruzava campi) ──


def test_cache_por_workspace_nao_vaza_entre_campi(cache_isolado, monkeypatch):
    calls = []

    def fake_parse(url, lab_count=2):
        calls.append(url)
        idx = len(calls)
        return ([{'lab': f'LAB{idx}', 'labs': ['LAB01']}], [])

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: f'http://planilha/{slug}.xlsx')

    r1 = cache_isolado.get_reservas('ws-a')
    r2 = cache_isolado.get_reservas('ws-a')
    r3 = cache_isolado.get_reservas('ws-b')

    # ws-a: parse só na primeira chamada (cache da 2ª; tupla vira lista no round-trip)
    assert len(calls) == 2
    assert list(r1) == r2
    assert calls[0] == 'http://planilha/ws-a.xlsx'
    # ws-b parseia a própria planilha, não recebe o cache de ws-a
    assert calls[1] == 'http://planilha/ws-b.xlsx'
    assert r3[0][0]['lab'] == 'LAB2'


def test_cache_default_separado_do_cache_por_workspace(cache_isolado, monkeypatch):
    calls = []

    def fake_parse(url, lab_count=2):
        calls.append(url)
        return ([], [])

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: None)

    cache_isolado.get_reservas(None)
    cache_isolado.get_reservas('ws-a')

    # fallback (None) e workspace usam chaves diferentes → parse acontece 2x
    assert len(calls) == 2


# ── GET /api/reservas ──


def test_api_reservas_formata_data_e_labs(cache_isolado, monkeypatch):
    from datetime import date as dt

    def fake_parse(url, lab_count=2):
        return (
            [{'labs': ['LAB01'], 'data': dt(2026, 6, 25), 'horario': '07h30', 'responsavel': 'Prof. A'}],
            [],
        )

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: None)

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')

    assert resp.status_code == 200
    body = resp.get_json()
    assert len(body['lab1_reservas']) == 1
    assert body['lab1_reservas'][0]['data'] == '25/06/2026'
    assert 'data' in body and 'cache_info' in body


def test_api_reservas_indica_planilha_do_workspace(cache_isolado, monkeypatch):
    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', lambda url, lab_count=2: ([], []))
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: 'http://planilha/ws-a.xlsx')

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')

    assert resp.status_code == 200
    assert resp.get_json()['spreadsheet'] == 'workspace'


def test_api_reservas_sem_planilha_indica_missing(cache_isolado, monkeypatch):
    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', lambda url, lab_count=2: ([], []))
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: None)
    monkeypatch.setattr(cache_isolado, 'ARQUIVO_URL', '')

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')

    assert resp.status_code == 200
    assert resp.get_json()['spreadsheet'] == 'missing'


def test_api_reservas_sem_planilha_do_workspace_usa_fallback(cache_isolado, monkeypatch):
    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', lambda url, lab_count=2: ([], []))
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: None)
    monkeypatch.setattr(cache_isolado, 'ARQUIVO_URL', 'http://fallback/global.xlsx')

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')

    assert resp.status_code == 200
    assert resp.get_json()['spreadsheet'] == 'fallback'


# ── Quantidade de labs por workspace (lab_count) ──


def test_extract_labs_respeita_o_lab_count(spread_module):
    # Campus com 3 labs: "Lab 01 e 03" vira os dois; "Lab 10" e "Lab 04" ficam de fora
    labs = spread_module._extract_labs('Lab 01 e 03', 3)
    assert labs == ['LAB01', 'LAB03']

    # Campus com 10 labs: Lab 10 entra
    assert spread_module._extract_labs('Lab 10', 10) == ['LAB10']
    # Campus com 2 labs: Lab 10 é ignorado (não existe)
    assert spread_module._extract_labs('Lab 10', 2) == []


def test_extract_labs_variacoes(spread_module):
    assert spread_module._extract_labs('LAB 1', 2) == ['LAB01']
    assert spread_module._extract_labs('01/02', 2) == ['LAB01', 'LAB02']
    assert spread_module._extract_labs('Lab 01 e 02', 2) == ['LAB01', 'LAB02']
    assert spread_module._extract_labs('', 2) == []


def test_parse_spreadsheet_respeita_lab_count(spread_module, monkeypatch):
    today = date(2026, 6, 25)
    monkeypatch.setattr(spread_module, 'get_today_sp', lambda: today)

    def make_workbook_with_lab03():
        wb = Workbook()
        ws = wb.active
        ws.title = 'RESERVA LAB. INFORMÁTICA'
        ws.append(['Reserva feita por', 'Professor', 'Email', 'Data', 'Horário', 'Alunos', 'Obs', '', 'Lab'])
        ws.append(['Maria', 'Prof. A', 'a@x', today, '07h30', 30, 'Aula', None, 'Lab 03'])
        ws.append(['João', 'Prof. B', 'b@x', today, '09h20', 25, '', None, 'Lab 01 e 03'])
        buf = BytesIO()
        wb.save(buf)
        return buf.getvalue()

    class FakeRequests:
        exceptions = __import__('requests').exceptions
        class Session:
            def __init__(self):
                self.cookies = {}
            def get(self, url, **kwargs):
                return FakeDownloadResponse(make_workbook_with_lab03())
            def close(self):
                pass
        def get(self, url, **kwargs):
            return FakeDownloadResponse(make_workbook_with_lab03())

    monkeypatch.setattr(spread_module, 'requests', FakeRequests())
    monkeypatch.setattr(spread_module.socket, 'getaddrinfo', _dns_publico)

    # Campus com 2 labs: "Lab 03" fica sem bucket (labs []) e "Lab 01 e 03" vira só LAB01
    hoje2, _ = spread_module._parse_spreadsheet('https://x/fake.xlsx', lab_count=2)
    assert len(hoje2) == 2
    labs2 = {r['responsavel']: r['labs'] for r in hoje2}
    assert labs2['Prof. A'] == []
    assert labs2['Prof. B'] == ['LAB01']

    # Campus com 3 labs: os dois entram
    hoje3, _ = spread_module._parse_spreadsheet('https://x/fake.xlsx', lab_count=3)
    assert len(hoje3) == 2
    labs03 = {r['responsavel']: r['labs'] for r in hoje3}
    assert labs03['Prof. A'] == ['LAB03']
    assert labs03['Prof. B'] == ['LAB01', 'LAB03']


def test_api_reservas_retorna_lab_reservas_e_lab_count(cache_isolado, monkeypatch):
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: 'http://planilha/ws-a.xlsx')
    monkeypatch.setattr(cache_isolado, '_get_workspace_lab_count', lambda slug: 3)

    def fake_parse(url, lab_count=2):
        return (
            [
                {'labs': ['LAB02'], 'data': date(2026, 6, 25), 'horario': '07h30', 'responsavel': 'Prof. A'},
                {'labs': ['LAB01', 'LAB03'], 'data': date(2026, 6, 25), 'horario': '09h20', 'responsavel': 'Prof. B'},
            ],
            [],
        )

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')
    assert resp.status_code == 200
    body = resp.get_json()

    assert body['lab_count'] == 3
    assert body['labs'] == ['LAB01', 'LAB02', 'LAB03']
    assert set(body['lab_reservas'].keys()) == {'LAB01', 'LAB02', 'LAB03'}
    assert len(body['lab_reservas']['LAB03']) == 1
    # Compat: lab1/lab2 continuam presentes
    assert len(body['lab1_reservas']) == 1
    assert len(body['lab2_reservas']) == 1


# ── Horário (início/fim) e chave determinística da reserva (FASE 2.2, Issue #222) ──



def test_parse_horario_inicio_preserva_formatos_aceitos(spread_module):
    assert spread_module.parse_horario_inicio('07h30 às 09h20') == 450
    assert spread_module.parse_horario_inicio('07:30 até 09:20') == 450
    assert spread_module.parse_horario_inicio('07h30 - 09h20') == 450
    assert spread_module.parse_horario_inicio('07h30 as 09h20') == 450
    assert spread_module.parse_horario_inicio('09:35h') == 575
    assert spread_module.parse_horario_inicio('11h') == 660
    assert spread_module.parse_horario_inicio('11') == 660


def test_parse_horario_inicio_entrada_vazia_ou_invalida_retorna_none(spread_module):
    assert spread_module.parse_horario_inicio('') is None
    assert spread_module.parse_horario_inicio(None) is None
    assert spread_module.parse_horario_inicio('sem horário') is None


def test_parse_horario_fim_extrai_fim_do_intervalo(spread_module):
    # A planilha usa formato local "07h30 às 09h20" → fim = 560 min
    assert spread_module.parse_horario_fim('07h30 às 09h20') == 560
    assert spread_module.parse_horario_fim('07:30 até 09:20') == 560
    assert spread_module.parse_horario_fim('07h30 - 09h20') == 560
    assert spread_module.parse_horario_fim('07h30 as 09h20') == 560


def test_parse_horario_fim_sem_intervalo_retorna_none(spread_module):
    # Sem separador de intervalo não há fim declarado → None (não inventar)
    assert spread_module.parse_horario_fim('09h20') is None
    assert spread_module.parse_horario_fim('11h30') is None
    assert spread_module.parse_horario_fim('') is None
    assert spread_module.parse_horario_fim(None) is None


def test_parse_spreadsheet_emite_horario_inicio_fim_e_reservation_id(spread_module, monkeypatch):
    today = date(2026, 6, 25)
    monkeypatch.setattr(spread_module, 'get_today_sp', lambda: today)

    def make_workbook_intervalo():
        wb = Workbook()
        ws = wb.active
        ws.title = 'RESERVA LAB. INFORMÁTICA'
        ws.append(['Reserva feita por', 'Professor', 'Email', 'Data', 'Horário', 'Alunos', 'Obs', '', 'Lab'])
        ws.append(['Maria', 'Prof. A', 'a@x', today, '07h30 às 09h20', 30, '', None, 'Lab 01'])
        ws.append(['João', 'Prof. B', 'b@x', today, '10h00', 10, '', None, 'Lab 01'])
        buf = BytesIO()
        wb.save(buf)
        return buf.getvalue()

    class FakeRequests:
        exceptions = __import__('requests').exceptions

        class Session:
            def __init__(self):
                self.cookies = {}

            def get(self, url, **kwargs):
                return FakeDownloadResponse(make_workbook_intervalo())

            def close(self):
                pass

        def get(self, url, **kwargs):
            return FakeDownloadResponse(make_workbook_intervalo())

    monkeypatch.setattr(spread_module, 'requests', FakeRequests())
    monkeypatch.setattr(spread_module.socket, 'getaddrinfo', _dns_publico)

    hoje, _ = spread_module._parse_spreadsheet('https://x/fake.xlsx')
    por_prof = {r['responsavel']: r for r in hoje}

    a = por_prof['Prof. A']
    assert a['horario_inicio'] == 450
    assert a['horario_fim'] == 560
    # Chave existe e é estável entre parses (mesma planilha → mesmo reservation_id)
    chave_a = a['reservation_id']
    assert isinstance(chave_a, str) and len(chave_a) == 32
    assert len({por_prof['Prof. A']['reservation_id'], por_prof['Prof. B']['reservation_id']}) == 2

    reparsed = spread_module._parse_spreadsheet('https://x/fake.xlsx')
    assert por_prof['Prof. A']['reservation_id'] == \
        {r['responsavel']: r for r in reparsed[0]}['Prof. A']['reservation_id']

    # Horário avulso: início ok, fim None
    b = por_prof['Prof. B']
    assert b['horario_inicio'] == 600
    assert b['horario_fim'] is None


def test_reservation_key_deterministica_e_normaliza_confirma(spread_module):
    key = spread_module._reservation_key(date(2026, 6, 25), ['LAB01', 'LAB02'], '07h30 às 09h20',
                                         'Prof. A', 'a@x', 'Maria', 450, 560)
    # Mesma entrada → mesmo md5
    assert key == spread_module._reservation_key(date(2026, 6, 25), ['LAB01', 'LAB02'],
                                                 '07h30 às 09h20', 'Prof. A', 'a@x', 'Maria', 450, 560)
    # Ordem dos labs não muda a chave (normalização ordenada)
    assert key == spread_module._reservation_key(date(2026, 6, 25), ['LAB02', 'LAB01'],
                                                 '07h30 às 09h20', 'Prof. A', 'a@x', 'Maria', 450, 560)


def test_reservation_key_sensivel_a_mudancas_reais(spread_module):
    base = {
        'data': date(2026, 6, 25), 'labs': ['LAB01'], 'horario': '10h00',
        'responsavel': 'Prof. A', 'email': 'a@x', 'reserva_feita_por': 'Maria',
    }
    k = spread_module._reservation_key(**base)
    # Mudança de data / lab / professor / email / quem reservou → nova reserva
    for campo, valor in [('data', date(2026, 6, 26)), ('labs', ['LAB02']),
                         ('responsavel', 'Prof. B'), ('email', 'b@x'),
                         ('reserva_feita_por', 'João')]:
        assert spread_module._reservation_key(**{**base, campo: valor}) != k


# ── Exposição no GET /api/reservas (FASE 2.3, Issue #222) ──


def test_api_reservas_expoe_horario_inicio_fim_e_reservation_id(cache_isolado, monkeypatch):
    # Reserva com intervalo válido: o JSON precisa carregar os três campos
    # (horario_inicio/horario_fim em minutos desde meia-noite + chave
    # determinística), já que a rota serializa o dict completo do parser.
    def fake_parse(url, lab_count=2):
        return (
            [{
                'labs': ['LAB01'], 'data': date(2026, 6, 25), 'horario': '07h30 às 09h20',
                'responsavel': 'Prof. A', 'horario_inicio': 450, 'horario_fim': 560,
                'reservation_id': 'chave-abc',
            }],
            [],
        )

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: 'http://planilha/ws-a.xlsx')

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')
    assert resp.status_code == 200
    reserva = resp.get_json()['lab1_reservas'][0]
    assert reserva['horario_inicio'] == 450
    assert reserva['horario_fim'] == 560
    assert reserva['reservation_id'] == 'chave-abc'


def test_api_reservas_sem_horario_declarado_continua_seguro(cache_isolado, monkeypatch):
    # Reserva sem intervalo (ex: "09h20" avulso): parser não inventa fim.
    # A chave ainda existe e o JSON não quebra — horario_fim vem como None.
    def fake_parse(url, lab_count=2):
        return (
            [{
                'labs': ['LAB02'], 'data': date(2026, 6, 25), 'horario': '09h20',
                'responsavel': 'Prof. B', 'horario_inicio': 560, 'horario_fim': None,
                'reservation_id': 'chave-b',
            }],
            [],
        )

    monkeypatch.setattr(cache_isolado, '_parse_spreadsheet', fake_parse)
    monkeypatch.setattr(cache_isolado, '_get_workspace_spreadsheet_url', lambda slug: 'http://planilha/ws-a.xlsx')

    client = cache_isolado.app.test_client()
    resp = client.get('/api/reservas?workspace=ws-a')
    assert resp.status_code == 200
    reserva = resp.get_json()['lab2_reservas'][0]
    assert reserva['horario_inicio'] == 560
    assert reserva['horario_fim'] is None
    assert reserva['reservation_id'] == 'chave-b'
