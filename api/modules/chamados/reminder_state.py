"""Validação pura do estado e da geração dos lembretes de Chamados."""


def valid_reminder_count(value, max_count: int) -> bool:
    """Aceita apenas int não-booleano dentro do limite configurado."""
    if isinstance(value, bool) or not isinstance(value, int):
        return False
    return 0 <= value <= max_count


def valid_reminder_generation(value, max_generation: int) -> bool:
    """Aceita inteiros ou floats integrais finitos dentro do limite configurado."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if value != value:  # NaN
        return False
    if isinstance(value, float) and not value.is_integer():
        return False
    return 0 <= value <= max_generation


def valid_reminder_state_shape(
    state, *, max_count: int, max_generation: int,
) -> bool:
    """Valida o formato conhecido, inclusive a regra de migração da geração."""
    if not isinstance(state, dict):
        return False

    known = False
    if 'reminder_count' in state:
        if not valid_reminder_count(state['reminder_count'], max_count):
            return False
        known = True
    for field in ('cycle_id', 'last_reminder_at', 'last_known_status'):
        if field in state:
            if not isinstance(state[field], str):
                return False
            known = True
    if not known:
        return False

    if 'transition_generation' in state:
        if not valid_reminder_generation(state['transition_generation'], max_generation):
            return False
    elif 'legacy_generation_migrated' in state:
        return False
    return True


def reminder_transition_generation(state: dict | None, *, max_generation: int) -> int:
    """Resolve geração legada como zero; corrupção presente falha fechada."""
    if not isinstance(state, dict):
        raise ValueError('estado inválido para leitura de geração')
    if 'transition_generation' not in state:
        if 'legacy_generation_migrated' in state:
            raise ValueError('geração ausente após migração legada')
        return 0
    value = state['transition_generation']
    if not valid_reminder_generation(value, max_generation):
        raise ValueError('geração de transição inválida')
    return int(value)
