import time
from functools import wraps
import json
import hmac
from flask import Flask, jsonify, request, g
from openpyxl import load_workbook
from datetime import date, timedelta, datetime, timezone, time as datetime_time
from flask_cors import CORS
import os
import sys
import logging
import requests
import re
import hashlib
import secrets
import uuid
import ipaddress
import socket
import tempfile
from zoneinfo import ZoneInfo
from urllib.parse import quote, urlparse, urljoin
from io import BytesIO
from dotenv import load_dotenv
from pywebpush import webpush, WebPushException

# Authorization layer
sys.path.insert(0, os.path.dirname(__file__))
from auth import (
    require_auth,
    require_workspace,
    require_module as require_module_auth,
    require_cron,
    require_admin,
    _verify_jwt,
    _get_token_from_request,
    _get_user_profile,
    _get_user_workspace_ids,
    _get_workspace,
    _user_in_workspace,
    _is_module_enabled,
    _SUPABASE_SERVICE_KEY as _AUTH_SERVICE_KEY,
)
from rbac import require_action as require_action_rbac
from upstash_redis import create_redis_client
from notification_tick import periodic_producers_enabled
from spreadsheet_time import parse_horario_inicio, parse_horario_fim
from reservation_identity import reservation_key as _reservation_key
from reservalab_serialization import DateEncoder, excel_time_to_text as _excel_time_to_text
from spreadsheet_policies import (
    safe_url_for_log as _safe_url_for_log,
    is_spreadsheet_link_access_error as _is_spreadsheet_link_access_error,
    is_spreadsheet_login_response as _is_spreadsheet_login_response,
    spreadsheet_status_key as _spreadsheet_status_key,
    spreadsheet_alert_key as _spreadsheet_alert_key,
)

# Detecta caminho correto quando rodando de exe
if getattr(sys, 'frozen', False):
    BASE_DIR = os.path.dirname(sys.executable)
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Carrega .env do diretório do exe
env_path = os.path.join(BASE_DIR, '.env')
if os.path.exists(env_path):
    load_dotenv(env_path)
else:
    load_dotenv()

def get_now_sp():
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo('America/Sao_Paulo'))
    except Exception:
        from datetime import timezone