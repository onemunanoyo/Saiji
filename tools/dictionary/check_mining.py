"""Synthetic smoke test for the optional Sudachi development environment."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

with tempfile.TemporaryDirectory() as work:
    rows = [dict(seeds=['配信するな'], sha='fixture'),
            [0, 'youtube', '配信するなら！配信するなら'],
            [1, 'youtube', '配信するなら！配信するなら'],
            [2, 'youtube', '配信するな'],
            [3, 'youtube', '配信するな' + 'あ'*1024]]
    subprocess.run([sys.executable, Path(__file__).with_name('mine.py'), work],
                   input=''.join(json.dumps(r)+'\n' for r in rows), text=True, check=True)
    result = json.loads((Path(work)/'patterns.json').read_text(encoding='utf-8'))
    assert result['skipped'] == 1
    assert result['hits'] == [['youtube', '配信するな', 3]]
    grams = next(r['top'] for r in result['results'] if r['feature']=='suffix2@1')
    assert grams == [['なら', 2, 2, 1]]
    assert any(r['feature']=='morph' for r in result['results'])
