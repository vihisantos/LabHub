import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_errors import app_data_purge_error_response


def test_app_data_purge_error_maps_backup_too_large():
    payload, status = app_data_purge_error_response('APP_DATA_BACKUP_TOO_LARGE')
    assert status == 413
    assert payload == {
        'error': (
            'O volume de dados excede o limite seguro de backup. '
            'Nada foi removido. Solicite limpeza administrativa específica.'
        ),
        'code': 'backup_too_large',
    }


def test_app_data_purge_error_maps_workspace_not_found():
    payload, status = app_data_purge_error_response('WORKSPACE_NOT_FOUND')
    assert status == 404
    assert payload == {'error': 'Workspace não encontrado'}


def test_app_data_purge_error_uses_safe_fallback_for_unknown_errors():
    payload, status = app_data_purge_error_response('unexpected database detail')
    assert status == 500
    assert payload == {
        'error': 'Não foi possível concluir a limpeza. Nenhum dado foi removido.'
    }


def test_app_data_purge_error_preserves_backup_error_precedence():
    payload, status = app_data_purge_error_response(
        'WORKSPACE_NOT_FOUND APP_DATA_BACKUP_TOO_LARGE'
    )
    assert status == 413
    assert payload['code'] == 'backup_too_large'
