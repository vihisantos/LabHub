"""Carrega `api/app.py` UMA vez por sessão pytest (mesma chave compartilhada).

`api/app.py` NÃO cria um Flask app próprio: ele importa o `app` singleton do
módulo legado do ReservaLab (`from app import app`, issue #413). Re-executar o
arquivo com `importlib` sob outro nome de módulo re-registraria as rotas no
MESMO objeto Flask e levantaria
`AssertionError: View function mapping is overwriting an existing endpoint
function` durante a coleta do pytest.

A chave `root_api` é a mesma usada pela fixture session-scoped de
`test_tv_source.py`: o módulo passa a existir uma única vez na sessão,
independentemente da ordem de coleta dos arquivos de teste.
"""
import importlib.util
import sys
from pathlib import Path

API_FILE = Path(__file__).resolve().parents[1] / "app.py"


def load_api():
    """Retorna o módulo de `api/app.py`, executando-o no máximo uma vez."""
    key = "root_api"
    mod = sys.modules.get(key)
    if mod is not None:
        return mod
    spec = importlib.util.spec_from_file_location(key, API_FILE)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[key] = mod
    spec.loader.exec_module(mod)
    return mod


RESERVALAB_API_FILE = (
    Path(__file__).resolve().parents[2]
    / "src"
    / "apps"
    / "reservalab"
    / "api"
    / "app.py"
)


def load_reservalab_module():
    """Return the one session-wide legacy module without re-registering routes.

    The Core runtime owns a single Flask instance. Test modules must not execute
    the legacy entrypoint under different importlib names after that app has
    handled a request, because each execution registers the same routes again.
    """
    target = RESERVALAB_API_FILE.resolve()

    for module in tuple(sys.modules.values()):
        module_file = getattr(module, "__file__", None)
        if not module_file or getattr(module, "app", None) is None:
            continue
        try:
            if Path(module_file).resolve() == target:
                sys.modules.setdefault("app", module)
                return module
        except (OSError, RuntimeError, TypeError):
            continue

    # First load uses the historical import name expected by api/app.py.
    existing = sys.modules.get("app")
    existing_file = getattr(existing, "__file__", None)
    if existing_file:
        try:
            if Path(existing_file).resolve() == target:
                return existing
        except (OSError, RuntimeError, TypeError):
            pass

    spec = importlib.util.spec_from_file_location("app", target)
    if spec is None or spec.loader is None:
        raise ImportError(f"Não foi possível carregar o módulo legado: {target}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["app"] = module
    spec.loader.exec_module(module)
    return module
