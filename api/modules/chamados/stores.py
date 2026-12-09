"""Adapter de compatibilidade para inscrições antigas de Push por chamado."""

import json

from modules.chamados.ticket_schema import CHAMADOS_SUBS_PER_TICKET


class LegacyChamadoSubsStore:
    """Adapter para clients que expõem apenas SMEMBERS/SADD.

    Mantém compatibilidade com fakes e clients antigos sem alterar o store
    PostgreSQL usado no caminho normal de produção.
    """

    def __init__(self, client):
        self._client = client

    def chamado_subs_list(self, ticket_id):
        subs = []
        for raw in self._client.smembers(f"push:chamado:{ticket_id}"):
            try:
                subs.append(json.loads(raw) if isinstance(raw, str) else raw)
            except Exception:
                continue
        return subs

    def chamado_subs_save(self, ticket_id, subs):
        key = f"push:chamado:{ticket_id}"
        self._client.delete(key)
        for sub in subs[:CHAMADOS_SUBS_PER_TICKET]:
            self._client.sadd(key, json.dumps(sub, ensure_ascii=False))

    def chamado_subs_expire(self, ticket_id, seconds):
        return self._client.expire(f"push:chamado:{ticket_id}", seconds)
