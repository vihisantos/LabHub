import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from modules.admin.app_data_actor import app_data_actor_name


def test_app_data_actor_name_prefers_name():
    assert app_data_actor_name({'name': 'Técnico', 'email': 'ti@example.com'}) == 'Técnico'


def test_app_data_actor_name_falls_back_to_email():
    assert app_data_actor_name({'email': 'ti@example.com'}) == 'ti@example.com'


def test_app_data_actor_name_uses_empty_string_when_missing():
    assert app_data_actor_name({}) == ''
    assert app_data_actor_name(None) == ''
