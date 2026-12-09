"""Compatibilidade temporária: mantém imports legados apontando ao core compartilhado."""
from pathlib import Path
import sys

_API_DIR = str(Path(__file__).resolve().parents[4] / "api")
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)

from core.security import auth as _implementation

# Preserva identidade do módulo para monkeypatches e imports antigos.
sys.modules[__name__] = _implementation
