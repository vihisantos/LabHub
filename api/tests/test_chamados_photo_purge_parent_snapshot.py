import pytest

from modules.chamados.photo_purge_parent_snapshot import merge_photo_event_parent_snapshot


def test_merges_valid_event_parent_into_snapshot():
    by_id = {}
    parent = {'id': 'ticket-1', 'workspace_id': 'workspace-1'}
    merge_photo_event_parent_snapshot(by_id, {'ticket_id': 'ticket-1', 'parent': parent})
    assert by_id == {'ticket-1': parent}


def test_accepts_matching_parent_already_in_snapshot():
    parent = {'id': 'ticket-1', 'workspace_id': 'workspace-1'}
    by_id = {'ticket-1': dict(parent)}
    merge_photo_event_parent_snapshot(by_id, {'ticket_id': 'ticket-1', 'parent': parent})
    assert by_id == {'ticket-1': parent}


@pytest.mark.parametrize('event', [
    {'ticket_id': 'ticket-1', 'parent': None},
    {'ticket_id': '', 'parent': {'id': ''}},
    {'ticket_id': 'ticket-1', 'parent': {'id': 'ticket-2'}},
])
def test_rejects_missing_or_mismatched_parent(event):
    with pytest.raises(RuntimeError, match='photo event parent unavailable'):
        merge_photo_event_parent_snapshot({}, event)


def test_rejects_parent_changed_between_ticket_and_event_reads():
    by_id = {'ticket-1': {'id': 'ticket-1', 'workspace_id': 'workspace-old'}}
    event = {'ticket_id': 'ticket-1', 'parent': {'id': 'ticket-1', 'workspace_id': 'workspace-new'}}
    with pytest.raises(RuntimeError, match='photo reference changed during scan'):
        merge_photo_event_parent_snapshot(by_id, event)
