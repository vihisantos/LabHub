from pathlib import Path
import hashlib
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.core.cloudinary_destroy import build_cloudinary_destroy_signature


def test_builds_exact_cloudinary_destroy_fields_and_signature():
    fields, signature = build_cloudinary_destroy_signature(
        "chamados/photo_123", "secret-value", 1700000000
    )
    assert fields == {
        "public_id": "chamados/photo_123",
        "invalidate": "true",
        "timestamp": "1700000000",
    }
    signed = "invalidate=true&public_id=chamados/photo_123&timestamp=1700000000"
    assert signature == hashlib.sha256((signed + "secret-value").encode()).hexdigest()


def test_signature_changes_when_timestamp_changes():
    first = build_cloudinary_destroy_signature("chamados/photo", "secret", 100)
    second = build_cloudinary_destroy_signature("chamados/photo", "secret", 101)
    assert first[0]["timestamp"] != second[0]["timestamp"]
    assert first[1] != second[1]


def test_signature_changes_when_secret_changes():
    first = build_cloudinary_destroy_signature("chamados/photo", "secret-a", 100)
    second = build_cloudinary_destroy_signature("chamados/photo", "secret-b", 100)
    assert first[0] == second[0]
    assert first[1] != second[1]
