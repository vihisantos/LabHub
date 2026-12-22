"""Shared SSRF-safe transport for trusted backend external-source fetches."""

import ipaddress
import socket
from urllib.parse import urlparse, urljoin

import requests


def _is_safe_url(url):
    """Bloqueia URLs que possam apontar para endereços internos (proteção SSRF).

    Aceita apenas http/https e rejeita IPs privados/loopback/link-local/reservados
    (ex.: 10.x, 192.168.x, 169.254.169.254 de metadata da cloud).
    """
    if not url:
        return False
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ('http', 'https'):
            return False
        host = (parsed.hostname or '').lower()
        if not host:
            return False
        if host in ('localhost', '127.0.0.1', '::1') or host.endswith('.local'):
            return False
        try:
            ip = ipaddress.ip_address(host)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False
        except ValueError:
            pass  # hostname (não-IP): aceito — a validação cobre IPs literais e localhost
    except Exception:
        return False
    return True


# ── Fetch externo endurecido (#193) ────────────────────────────────────────────
#
# Havia um `requests.get(url, timeout=30)` que confiava em
# `_is_safe_url` sozinho. Três furos, todos reais:
#
#   1. `_is_safe_url` valida o HOSTNAME LITERAL, não o IP resolvido. Um domínio
#      público apontado para 10.x/127.0.0.1 passava inteiro — o bypass clássico
#      de SSRF por DNS.
#   2. `requests.get` segue redirects sozinho. `https://dominio-ok/...` podia
#      responder `302 → http://127.0.0.1/...` e o `requests` obedeceria, sem
#      revalidar nada.
#   3. `response.content` lia o corpo inteiro em memória, sem teto. A URL vem da
#      configuração do workspace, então um servidor apontado por ela podia
#      alocar o processo.
#
# As helpers abaixo são o padrão endurecido, e é o MESMO código que a TV já usa
# (`api/app.py` delega para cá — o módulo legado é importado por aquele, então a
# dependência fica na direção que já existe e não nasce circular). Cada chamador
# passa seus próprios limites.
#
# Por que genérico e não uma cópia local: duas implementações de proteção SSRF
# divergem, e a que diverge é a que esquece de um hop de redirect. Uma só implementação significa que a mesma proteção vale para todos os
# chamadores, não por semelhança de texto.

EXT_SOURCE_MAX_URL_LEN = 2048
EXT_SOURCE_MAX_BYTES = 8 * 1024 * 1024  # 8 MB
EXT_SOURCE_TIMEOUT = (10, 30)  # (conexão, leitura)
EXT_SOURCE_MAX_REDIRECTS = 3


def _ext_validate_source_url(url, max_url_len=EXT_SOURCE_MAX_URL_LEN):
    """Valida URL de fonte externa com proteção SSRF em profundidade.

    Camadas: string/tamanho → HTTPS only → `_is_safe_url` (bloqueia localhost,
    IPs literais privados/loopback/link-local/reservados e esquemas não-HTTP) →
    resolução DNS validando **TODOS** os IPs retornados.

    Validar todos, e não só o primeiro, é o ponto: `getaddrinfo` pode devolver
    uma resposta com um endereço público e outro privado, e o `requests` pode
    escolher qualquer um dos dois na hora de conectar.
    """
    if not isinstance(url, str) or not url or len(url) > max_url_len:
        return False
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme != 'https':
        return False
    if not _is_safe_url(url):
        return False
    host = (parsed.hostname or '').lower()
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception:
        return False
    if not infos:
        return False
    for info in infos:
        addr = info[4][0]
        try:
            ip = ipaddress.ip_address(addr.split('%')[0])
        except ValueError:
            return False
        if ip.is_private or ip.is_loopback or ip.is_link_local \
                or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return False
    return True


