"""Shared Flask runtime owned by the central LabHub API Core.

The import name stays app to preserve the legacy Flask root-path behavior
while route registration is being extracted incrementally from ReservaLab.
"""
from __future__ import annotations

from api.core.application import create_app


# Keep the historical import name until route registration is fully extracted.
app = create_app("app")
