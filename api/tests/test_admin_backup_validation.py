from pathlib import Path
import sys

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

from modules.admin.backup_validation import is_valid_workspace_backup_data


def test_accepts_non_empty_dictionary():
    assert is_valid_workspace_backup_data({"id": "workspace-1"}) is True


def test_rejects_empty_dictionary_and_non_dictionary_values():
    for value in ({}, None, "", [], "workspace", 1):
        assert is_valid_workspace_backup_data(value) is False
