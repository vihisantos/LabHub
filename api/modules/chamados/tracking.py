"""Política de rate limit do tracking público de Chamados."""

from collections import defaultdict
from datetime import datetime, timezone


_TRACKING_RATE_STORE: dict[str, list[float]] = defaultdict(list)
TRACKING_RATE_WINDOW = 60             # 60 segundos
TRACKING_RATE_MAX = 30                # 30 requisições por janela por chave (IP/hash)


def check_tracking_rate_limit(key: str) -> bool:
    """Aplica limite por janela móvel à chave IP + hash do token.

    Mantém o armazenamento em memória e o comportamento single-worker legado.
    """
    now = datetime.now(timezone.utc).timestamp()
    window_start = now - TRACKING_RATE_WINDOW
    _TRACKING_RATE_STORE[key] = [
        timestamp for timestamp in _TRACKING_RATE_STORE[key]
        if timestamp > window_start
    ]
    if len(_TRACKING_RATE_STORE[key]) >= TRACKING_RATE_MAX:
        return False
    _TRACKING_RATE_STORE[key].append(now)
    return True
