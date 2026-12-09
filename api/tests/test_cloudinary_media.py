from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.core.cloudinary_media import cloudinary_public_id, is_valid_photo


def test_extracts_public_id_with_version_extension_query_and_fragment():
    url = (
        "https://res.cloudinary.com/labhub/image/upload/v1700000000/"
        "chamados/photos/ticket-123.JPG?foo=bar#preview"
    )
    assert cloudinary_public_id(url, "labhub") == "chamados/photos/ticket-123"


def test_extracts_public_id_without_version_or_extension():
    url = "https://res.cloudinary.com/labhub/image/upload/chamados/photo"
    assert cloudinary_public_id(url, "labhub") == "chamados/photo"


def test_rejects_noncanonical_or_other_account_urls():
    assert cloudinary_public_id("https://example.com/image.jpg", "labhub") is None
    assert cloudinary_public_id(
        "https://res.cloudinary.com/other/image/upload/chamados/photo.jpg", "labhub"
    ) is None
    assert cloudinary_public_id(
        "https://res.cloudinary.com/labhub/image/upload/photo.jpg", ""
    ) is None
    assert cloudinary_public_id(None, "labhub") is None


def test_empty_or_non_image_upload_path_has_no_public_id():
    assert cloudinary_public_id(
        "https://res.cloudinary.com/labhub/image/upload/", "labhub"
    ) is None


def test_accepts_existing_empty_data_image_and_cloudinary_photo_inputs():
    assert is_valid_photo("", "labhub") is True
    assert is_valid_photo("   ", "labhub") is True
    assert is_valid_photo("data:image/png;base64,AAAA", "labhub") is True
    assert is_valid_photo(
        "https://res.cloudinary.com/labhub/image/upload/chamados/photo.jpg", "labhub"
    ) is True


def test_rejects_arbitrary_or_other_account_photo_urls():
    assert is_valid_photo("https://example.com/photo.jpg", "labhub") is False
    assert is_valid_photo(
        "https://res.cloudinary.com/other/image/upload/photo.jpg", "labhub"
    ) is False
    assert is_valid_photo(
        "https://res.cloudinary.com/labhub/image/upload/photo.jpg", ""
    ) is False
