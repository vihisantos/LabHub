"""Application factory for the shared LabHub API.

The factory owns Flask construction and cross-cutting app configuration.
Business modules may consume the resulting application, but must not own it.
"""
from __future__ import annotations

from typing import Any, Mapping

from flask import Flask
from flask_cors import CORS


def create_app(import_name: str, config: Mapping[str, Any] | None = None) -> Flask:
    """Create the shared Flask application with platform-wide defaults.

    The import name is supplied by the legacy entrypoint for this first
    migration step so Flask keeps the same root-path resolution it had before.
    Optional configuration is applied before extensions are initialized.
    """
    app = Flask(import_name)

    if config:
        app.config.update(config)

    # Preserve the existing API-wide CORS behavior during the extraction.
    CORS(app)
    return app
