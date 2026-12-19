import sys
from pathlib import Path

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from modules.admin.membership import membership_rpc_error_message


class FakeResponse:
    def __init__(self, payload=None, error=None):
        self.payload = payload
        self.error = error

    def json(self):
        if self.error:
            raise self.error
        return self.payload


def test_membership_rpc_error_message_reads_message():
    assert membership_rpc_error_message(FakeResponse({"message": "profile not found"})) == "profile not found"


def test_membership_rpc_error_message_handles_missing_or_empty_message():
    assert membership_rpc_error_message(FakeResponse({})) == ""
    assert membership_rpc_error_message(FakeResponse({"message": ""})) == ""
    assert membership_rpc_error_message(FakeResponse(None)) == ""


def test_membership_rpc_error_message_fails_closed_for_invalid_payload():
    assert membership_rpc_error_message(FakeResponse(["unexpected"])) == ""
    assert membership_rpc_error_message(FakeResponse(error=ValueError("invalid json"))) == ""
