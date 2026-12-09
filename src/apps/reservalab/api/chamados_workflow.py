"""Ponte de compatibilidade para o workflow de Chamados.

A implementação canônica vive em api/modules/chamados/workflow.py.
Este caminho antigo permanece para scripts, testes e integrações legadas.
"""
import sys
from pathlib import Path

_API_ROOT = Path(__file__).resolve().parents[4] / "api"
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from modules.chamados import workflow as _implementation  # noqa: E402

# Preserva identidade do módulo e monkeypatches nos consumidores antigos.
sys.modules[__name__] = _implementation
