"""Stable reservation identity derived from the current spreadsheet fields."""

import hashlib


def reservation_key(data, labs, horario, responsavel, email, reserva_feita_por,
                    horario_inicio=None, horario_fim=None):
    """Return the legacy deterministic MD5 key for a reservation.

    Identity remains date + normalized labs + normalized time + responsible
    person + email + submitter. Campus scoping remains in the database.
    """
    if horario_inicio is not None and horario_fim is not None:
        horario_norm = f"{horario_inicio}-{horario_fim}"
    else:
        horario_norm = str(horario or '').strip()
    labs_norm = ','.join(sorted({str(l).strip() for l in (labs or []) if l}))
    seed = '|'.join([
        data.isoformat() if hasattr(data, 'isoformat') else str(data or ''),
        labs_norm,
        horario_norm,
        str(responsavel or '').strip(),
        str(email or '').strip(),
        str(reserva_feita_por or '').strip(),
    ])
    return hashlib.md5(seed.encode('utf-8')).hexdigest()
