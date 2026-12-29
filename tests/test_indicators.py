"""GET /api/config carries the UDAs' indicators, per value and per attribute: TW.indicators shows them on lines."""
import os
from pathlib import Path


def test_config_has_uda_indicators(client):
    rc = Path(os.environ['TASKRC'])
    before = rc.read_text()
    get = lambda: client.get('/api/config').get_json()['indicators']
    try:
        assert 'user' not in get()
        rc.write_text(before + '\nuda.user.type=string\nuda.user.indicator=👤\nuda.user.djp.indicator=🦫\n'
                      'uda.user.j.doe.indicator=🦊\nuda.group.type=string\nuda.group.dev.indicator=🛠\n'
                      'uda.empty.indicator=\n')
        got = get()
        assert got['user'] == {'': '👤', 'djp': '🦫', 'j.doe': '🦊'}
        assert got['group'] == {'dev': '🛠'}
        assert 'empty' not in got
    finally:
        rc.write_text(before)


def test_config_has_tag_indicators(client):
    rc = Path(os.environ['TASKRC'])
    before = rc.read_text()
    get = lambda: client.get('/api/config').get_json()
    try:
        assert get()['tag_indicators'] == {}      # tag.indicator=+ is every tag's, not a tag's
        rc.write_text(before + '\ntag.car.indicator=🚗\ntag.a.b.indicator=🅰\ntag.empty.indicator=\n'
                      'color.tag.car.indicator=red\n')
        got = get()
        assert got['tag_indicators'] == {'car': '🚗', 'a.b': '🅰'}
        assert 'car' not in got['indicators']
    finally:
        rc.write_text(before)
