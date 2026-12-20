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


def estimates(workspace, a, b, pickup):
    from urllib.parse import unquote
    first, second, menu = [cli('inspect', url) for url in (a,b,pickup)]
    assert first['name'] == second['name'] and first['address'] != second['address']
    assert first['publication_id'] != second['publication_id']
    for location in (first,second,first):
        assert cli('add',location['url'],location['publication_id'])['permissions'] == ['draft_estimate']
    def draft(location):
        return dict(store=location['store'],address=location['address'],
                    publication_id=location['publication_id'],draft='Paint two doors & a wall?')
    def verify(tools,call):
        assert set(tools) == {'draft_estimate'}
        for location in (first,second):
            args = draft(location)
            result, error = call('draft_estimate',args)
            assert not error and result['saved'] is False and result['status']=='draft'
            assert result['action_url'].startswith(location['url']+'#draft=')
            assert unquote(result['action_url'].split('#draft=')[1].split('.',1)[1])==args['draft']
        for change in (dict(send=True),dict(store=second['store']),dict(address=second['address'])):
            assert call('draft_estimate',draft(first)|change)[1]
    check(workspace,name='hellocrew',guest=verify)
    check(workspace,name='hellocrew',guest=verify)
    assert cli('remove',a,first['publication_id'])['removed']
    cli('add',pickup,menu['publication_id'])
    def mixed(tools,call):
        assert set(tools) == {'draft_estimate','read_menu','prepare_pickup'}
        assert call('draft_estimate',draft(first))[1]
        assert call('read_menu',dict(store=second['store']))[1]
        assert call('draft_estimate',draft(second)|dict(store=menu['store']))[1]
        assert not call('draft_estimate',draft(second))[1]
        assert not call('read_menu',dict(store=menu['store']))[1]
    check(workspace,name='hellocrew',guest=mixed)
    assert cli('remove',b,second['publication_id'])['removed']
    assert cli('remove',pickup,menu['publication_id'])['removed']
    assert not json.loads(subprocess.check_output(['codex','mcp','list','--json']))
    print('Same-name estimate locations, mixed pickup, restart, isolation and removal passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('store_a')
    parser.add_argument('store_b')
    parser.add_argument('item_or_pickup', help='Pickup item ID, or pickup URL with --estimates')
    parser.add_argument('--estimates', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as home:
        path = os.environ['PATH']
        os.environ.clear()
        os.environ.update(HOME=home, CODEX_HOME=home, PATH=path)
        run = estimates if args.estimates else exercise
        run(home, args.store_a, args.store_b, args.item_or_pickup)
