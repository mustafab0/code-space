from comparison import visual_comparison


def test_visual_comparison_keeps_each_revision_and_marks_changed_structure() -> None:
    before = 'def keep():\n    return 1\n\ndef removed():\n    return 2\n\ndef changed(x):\n    return x\n'
    after = 'def keep():\n    return 1\n\ndef added():\n    return 3\n\ndef changed(x):\n    if x:\n        return keep()\n    return 0\n'
    model = {'comparison': {'mergeBase': 'base-sha', 'head': 'head-sha', 'files': [
        {'path': 'new.py', 'oldPath': 'old.py', 'beforeSource': 'before:new.py', 'afterSource': 'new.py'},
        {'path': 'config.txt', 'oldPath': 'config.txt', 'beforeSource': 'before:config.txt', 'afterSource': 'config.txt'}]}}
    sources = {'before:new.py': {'text': before}, 'new.py': {'text': after},
               'before:config.txt': {'text': 'size=1\n'}, 'config.txt': {'text': 'size=2\n'}}
    result = visual_comparison(model, sources)
    scenes = {s['id']: s for s in result['scenes']}
    for side, revision in [('before', 'base-sha'), ('after', 'head-sha')]:
        file = scenes[result['files']['new.py'][side]]
        nodes = {n['name']: n for n in file['nodes']}
        assert nodes['keep']['comparisonStatus'] == 'unchanged'
        assert nodes['changed']['comparisonStatus'] == 'changed'
        assert nodes['added']['comparisonStatus'] == ('absent' if side == 'before' else 'added')
        assert nodes['removed']['comparisonStatus'] == ('removed' if side == 'before' else 'absent')
        chart = scenes[nodes['changed']['inside']]
        assert chart['source']['ref'] == revision
        assert chart['source']['displayPath'] == ('old.py' if side == 'before' else 'new.py')
        for node in chart['nodes']:
            assert node['source']['ref'] == revision
            assert node['source']['path'] in sources
        if side == 'after':
            assert any(n['category'] == 'decision' and n['comparisonStatus'] == 'added' for n in chart['nodes'])
            assert any(n.get('inside') == nodes['keep']['inside'] for n in chart['nodes'])
    for scene in result['scenes']:
        ids = {n['id'] for n in scene['nodes']}
        assert all(e['from'] in ids and e['to'] in ids for e in scene['edges'])
        assert all(n['inside'] in scenes for n in scene['nodes'] if n.get('inside'))
    assert any(n['comparisonStatus'] == 'removed' for n in scenes['compare:before:sections:config.txt']['nodes'])