def _ext_fetch_source_bytes(url, max_bytes=EXT_SOURCE_MAX_BYTES,
                            timeout=EXT_SOURCE_TIMEOUT,
                            max_redirects=EXT_SOURCE_MAX_REDIRECTS):
    """Baixa bytes de fonte externa revalidando a SSRF a cada hop de redirect.

    Retorna `(bytes | None, erro | None)`. O erro é uma mensagem CURTA e já
    sanitizada: nada de URL resolvida, DNS, header ou exceção original. Quem
    chama registra o detalhe técnico no log; a resposta HTTP continua genérica.

    ── DNS rebinding / TOCTOU: limitação CONHECIDA e AVALIADA (#193) ───────────

    A sequência real é:

        getaddrinfo(host)  →  valida TODOS os IPs  →  requests.get(hostname)
                                                          ↓
                                            urllib3 chama create_connection
                                            → getaddrinfo DE NOVO

    A validação e a conexão usam **resoluções diferentes**. Um autoritativo DNS
    sob controle do atacante pode responder IP público na primeira e `127.0.0.1`
    na segunda. A janela existe e NÃO é fechada por este código. Dizê-lo de outro
    jeito seria afirmar uma garantia que não existe.

    **Por que a Opção B (pinning) não foi implementada aqui:** ela não é uma
    troca de parâmetro, é uma troca de transporte. Verificado nesta base
    (requests 2.32.3 / urllib3 2.7.0):

      · `urllib3.HTTPSConnectionPool` NÃO aceita `server_hostname` — só
        `host`, `assert_hostname` e `assert_fingerprint`;
      · `HTTPSConnection.connect()` usa `server_hostname = self.host`, e o pool
        vem construído com `host = <IP pinado>`;
      · logo, via `requests` daria verificação de certificado CORRETA
        (`assert_hostname`) com **SNI errado** (o IP, não o hostname), e um CDN ou
        SharePoint rejeita ou roteia para o vhost errado;
      · pinning correto exige construir a `HTTPSConnection` com
        `server_hostname` — ou seja, usar `urllib3` direto e reimplementar
        aqui o streaming com teto, os timeouts por fase e o manual de redirect.

    Isso reescreveria o transporte de um helper compartilhado com a TV, cujos 42
    testes montam o `requests` falso. Fazer isso só para marcar a caixa seria
    trocar um risco estreito e bem compreendido por um risco largo de regressão,
    sem fechar o problema.

    **Por que o risco residual é aceitável NESTE modelo de ameaça:**

    1. A URL é resolvida da configuração do workspace (ou do env global), não de
       entrada do request. Chegar a este ponto exige já controlar a
       configuração — ou controlar o DNS do host legitimamente configurado.
    2. Quem controla o DNS desse host já controla os BYTES que o servidor vai
       receber e parsear. O pinning não muda isso: não acrescenta capacidade
       nenhuma a quem já escolhe o conteúdo.
    3. O corpo baixado só é devolvido ao chamador confiável do backend após
       validação de DNS/IP, redirects, timeout e limite de bytes. Ele não é
       exposto como proxy arbitrário ao cliente. O chamador decide como consumir
       os bytes recebidos.

    O item 3 é a premissa que sustenta tudo, e a que mais facilmente se corrói
    sem ninguém perceber. Se um dia algum caminho devolver ou
    ecoar o corpo baixado, o SSRF vira primitiva de leitura e ESTA avaliação
    deixa de valer. `test_sem_primitiva_de_leitura_na_planilha` fixa essa
    invariável para que a premissa não se perca em silêncio.
    """
    session = requests.Session()
    current = url
    for _hop in range(max_redirects + 1):
        if not _ext_validate_source_url(current):
            return None, 'URL inválida ou não permitida (proteção SSRF)'
        try:
            resp = session.get(
                current, timeout=timeout, allow_redirects=False, stream=True,
            )
        except requests.exceptions.Timeout:
            return None, 'Tempo esgotado ao contatar a fonte'
        except requests.exceptions.RequestException as exc:
            # Só o NOME da classe: a mensagem original carrega host, porta e
            # às vezes credencial na query string.
            return None, f'Falha de rede ({exc.__class__.__name__})'
        if resp.status_code in (301, 302, 303, 307, 308):
            loc = resp.headers.get('Location', '')
            resp.close()
            if not loc:
                return None, 'Redirect sem destino'
            try:
                current = urljoin(current, loc)
            except Exception:
                return None, 'Redirect inválido'
            continue
        if not resp.ok:
            resp.close()
            return None, f'A fonte respondeu HTTP {resp.status_code}'
        chunks, total = [], 0
        try:
            for chunk in resp.iter_content(64 * 1024):
                total += len(chunk)
                if total > max_bytes:
                    return None, 'Arquivo maior que o limite permitido'
                chunks.append(chunk)
        except requests.exceptions.Timeout:
            return None, 'Tempo esgotado ao ler a fonte'
        except requests.exceptions.RequestException as exc:
            return None, f'Falha de rede ({exc.__class__.__name__})'
        finally:
            resp.close()
        return b''.join(chunks), None
    return None, 'Excesso de redirects'

def safe_url_for_log(url):
    """Return scheme://host[:port], never exposing credentials, path, query or fragment."""
    if not isinstance(url, str) or not url:
        return '<sem url>'
    try:
        parsed = urlparse(url)
    except Exception:
        return '<url invalida>'
    scheme = (parsed.scheme or '').lower()
    try:
        host = parsed.hostname or ''
        port = parsed.port
    except ValueError:
        return '<url invalida>'
    if not host:
        return '<sem host>'
    if len(host) > 120:
        host = host[:120] + '…'
    if not scheme:
        return host
    return f'{scheme}://{host}' if not port else f'{scheme}://{host}:{port}'
