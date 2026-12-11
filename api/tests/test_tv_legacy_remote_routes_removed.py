"""Regressões para garantir a remoção dos fluxos remotos antigos da TV."""
from pathlib import Path

from _api_loader import load_api

ROOT = Path(__file__).resolve().parents[2]
appmod = load_api()


def test_rotas_de_ativacao_remota_e_auto_advance_nao_estao_registradas():
    paths = {rule.rule for rule in appmod.app.url_map.iter_rules()}
    removed = {
        "/api/tv/activation/create",
        "/api/tv/activation/redeem",
        "/api/tv/devices/provision",
        "/api/tv/devices",
        "/api/tv/station/auto-advance",
        "/api/tv/station/auto-advance/backstop",
        "/api/tv/station/report-failure",
        "/api/tv/youtube/fetch",
        "/api/tv/youtube/search",
        "/api/tv/calendar/extract",
        "/api/tv/source/fetch",
        "/api/tv/youtube/live",
        "/api/tv/cloudinary/delete",
    }
    assert paths.isdisjoint(removed)


def test_contrato_de_chamados_tv_e_preservado():
    paths = {rule.rule for rule in appmod.app.url_map.iter_rules()}
    assert "/api/tv/chamados/display" in paths


def test_desktop_continua_com_boot_usb_local():
    desktop = (ROOT / "src/tv-desktop/DesktopApp.tsx").read_text(encoding="utf-8")
    assert "UsbAuthScreen" in desktop
    assert "isLocalUsbAuthValid" in desktop
    assert "SetupFlow" not in desktop


def test_helper_compartilhado_de_chamados_permanece():
    api_base = (ROOT / "src/apps/tv/utils/apiBase.ts").read_text(encoding="utf-8")
    chamados = (ROOT / "src/apps/chamados-dashboard/hooks/useChamadosDisplay.ts").read_text(encoding="utf-8")
    assert "export function tvApi" in api_base
    assert "tvApi('/api/tv/chamados/display')" in chamados
