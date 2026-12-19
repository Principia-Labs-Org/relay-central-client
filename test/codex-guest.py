"""Test a packed client with two approved synthetic stores in a new Codex profile."""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

check = runpy.run_path(str(Path(__file__).with_name('codex-plugin.py')))['check']


def cli(*args):
    return json.loads(subprocess.check_output(['hellocrew', *args], text=True))


def exercise(workspace, a, b, choice):
    first, second = cli('inspect', a), cli('inspect', b)
    assert first['publication_id'] != second['publication_id']
    def install(url, store):
        return cli('add', url, store['publication_id'])['key']
    name, other = install(a, first), install(b, second)
    assert name == other == 'hellocrew' and name == install(a, first)
    assert first['store'] != second['store']

    def verify(tools, call):
        assert set(tools) == {'read_menu', 'prepare_pickup'}
        assert call('read_menu', {})[1]
        b_menu, error = call('read_menu', {'store':second['store']})
        assert not error and b_menu['publication_id'] == second['publication_id']
        menu, error = call('read_menu', {'store':first['store']})
        assert not error and dict(menu,permissions=sorted(tools)) == dict(first,permissions=sorted(first['permissions']))
        order = dict(store=menu['store'],publication_id=menu['publication_id'],revision=menu['revision'], catalog_revision=menu['catalog_revision'])
        assert call('read_menu', {'url': b})[1]
        for quantity in (1, 2):
            order['items'] = [dict(id=choice, quantity=quantity)]
            value, error = call('prepare_pickup', order)
            assert not error and value['saved'] is False and value['status'] == 'awaiting_customer'
            assert value['action_url'].startswith(menu['menu_url'] + '#basket=')
            assert call('prepare_pickup', dict(order, publication_id=second['publication_id']))[1]
            assert call('prepare_pickup', dict(order, store=second['store']))[1]
    check(workspace, name=name, guest=verify)
    check(workspace, name=name, guest=verify)
    assert cli('remove', a, first['publication_id'])['removed']

    def remaining():
        return [s['name'] for s in json.loads(subprocess.check_output(['codex', 'mcp', 'list', '--json']))]
    assert remaining() == [other]
    def only_second(tools, call):
        assert call('read_menu', {'store':first['store']})[1]
        assert call('read_menu', {'store':second['store']})[0]['publication_id']==second['publication_id']
    check(workspace, name=name, guest=only_second)
    assert cli('remove', b, second['publication_id'])['removed']
    assert remaining() == []
    print('Two tools, two isolated stores, menu and corrected pickup, Codex restart and removal passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('store_a')
    parser.add_argument('store_b')
    parser.add_argument('item_id')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as home:
        path = os.environ['PATH']
        os.environ.clear()
        os.environ.update(HOME=home, CODEX_HOME=home, PATH=path)
        exercise(home, args.store_a, args.store_b, args.item_id)
