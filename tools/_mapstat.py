import re, collections

sym_re = re.compile(r'^\s+(\d{4}):([0-9a-fA-F]{8})\s+\S+\s+([0-9a-fA-F]{16})\s+(.+)$')
entries = []
with open(r'D:\MyWords\VibeCoding\DuckCommander\owl.map', encoding='ascii', errors='replace') as f:
    for ln in f:
        m = sym_re.match(ln)
        if not m:
            continue
        sec = int(m.group(1), 16)
        rva = int(m.group(3), 16)
        entries.append((rva, m.group(4).strip(), sec))

entries.sort()
seen = {}
for rva, obj, sec in entries:
    seen.setdefault(rva, (obj, sec))
rv = sorted(seen.items())

BASE = 0x140000000
# from map header: sec1 .text ends ~RVA 0x153C000; sec2 (.rdata/.xdata) RVA 0x1540000+
CODE_LO, CODE_HI = BASE + 0x1000, BASE + 0x1540000


def crate_of(obj):
    o = obj.replace('f   ', 'f ').strip()
    o = o.split()[-1]
    o = o.replace('\\', '/').split('/')[-1]
    o = re.sub(r'\.o$|\.obj$|\.lib$', '', o)
    parts = o.split('.')
    # objects named like OwlCommander.<crate>.<crate>.<hash>-cgu.N.rcgu
    if len(parts) >= 3 and parts[0] == 'OwlCommander':
        return parts[1]
    if len(parts) >= 2 and parts[0] == 'OwlCommander':
        return 'OwlCommander(app)'
    return parts[0]


tot_code = collections.Counter()
tot_data = collections.Counter()
for i in range(len(rv) - 1):
    rva, (obj, sec) = rv[i]
    size = rv[i + 1][0] - rva
    if size <= 0 or size > 30 * 1024 * 1024:
        continue
    crate = crate_of(obj)
    if CODE_LO <= rva < CODE_HI:
        tot_code[crate] += size
    else:
        tot_data[crate] += size

print('=== .text per crate (top 30) ===  total attributed %.1fMB' % (sum(tot_code.values()) / 1e6))
for k, v in tot_code.most_common(30):
    print('%7.2fMB  %s' % (v / 1e6, k))
print()
print('=== data sections per crate (top 25) ===  total %.1fMB' % (sum(tot_data.values()) / 1e6))
for k, v in tot_data.most_common(25):
    print('%7.2fMB  %s' % (v / 1e6, k))
