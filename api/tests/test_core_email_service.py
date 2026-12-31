from core.email.service import send_email, send_template_email


class FakeRedis:
    def __init__(self):
        self.values = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value, ex=None, nx=False):
        if nx and key in self.values:
            return None
        self.values[key] = value
        return "OK"

    def eval(self, script, numkeys, key, token):
        if self.values.get(key) == token:
            del self.values[key]
            return 1
        return 0


class CooldownWriteFailRedis(FakeRedis):
    def set(self, key, value, ex=None, nx=False):
        if key.startswith("labhub:email:cooldown:"):
            raise RuntimeError("Redis cooldown write failed")
        return super().set(key, value, ex=ex, nx=nx)


class FakeResponse:
    ok = True
    status_code = 200

    def json(self):
        return {"id": "re_test_message"}


class FakeRequests:
    def __init__(self):
        self.calls = []

    def post(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        return FakeResponse()


def _enable_email(monkeypatch):
    monkeypatch.setenv("EMAIL_SENDING_ENABLED", "true")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("EMAIL_FROM", "LabHub <labhub@capybaraholding.com.br>")


def _send(redis="default", requests=None, **overrides):
    args = {
        "to": "recipient@example.com",
        "subject": "LabHub report",
        "html": "<p>Report</p>",
        "purpose": "reports.weekly",
        "actor_id": "user-1",
        "workspace_id": "workspace-1",
        "requests_client": requests or FakeRequests(),
        "redis_client": FakeRedis() if redis == "default" else redis,
    }
    args.update(overrides)
    return send_email(**args)


def test_send_email_is_disabled_by_default(monkeypatch):
    monkeypatch.delenv("EMAIL_SENDING_ENABLED", raising=False)
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("EMAIL_FROM", "LabHub <labhub@capybaraholding.com.br>")
    requests = FakeRequests()
    ok, error, _ = _send(requests=requests)
    assert ok is False
    assert "desativado" in error
    assert requests.calls == []


def test_send_email_requires_explicit_verified_sender(monkeypatch):
    _enable_email(monkeypatch)
    monkeypatch.delenv("EMAIL_FROM")
    requests = FakeRequests()
    ok, error, _ = _send(requests=requests)
    assert ok is False
    assert "EMAIL_FROM" in error
    assert requests.calls == []


def test_send_email_uses_resend_and_sets_distributed_cooldown(monkeypatch):
    _enable_email(monkeypatch)
    redis, requests = FakeRedis(), FakeRequests()
    ok, error, metadata = _send(redis=redis, requests=requests)
    assert ok is True
    assert error == ""
    assert metadata["provider_id"] == "re_test_message"
    assert metadata["cooldown_persisted"] is True
    assert len(requests.calls) == 1
    assert requests.calls[0][1]["json"]["from"] == "LabHub <labhub@capybaraholding.com.br>"
    assert any(key.startswith("labhub:email:cooldown:v1:") for key in redis.values)


def test_send_email_blocks_repeat_during_cooldown(monkeypatch):
    _enable_email(monkeypatch)
    redis, requests = FakeRedis(), FakeRequests()
    assert _send(redis=redis, requests=requests)[0] is True
    ok, error, _ = _send(redis=redis, requests=requests)
    assert ok is False
    assert "10 minutos" in error
    assert len(requests.calls) == 1


def test_send_email_preserves_lock_when_cooldown_write_fails(monkeypatch):
    _enable_email(monkeypatch)
    redis, requests = CooldownWriteFailRedis(), FakeRequests()

    ok, error, metadata = _send(redis=redis, requests=requests)
    assert ok is True
    assert error == ""
    assert metadata["cooldown_persisted"] is False
    assert len(requests.calls) == 1
    assert any(key.startswith("labhub:email:lock:v1:") for key in redis.values)

    retry_ok, retry_error, _ = _send(redis=redis, requests=requests)
    assert retry_ok is False
    assert "envio em andamento" in retry_error
    assert len(requests.calls) == 1


def test_send_email_fails_closed_without_redis(monkeypatch):
    _enable_email(monkeypatch)
    ok, error, _ = _send(redis=None)
    assert ok is False
    assert "proteção" in error


def test_send_email_rejects_invalid_recipient(monkeypatch):
    _enable_email(monkeypatch)
    ok, error, _ = _send(to="invalid")
    assert ok is False
    assert "válido" in error


def test_send_template_email_uses_hosted_resend_template(monkeypatch):
    _enable_email(monkeypatch)
    redis, requests = FakeRedis(), FakeRequests()
    ok, error, metadata = send_template_email(
        template="reservation_approved",
        to="recipient@example.com",
        variables={"USER_NAME": "Ana", "LAB_NAME": "Lab 01"},
        actor_id="user-1",
        workspace_id="workspace-1",
        requests_client=requests,
        redis_client=redis,
    )
    assert ok is True
    assert error == ""
    assert metadata["provider_id"] == "re_test_message"
    payload = requests.calls[0][1]["json"]
    assert payload["from"] == "LabHub <labhub@capybaraholding.com.br>"
    assert payload["template"]["id"] == "c8dbb2c5-15de-4687-a249-fb15a6a210bf"
    assert payload["template"]["variables"] == {"USER_NAME": "Ana", "LAB_NAME": "Lab 01"}
    assert "html" not in payload
    assert "subject" not in payload


def test_send_template_email_rejects_unknown_template(monkeypatch):
    _enable_email(monkeypatch)
    requests = FakeRequests()
    ok, error, _ = send_template_email(
        template="not-a-template", to="recipient@example.com", variables={},
        actor_id="user-1", requests_client=requests, redis_client=FakeRedis(),
    )
    assert ok is False
    assert "desconhecido" in error
    assert requests.calls == []


def test_send_email_rejects_non_labhub_sender(monkeypatch):
    _enable_email(monkeypatch)
    monkeypatch.setenv("EMAIL_FROM", "Other <other@example.com>")
    requests = FakeRequests()
    ok, error, _ = _send(requests=requests)
    assert ok is False
    assert "labhub@capybaraholding.com.br" in error
    assert requests.calls == []
