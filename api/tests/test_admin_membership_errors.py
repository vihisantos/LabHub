import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.membership_errors import membership_rpc_failure


def test_upsert_membership_error_mapping():
    assert membership_rpc_failure('upsert', 'profile not found') == ('Usuário não encontrado', 404)
    assert membership_rpc_failure('upsert', 'workspace not found') == ('Unidade não encontrada', 404)
    assert membership_rpc_failure('upsert', 'account not active') == (
        'A conta precisa estar ativa para receber acesso', 403
    )
    assert membership_rpc_failure('upsert', 'unexpected') == (
        'Não foi possível gravar a membership', 502
    )


def test_remove_membership_error_mapping():
    assert membership_rpc_failure('remove', 'profile not found') == ('Usuário não encontrado', 404)
    assert membership_rpc_failure('remove', 'unexpected') == (
        'Não foi possível remover a membership', 502
    )


def test_set_manager_membership_error_mapping():
    assert membership_rpc_failure('set_manager', 'profile not found') == ('Membership não encontrada', 404)
    assert membership_rpc_failure('set_manager', 'membership not found') == ('Membership não encontrada', 404)
    assert membership_rpc_failure('set_manager', 'account not active') == (
        'A conta precisa estar ativa para configurar responsável', 403
    )
    for message in ('same workspace', 'must be active', 'cycle', 'itself'):
        assert membership_rpc_failure('set_manager', message) == (
            'Responsável inválido para esta unidade', 400
        )
    assert membership_rpc_failure('set_manager', 'unexpected') == (
        'Não foi possível definir o responsável', 502
    )


def test_unknown_membership_operation_fails_explicitly():
    try:
        membership_rpc_failure('unknown', '')
    except ValueError as exc:
        assert str(exc) == 'unknown membership RPC operation'
    else:
        raise AssertionError('unknown operation must fail')
