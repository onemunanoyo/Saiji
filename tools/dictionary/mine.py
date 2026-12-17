"""Local linguistic exploration. Never ship the tokenizer or mined fragments."""
from collections import Counter, defaultdict
from importlib.metadata import version
import json
from pathlib import Path
import sys

from sudachipy import Dictionary, SplitMode

tokenize = Dictionary().tokenizer().tokenize
config = json.loads(sys.stdin.readline())
groups = defaultdict(Counter)
coverage = defaultdict(Counter)
totals = Counter()
skipped = 0
for line in sys.stdin:
    stream, platform, text = json.loads(line)
    if len(text) > 1024:
        skipped += 1
        continue
    tokens = tokenize(text, SplitMode.A)
    # Keep surface forms. Japanese negative endings can occupy separate tokens.
    for seed in config['seeds']:
        start = text.find(seed)
        if start < 0:
            continue
        end = start + len(seed)
        i = next((j for j, token in enumerate(tokens) if token.end() >= end), None)
        if i is None:
            continue
        forms = [token.surface() for token in tokens]
        token = tokens[i]
        features = {
            'left': text[max(0, start-3):start] or '<start>',
            'right': text[end:end+3] or '<end>',
            'pos': '/'.join(token.part_of_speech()[::5]),
            'morph': '|'.join(forms[max(0, i-1):i+3]),
        }
        totals[platform, seed] += 1
        for n in (2, 3, 4):
            for j in range(max(0, end-n), min(end, len(text)-n+1)):
                features['suffix'+str(n)+'@'+str(end-j)] = text[j:j+n]
        for kind, value in features.items():
            key = (platform, seed, kind)
            groups[key][value] += 1
            coverage[key, value][stream] += 1

results = []
for key, counts in sorted(groups.items()):
    platform, seed, kind = key
    top = []
    for value, count in counts.most_common():
        streams = coverage[key, value]
        if len(streams) >= 2:
            top.append([value, count, len(streams), max(streams.values())])
        if len(top) == 20:
            break
    if top:
        results.append(dict(platform=platform, seed=seed, feature=kind, top=top))
config.update(versions={pkg:version(pkg) for pkg in ('sudachipy','sudachidict_core')},
              skipped=skipped, hits=[[p,s,n] for (p,s),n in totals.items()], results=results)
with (Path(sys.argv[1])/'patterns.json').open('x', encoding='utf-8') as out:
    json.dump(config, out, ensure_ascii=False)
