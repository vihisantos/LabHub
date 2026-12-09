"""Pure Cloudinary image URL parsing and photo input validation."""

_IMAGE_EXTENSIONS = (
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.pdf',
    '.heic', '.heif', '.avif', '.bmp', '.tif', '.tiff', '.ico',
)


def cloudinary_public_id(image_url: str, cloud_name: str) -> str | None:
    """Extract a Cloudinary public_id from its canonical image upload URL.

    Uses string operations only; no regex is applied to user-controlled URLs.
    """
    prefix = f'https://res.cloudinary.com/{cloud_name}/image/upload/'
    if not cloud_name or not isinstance(image_url, str) or not image_url.startswith(prefix):
        return None
    raw = image_url[len(prefix):]
    slash = raw.find('/')
    if raw[:1] == 'v' and slash > 0 and raw[1:slash].isdigit():
        raw = raw[slash + 1:]
    raw = raw.split('?', 1)[0].split('#', 1)[0]
    for ext in _IMAGE_EXTENSIONS:
        if raw.lower().endswith(ext):
            raw = raw[:-len(ext)]
            break
    return raw or None


def is_valid_photo(value: str, cloud_name: str) -> bool:
    """Accept the existing data-image fallback or a URL from this Cloudinary account."""
    value = (value or '').strip()
    if not value:
        return True
    if value.startswith('data:image/'):
        return True
    prefix = f'https://res.cloudinary.com/{cloud_name}/image/upload/'
    return bool(cloud_name and value.startswith(prefix))
