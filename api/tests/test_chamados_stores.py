"""Testes do adapter legado de inscrições Push de Chamados."""

import json
import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.chamados.stores import LegacyChamadoSubsStore


class FakeRedis:
    def __init__(self):
        self.values = {}
        self.expirations = {}
        self.deleted = []

    def smembers(self, key):
        return list(self.values.get(key, []))

    def delete(self, key):
        self.deleted.append(key)
        self.values.pop(key, None)

    def sadd(self, key, value):
        self.values.setdefault(key, set()).add(value)

    def expire(self, key, seconds):
        self.expirations[key] = seconds
        return True


def test_list_decodes_json_and_keeps_non_string_values():
    client = FakeRedis()
    client.values["push:chamado:t-1"] = ['{"user_id":"u1"}', {"user_id": "u2"}]
    store = LegacyChamadoSubsStore(client)

    result = store.chamado_subs_list("t-1")

    assert {"user_id": "u1"} in result
    assert {"user_id": "u2"} in result


def test_list_skips_invalid_json():
    client = FakeRedis()
    client.values["push:chamado:t-1"] = ["not-json"]
    store = LegacyChamadoSubsStore(client)

    assert store.chamado_subs_list("t-1") == []


def test_save_replaces_existing_values_and_serializes_unicode():
    client = FakeRedis()
    client.values["push:chamado:t-1"] = ["old"]
    store = LegacyChamadoSubsStore(client)

    store.chamado_subs_save("t-1", [{"nome": "João"}])

    assert client.deleted == ["push:chamado:t-1"]
    assert client.values["push:chamado:t-1"] == {json.dumps({"nome": "João"}, ensure_ascii=False)}


def test_expire_delegates_to_client():
    client = FakeRedis()
    store = LegacyChamadoSubsStore(client)

    assert store.chamado_subs_expire("t-1", 900) is True
    assert client.expirations == {"push:chamado:t-1": 900}
