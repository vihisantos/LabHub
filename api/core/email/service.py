"""Serviço central de e-mail do LabHub.

Todos os módulos devem usar esta camada em vez de chamar provedores diretamente.
O Redis aplica lock concorrente e cooldown distribuído; sem Redis o envio falha
fechado para não transformar retries/serverless em disparos sem limite.
"""
from __future__ import annotations

import hashlib
import os
import uuid

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
DEFAULT_COOLDOWN_SECONDS = 600
LOCK_SECONDS = 30


def _key_part(value: str) -> str:
    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:32]


def send_email(
    *, to: str, subject: str, html: str, purpose: str,
    actor_id: str, workspace_id: str = "global",
    requests_client=None, redis_client=None,
    cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
):
    """Envia e-mail pelo Resend com cooldown e exclusão mútua distribuídos.

    Retorna (ok, mensagem, metadados). Chaves não contêm e-mails ou IDs crus.
    """
    recipient = str(to or "").strip()
    subject = str(subject or "").strip()
    # Evita regex com backtracking sobre entrada controlada pelo usuário.
    # Limites explícitos também impedem payloads desproporcionais.
    if not recipient:
        return False, "Informe o destinatário do e-mail", {}
    if len(recipient) > 254 or recipient.count("@") != 1:
        return False, "Informe um endereço de e-mail válido", {}
    local, domain = recipient.split("@", 1)
    if (
        not local or len(local) > 64 or not domain or len(domain) > 253
        or any(ch.isspace() for ch in recipient)
        or "." not in domain or domain.startswith(".") or domain.endswith(".")
        or ".." in recipient
    ):
        return False, "Informe um endereço de e-mail válido", {}
    if not subject or not str(html or "").strip():
        return False, "Assunto e conteúdo do e-mail são obrigatórios", {}
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    from_addr = os.environ.get("EMAIL_FROM", "").strip() or "LabHub <labhub@resend.dev>"
    if not api_key:
        return False, "RESEND_API_KEY não configurado no servidor", {}
    if redis_client is None:
        return False, "Serviço de proteção de envio indisponível; tente novamente mais tarde", {}
    if requests_client is None:
        return False, "Provedor de e-mail indisponível", {}

    actor = str(actor_id or "").strip()
    if not actor:
        return False, "Não foi possível identificar o usuário responsável pelo envio", {}
    scope = f"{purpose}:{workspace_id}:{actor}"
    digest = _key_part(scope)
    cooldown_key = f"labhub:email:cooldown:v1:{digest}"
    lock_key = f"labhub:email:lock:v1:{digest}"
    lock_token = uuid.uuid4().hex
    try:
        if redis_client.get(cooldown_key):
            return False, "Limite de envio atingido. Aguarde 10 minutos antes de enviar novamente.", {"retry_after": int(cooldown_seconds)}
        if redis_client.set(lock_key, lock_token, ex=LOCK_SECONDS, nx=True) != "OK":
            return False, "Já existe um envio em andamento. Aguarde alguns segundos.", {"retry_after": LOCK_SECONDS}
        if redis_client.get(cooldown_key):
            return False, "Limite de envio atingido. Aguarde 10 minutos antes de enviar novamente.", {"retry_after": int(cooldown_seconds)}
    except Exception:
        return False, "Serviço de proteção de envio indisponível; tente novamente mais tarde", {}

    try:
        response = requests_client.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [recipient], "subject": subject, "html": html},
            timeout=15,
        )
        if not response.ok:
            return False, f"Resend recusou o envio (HTTP {response.status_code})", {"provider_status": response.status_code}
        try:
            provider_id = (response.json() or {}).get("id")
        except Exception:
            provider_id = None
        try:
            redis_client.set(cooldown_key, "1", ex=max(1, int(cooldown_seconds)))
        except Exception:
            # O e-mail já foi aceito: não repetir o POST. A resposta sinaliza
            # sucesso; a expiração do lock limita a janela até o cooldown.
            return True, "", {"provider_id": provider_id, "cooldown_seconds": int(cooldown_seconds), "cooldown_persisted": False}
        return True, "", {"provider_id": provider_id, "cooldown_seconds": int(cooldown_seconds), "cooldown_persisted": True}
    except Exception:
        return False, "Falha de rede ao enviar o e-mail", {}
    finally:
        # O lock tem TTL curto. Não deletamos sem compare-and-delete para não
        # liberar acidentalmente o lock de outro worker.
        pass
