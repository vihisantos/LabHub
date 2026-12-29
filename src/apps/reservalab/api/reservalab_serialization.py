"""Pure JSON serialization helpers for native Excel values."""

import json
from datetime import date, datetime, time as datetime_time


def excel_time_to_text(value):
    """Normalize native openpyxl time values without dropping supplied seconds."""
    if value.second or value.microsecond:
        return value.isoformat()
    return value.isoformat(timespec='minutes')


class DateEncoder(json.JSONEncoder):
    """Serialize native date and time values from Excel cells."""
    def default(self, obj):
        if isinstance(obj, datetime_time):
            return excel_time_to_text(obj)
        if isinstance(obj, (date, datetime)):
            return obj.strftime('%d/%m/%Y')
        return super().default(obj)
