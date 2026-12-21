"""Re-read every "field default" entry of config_table.LEAVES from the field's
declaration in SGLang's arg_groups/fields and compare. Also list which leaves
the last trace run actually read.

Run: python3 audit_config.py
"""

import ast
import json
import os
import re

from config_table import LEAVES

HERE = os.path.dirname(os.path.abspath(__file__))
SRT = os.path.join(HERE, "..", "..", "3d", "projects", "sglang", ".src", "python", "sglang", "srt")
bad = 0
for ns, leaf, value, source in LEAVES:
    if not source.startswith("field default"):
        print(f"  by hand   {ns}.{leaf} = {value!r}  ({source})")
        continue
    path, line = re.search(r"(arg_groups/fields/\w+\.py):(\d+)", source).groups()
    lines = open(os.path.join(SRT, path)).read().split("\n")
    i = int(line) - 1
    assert re.match(rf"\s+{leaf}: ", lines[i]), (ns, leaf, lines[i])
    depth, j = 0, i
    while True:
        seg = re.sub(r'"(?:[^"\\]|\\.)*"', '""', lines[j])
        depth += seg.count("[") + seg.count("(") - seg.count("]") - seg.count(")")
        if depth <= 0:
            break
        j += 1
    declared = ast.literal_eval(re.search(r"\]\s*=\s*(.+?)\s*$", lines[j]).group(1))
    ok = declared == value and type(declared) is type(value)
    bad += not ok
    print(f"  {'ok  ' if ok else 'DIFF'}      {ns}.{leaf} = {value!r}  ({path}:{line}, declared {declared!r})")
reads = set()
for tr in json.load(open(os.path.join(HERE, "traces.json"))).values():
    reads |= set(tr["outcome"]["config_reads"])
listed = {f"{ns}.{leaf}" for ns, leaf, _, _ in LEAVES}
print("listed but never read:", sorted(listed - reads) or "none")
print("read:", len(reads), "leaves;", "all declared defaults agree" if not bad else f"{bad} DIFFER")
