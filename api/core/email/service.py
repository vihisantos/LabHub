"""Serviço central de e-mail do LabHub.

Todos os módulos devem usar esta camada em vez de chamar provedores diretamente.
O envio permanece desativado até EMAIL_SENDING_ENABLED=true, o remetente
explícito estar configurado e o domínio desse remetente estar verificado.
O Redis aplica lock concorrente e cooldown distribuído; sem Redis, falha fechado.
"""
from __future__ import annotations

import hashlib
import os
import uuid

DEFAULT_COOLDOWN_SECONDS = 600
LOCK_SECONDS = 30


def _key_part(value: str) -> str:
    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:32]


def send_email(
    *, to: str, subject: str = "", html: str = "", purpose: str,
    template_id: str | None = None, variables: dict | None = None,
    actor_id: str, workspace_id: str = "global",
    requests_client=None, redis_client=None,
    cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
):
    """Envia e-mail pelo Resend com ativação explícita e proteção distribuída.

    Retorna (ok, mensagem, metadados). Chaves não contêm e-mails ou IDs crus.
    """
    recipient = str(to or "").strip()
    subject = str(subject or "").strip()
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
    template_mode = bool(str(template_id or "").strip())
    if template_mode:
        if not isinstance(variables, dict):
            return False, "As variáveis do template devem ser um objeto", {}
        if html:
            return False, "Informe template_id ou HTML, não ambos", {}
    elif not subject or not str(html or "").strip():
        return False, "Assunto e conteúdo do e-mail são obrigatórios", {}

    # A configuração é opt-in: possuir uma API key não libera disparos.
    if os.environ.get("EMAIL_SENDING_ENABLED", "").strip().lower() != "true":
        return False, "Envio de e-mail desativado; aguarde a validação do domínio e a ativação da configuração.", {}
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    from_addr = os.environ.get("EMAIL_FROM", "").strip()
    if not api_key:
        return False, "RESEND_API_KEY não configurado no servidor", {}
    if not from_addr or "@" not in from_addr:
        return False, "EMAIL_FROM deve conter um remetente de domínio verificado", {}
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
            json=(
                {"from": from_addr, "to": [recipient], "template": {"id": template_id, "variables": variables or {}}}
                if template_mode else
                {"from": from_addr, "to": [recipient], "subject": subject, "html": html}
            ),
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
            # O e-mail já foi aceito: não repetir o POST. O lock TTL limita
            # temporariamente novas tentativas se o cooldown não persistir.
            return True, "", {"provider_id": provider_id, "cooldown_seconds": int(cooldown_seconds), "cooldown_persisted": False}
        return True, "", {"provider_id": provider_id, "cooldown_seconds": int(cooldown_seconds), "cooldown_persisted": True}
    except Exception:
        return False, "Falha de rede ao enviar o e-mail", {}
    finally:
        # O lock tem TTL curto. Não deletamos sem compare-and-delete para não
        # liberar acidentalmente o lock de outro worker.
        pass
