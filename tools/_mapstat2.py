#!/usr/bin/env python3
"""Module-level .text attribution. Sequential v0/legacy mangle path decoder."""
import re, sys, collections

PATH = sys.argv[1] if len(sys.argv) > 1 else "owl.map"
line_re = re.compile(r"^ (000[0-9a-f]):([0-9a-fA-F]{8})\s+(\S+)\s+([0-9a-fA-F]{16}) (.{1,30}?)\s{2,}(.*)$")
hash_re = re.compile(r"-[0-9a-f]{16}$")
dis_re = re.compile(r"C[sb][0-9A-Za-z]{11,14}_")

def path_segs(name):
    """crate-name segs after disambiguator; returns [] if can't parse."""
    name = name.split(".llvm.")[0]
    if name.startswith("_ZN"):
        i = 3
    else:
        m = dis_re.search(name)
        if not m:
            return []
        i = m.end()
    out = []
    while i < len(name):
        c = name[i]
        if c.isdigit():
            j = i
            while j < len(name) and name[j].isdigit():
                j += 1
            n = int(name[i:j])
            seg = name[j:j + n]
            if len(seg) == n and seg and seg[0].isalpha() or (seg and seg[0] == "_"):
                if not seg or seg[0].isdigit():
                    return out
                out.append(seg)
                i = j + n
                continue
            i = j
        else:
            i += 1
    return out

def crate_of(obj):
    p = obj.split(".")
    raw = p[1] if len(p) > 1 else p[0]
    return hash_re.sub("", raw)

syms = []
with open(PATH, encoding="utf-8", errors="replace") as f:
    inp = False
    for line in f:
        if "  Address         Publics by Value" in line:
            inp = True
        if inp:
            m = line_re.match(line)
            if m and m.group(1) == "0001":
                syms.append((int(m.group(4), 16), m.group(3), m.group(6).strip()))

syms.sort()
buckets = collections.defaultdict(collections.Counter)
for i, (va, name, obj) in enumerate(syms):
    end = syms[i + 1][0] if i + 1 < len(syms) else va
    size = end - va
    if size <= 0 or size > 0x400000 or not name.startswith(("_ZN", "_R")):
        continue
    p1 = obj.split(".")[1] if len(obj.split(".")) > 1 else ""
    own = obj.startswith("OwlCommander.") and "-" not in p1
    segs = path_segs(name)
    crate = "OwlCommander" if own else crate_of(obj)
    if own:
        mod = segs[1] if len(segs) > 1 else (segs[0] if segs else "?")
    else:
        # find this crate's name in segs; module = next seg
        mod = "?"
        for j, s in enumerate(segs):
            if s == crate or s.replace("_", "") == crate.replace("_", ""):
                mod = segs[j + 1] if j + 1 < len(segs) else s
                break
        else:
            if segs:
                mod = segs[0]
    buckets[crate][mod] += size

for key in ["OwlCommander", "gpui_component", "gpui_base", "gpui"]:
    mods = buckets.get(key, {})
    print(f"\n=== {key}  total {sum(mods.values())/1e6:.2f}MB ===")
    for m, s in mods.most_common(25):
        print(f"  {s/1e6:6.2f}MB  {m}")
print("\n=== crate totals ===")
for c, mods in sorted(buckets.items(), key=lambda kv: -sum(kv[1].values()))[:30]:
    print(f"  {sum(mods.values())/1e6:6.2f}MB  {c}")
