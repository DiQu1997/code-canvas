"""LayerFS 的内容算法，照源码用 Python 重写（不编译、不运行仓库的代码）。

出处（提交 59a99a4863，core/crates/layerfs-content/src/）：
  object/id.rs            ObjectId = BLAKE3("layerfs/object/v2\\0" || canonical)
  object/codec.rs         envelope: "LFSO" | 1 | u32 BE payload_len | u32 BE value_len | value
  file/cdc.rs             FastCDC：两字节滚动 GEAR，8 KiB / 16 KiB / 32 KiB，四个掩码；GEAR 表直接从源码文本里读
  file/mapping/codec.rs   chunk / extent leaf / file state 的编码
  file/construction/bytes.rs  整文件对象的编码；128 KiB 以下整存，以上切块
  object/inode_leaf.rs    inode 值（73 字节）和 inode 表的叶子页
  filesystem/tree/pages/format.rs  目录的叶子页
  filesystem/root.rs      文件系统的根（一个版本就是它的编号）
GEAR 表是数据，不是代码：按文本读出来用。
"""
import re
import struct
from pathlib import Path

SRC = Path(__file__).resolve().parent / '.src/core/crates/layerfs-content/src'

# ───────────── BLAKE3（只要默认模式、32 字节输出） ─────────────
IV = (0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19)
PERM = (2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8)
CHUNK_START, CHUNK_END, PARENT, ROOT = 1, 2, 4, 8
M32 = 0xFFFFFFFF
SCHED = []
_p = list(range(16))
for _ in range(7):
    SCHED.append(tuple(_p))
    _p = [_p[i] for i in PERM]
QUARTERS = ((0, 4, 8, 12), (1, 5, 9, 13), (2, 6, 10, 14), (3, 7, 11, 15), (0, 5, 10, 15), (1, 6, 11, 12), (2, 7, 8, 13), (3, 4, 9, 14))


def compress(cv, block, counter, blen, flags):
    m = struct.unpack('<16I', block)
    v = [*cv, IV[0], IV[1], IV[2], IV[3], counter & M32, (counter >> 32) & M32, blen, flags]
    for s in SCHED:
        for q, (a, b, c, d) in enumerate(QUARTERS):
            x, y = m[s[2 * q]], m[s[2 * q + 1]]
            va = (v[a] + v[b] + x) & M32
            vd = v[d] ^ va
            vd = ((vd >> 16) | (vd << 16)) & M32
            vc = (v[c] + vd) & M32
            vb = v[b] ^ vc
            vb = ((vb >> 12) | (vb << 20)) & M32
            va = (va + vb + y) & M32
            vd ^= va
            vd = ((vd >> 8) | (vd << 24)) & M32
            vc = (vc + vd) & M32
            vb ^= vc
            vb = ((vb >> 7) | (vb << 25)) & M32
            v[a], v[b], v[c], v[d] = va, vb, vc, vd
    return tuple(v[i] ^ v[i + 8] for i in range(8))


def _chunk(data, counter, root):
    cv = IV
    n = max(1, (len(data) + 63) // 64)
    for i in range(n):
        b = data[64 * i:64 * i + 64]
        f = (CHUNK_START if i == 0 else 0) | ((CHUNK_END | (ROOT if root else 0)) if i == n - 1 else 0)
        cv = compress(cv, b.ljust(64, b'\0'), counter, len(b), f)
    return cv


def _tree(data, counter, root):
    if len(data) <= 1024:
        return _chunk(data, counter, root)
    left = 1024
    while left * 2 < len(data):
        left *= 2
    l, r = _tree(data[:left], counter, False), _tree(data[left:], counter + left // 1024, False)
    return compress(IV, struct.pack('<16I', *l, *r), 0, 64, PARENT | (ROOT if root else 0))


def blake3(data):
    return struct.pack('<8I', *_tree(bytes(data), 0, True))


# ───────────── 对象 ─────────────
DOMAIN = b'layerfs/object/v2\0'


def object_id(canonical):
    return blake3(DOMAIN + canonical)


def envelope(value):
    return b'LFSO\x01' + struct.pack('>II', len(value) + 4, len(value)) + value


def chunk_object(payload):
    return envelope(b'LFS4CHK\0' + payload)


def whole_object(payload):
    return envelope(b'LFS5SML\0' + struct.pack('>H', 1) + payload)


# ───────────── FastCDC ─────────────
MIN, TARGET, MAX = 8192, 16384, 32768
SMALL, LARGE, SSMALL, SLARGE = 0x0000D90303537000, 0x0000D90103530000, 0x0001B20606A6E000, 0x0001B20206A60000
_t = (SRC / 'file/cdc.rs').read_text()
_g = _t[_t.index('GEAR: [u64; 256] = ['):]
GEAR = [int(x.replace('_', ''), 16) for x in re.findall(r'0x[0-9a-fA-F_]+', _g[:_g.index('];')])]
assert len(GEAR) == 256
M64 = (1 << 64) - 1


def cuts(data):
    """每一块的 (起, 止)。一次给全部输入，和流式扫描的结果一样（源码注释：读的大小不影响边界）。"""
    out, start, n = [], 0, len(data)
    while start < n:
        pos, h, end = start + MIN, 0, None
        if pos >= n:
            out.append((start, n))
            break
        while pos + 1 < n and pos - start < MAX:
            small = pos - start < TARGET
            h = ((h << 2) + (GEAR[data[pos]] << 1)) & M64
            if not h & (SSMALL if small else SLARGE):
                end = pos
                break
            h = (h + GEAR[data[pos + 1]]) & M64
            if not h & (SMALL if small else LARGE):
                end = pos + 1
                break
            pos += 2
        if end is None:
            end = start + MAX if pos - start >= MAX else n
        out.append((start, end))
        start = end
    return out


def cdc_profile_id():
    b = b'layerfs/fastcdc-profile/v1\0two-byte-rolling-gear-v1' + struct.pack('>III', MIN, TARGET, MAX) + bytes([2]) + struct.pack('>Q', 0)
    b += struct.pack('>QQQQ', SMALL, LARGE, SSMALL, SLARGE) + b''.join(struct.pack('>Q', g) for g in GEAR)
    return blake3(b)


# ───────────── 切块文件的映射：extent leaf + file state（块不多时只有一页叶子） ─────────────
_node = (SRC / 'file/mapping/node.rs').read_text()


def _const(name):
    m = re.search(r'pub const %s: \w+ = ([0-9_]+)' % name, _node)
    if m:
        return int(m.group(1).replace('_', ''))
    to = re.search(r'pub const %s: \w+ = (\w+);' % name, _node).group(1)   # 引用别处的常量
    hit = [re.search(r'const %s: \w+ = ([0-9_]+)' % to, f.read_text()) for f in SRC.rglob('*.rs')]
    return int(next(h for h in hit if h).group(1).replace('_', ''))


def mapping_profile_id():
    b = b'layerfs/mapping-profile/bplus-extent/v3\0' + struct.pack('>H', 3) + bytes([8, 9, 10, 0])
    b += struct.pack('>HHHH', _const('MIN_ENTRIES'), _const('MAX_ENTRIES'), _const('MINIMUM_ROOT_LEAF_ENTRIES'), _const('MINIMUM_ROOT_ENTRIES'))
    b += bytes([_const('MAX_LEVEL')]) + struct.pack('>I', MAX) + bytes([4, 4, 8, 1, 1, 1, 1, 1]) + cdc_profile_id()
    return blake3(b)


def extent_leaf(extents):  # [(chunk id, 块内起点, 长度)]
    total = sum(e[2] for e in extents)
    v = b'LFS4MAP\0' + struct.pack('>H', 3) + bytes([8, 0, 0]) + struct.pack('>HQQ', len(extents), total, len(extents))
    return envelope(v + b''.join(i + struct.pack('>II', o, l) for i, o, l in extents))


def file_state(length, count, level, mapping_root):
    return envelope(b'LFS4MAP\0' + struct.pack('>H', 3) + bytes([10, 0]) + struct.pack('>QQ', length, count) + bytes([level]) + mapping_profile_id() + mapping_root)


CUTOFF = 131072


def construct(data):
    """一个文件变成哪些对象：[(种类, 编号, 编码后的字节数, 备注)]，最后一个是文件的根。"""
    if 0 < len(data) < CUTOFF:
        o = whole_object(data)
        return [('WholeFile', object_id(o), len(o), f'{len(data)} B')]
    objs, ext = [], []
    for a, b in cuts(data):
        o = chunk_object(data[a:b])
        i = object_id(o)
        objs.append(('Chunk', i, len(o), f'{b - a} B'))
        ext.append((i, 0, b - a))
    assert len(ext) <= _const('MAX_ENTRIES'), '超过一页叶子：这里没有写分支页'
    leaf = extent_leaf(ext)
    objs.append(('ExtentLeaf', object_id(leaf), len(leaf), f'{len(ext)} 段'))
    st = file_state(len(data), len(ext), 0, objs[-1][1])
    objs.append(('FileState', object_id(st), len(st), f'{len(data)} B'))
    return objs


# ───────────── 目录树：目录页、inode 表、根（都只写了叶子页：例子里的项目一页放得下） ─────────────
FILE, DIR = 1, 2


def directory_leaf(names):  # {名字: inode 编号}
    rows = b''.join(struct.pack('>H', len(n)) + n + struct.pack('>Q', i) for n, i in sorted((k.encode(), v) for k, v in names.items()))
    return envelope(b'LFS6NSP\0' + struct.pack('>H', 1) + bytes([1, 0, 0]) + struct.pack('>HQQ', len(names), len(names), len(rows)) + rows)


def inode_value(kind, names, content, mode, mtime, nanos=0):
    """73 字节：种类（最高位 = 权限和时间写在值里面）、几个名字指着它、内容的编号、权限、修改时间、补零。"""
    return bytes([kind | 0x80]) + struct.pack('>Q', names) + content + struct.pack('>IqI', mode, mtime, nanos) + bytes(16)


def inode_leaf(rows):  # {编号: 73 字节的值}
    body = b''.join(struct.pack('>Q', i) + v for i, v in sorted(rows.items()))
    return envelope(b'LFS6INT\0' + struct.pack('>H', 1) + bytes([7, 0, 0]) + struct.pack('>HQQ', len(rows), len(rows), len(body)) + body)


_root = (SRC / 'filesystem/root.rs').read_text()
PROFILE = object_id(re.search(r'PROFILE_DESCRIPTION: &\[u8\] = b"([^"]+)"', _root).group(1).replace('\\0', '\0').encode())


def scope_for_seed(seed):
    return object_id(b'layerfs/inode-scope/v1\0' + seed)


def filesystem_root(scope, root_serial, table):
    return envelope(b'LFS6FSR\0' + struct.pack('>H', 1) + bytes([6, 0]) + PROFILE + scope + struct.pack('>Q', root_serial) + table)


def noise(n):
    s, out = 0x9E3779B97F4A7C15, bytearray()
    for _ in range(n):
        s ^= (s << 7) & M64
        s ^= s >> 9
        s ^= (s << 8) & M64
        out.append(s & 255)
    return bytes(out)


# ───────────── 教程里从头用到尾的那个小项目 shop/api ─────────────
README, README2 = b'# Shop API\n', b'# Shop SDK\n'                          # 甲改的
APP, APP2 = b'export const price = 10;\n', b'export const price = 12;\n'     # 乙改的
ROWS = [f'{i:05d},item-{i:05d},{(i * 7919) % 9000 / 100 + 1:.2f}\n' for i in range(1, 6401)]
CSV = ''.join(ROWS).encode()
CSV2 = ''.join(ROWS[:1500] + ['99999,gift-card,50.00\n'] + ROWS[1500:]).encode()   # 第 1500 行后面插一行
T0 = 1767225600                                                               # 导入时文件的修改时间（设定）
SERIAL = {'/': 1, '/README.md': 2, '/data': 3, '/src': 4, '/data/catalog.csv': 5, '/src/app.js': 6}   # 按目录一层层往下，同一层按名字
SCOPE = scope_for_seed(bytes(32))                                             # 种子是设定；真的是随机的


def version(readme, app, csv, times, src=('app.js',)):
    """一个版本的全部对象：{显示名: (种类, 编号, 字节数)}。times: 哪个 inode 的修改时间不是 T0。src: /src 里的名字，都指着 6 号。"""
    out = {}

    def add(name, kind, canonical):
        out[name] = (kind, object_id(canonical), len(canonical))
        return out[name][1]
    content = {}
    for path, data in (('/README.md', readme), ('/src/app.js', app), ('/data/catalog.csv', csv)):
        made = construct(data)
        for k, (kind, i, size, note) in enumerate(made):
            out[path + (f' #{k + 1}' if kind == 'Chunk' else '' if len(made) == 1 else f' ({kind})')] = (kind, i, size)
        content[path] = made[-1][1]
    for d, names in (('/', {'README.md': 2, 'data': 3, 'src': 4}), ('/data', {'catalog.csv': 5}), ('/src', {n: 6 for n in src})):
        content[d] = add('目录 ' + d, 'DirectoryLeaf', directory_leaf(names))
    rows = {n: inode_value(DIR if p in ('/', '/data', '/src') else FILE, 0 if p == '/' else len(src) if n == 6 else 1, content[p], 0o755 if p in ('/', '/data', '/src') else 0o644, times.get(n, T0)) for p, n in SERIAL.items()}
    table = add('inode 表', 'InodeLeaf', inode_leaf(rows))
    add('根', 'FilesystemRoot', filesystem_root(SCOPE, 1, table))
    return out


def example():
    L0 = version(README, APP, CSV, {})
    C1 = version(README2, APP, CSV, {2: T0 + 3600})
    C2 = version(README, APP2, CSV, {6: T0 + 3700})
    big = version(README, APP, CSV2, {5: T0 + 3800})
    named = version(README, APP2, CSV, {6: T0 + 3700, 4: T0 + 3900}, ['main.js'])
    linked = version(README, APP2, CSV, {6: T0 + 3700, 4: T0 + 4000}, ['main.js', 'copy.js'])
    # 合并给因此变了内容的文件盖上合并时间，发布给和 main 上不一样的文件盖上发布时间；内容一样的保留目标那边原来的时间（merge/branch_time.rs）
    L1 = version(README2, APP, CSV, {2: T0 + 4200})
    C3 = version(README2, APP2, CSV, {2: T0 + 4500, 6: T0 + 3700})
    L2 = version(README2, APP2, CSV, {2: T0 + 4200, 6: T0 + 4600})
    print(f'L0：{len(L0)} 个对象，共 {sum(v[2] for v in L0.values()):,} 字节（压缩前）；README {len(README)} B，app.js {len(APP)} B，catalog.csv {len(CSV):,} B / {len(ROWS):,} 行')
    for n, (kind, i, size) in L0.items():
        print(f'   {i.hex()[:4]}  {size:>7,} B  {kind:<15}{n}')
    for name, v, was in (('C1：甲把 README 改成 %d B' % len(README2), C1, L0), ('C2：乙改 app.js', C2, L0), ('L1：发布 C1', L1, C1), ('C3：把 L1 合进 C2', C3, C2), ('L2：发布 C3', L2, C3), ('C2 之后把 app.js 改名成 main.js', named, C2), ('再加一个硬链接 copy.js', linked, named), ('catalog.csv 第 1500 行后插一行（%d B），从头重新构造' % len(CSV2), big, L0)):
        new = {n: x for n, x in v.items() if x[1] not in {y[1] for y in was.values()}}
        print(f'{name}：新对象 {len(new)} 个，{sum(x[2] for x in new.values()):,} 字节')
        for n, (kind, i, size) in new.items():
            print(f'   {i.hex()[:4]}  {size:>7,} B  {kind:<15}{n}')
    for name, d in (('旧', CSV), ('新', CSV2)):
        print(f'切块 {name}：', [b - a for a, b in cuts(d)], [object_id(chunk_object(d[a:b])).hex()[:4] for a, b in cuts(d)])
    fixed = [[blake3(d[a:a + 16384]) for a in range(0, len(d), 16384)] for d in (CSV, CSV2)]
    print('固定 16,384 B 一刀：', len(fixed[0]), '块 →', len(fixed[1]), '块，按位置比不同的有', [k + 1 for k, (a, b) in enumerate(zip(*fixed)) if a != b])


def disk():
    """块落到磁盘上有多大（core/crates/layerfs-storage/src/encoding：3 级，帧里写大小和校验）。要装 zstandard；压缩库的版本不同，数会差几个字节。"""
    import zstandard as z
    opt = dict(level=3, write_content_size=True, write_checksum=True, write_dict_id=False)
    full = lambda raw: len(z.ZstdCompressor(**opt).compress(raw))
    prefix = lambda raw, base: len(z.ZstdCompressor(dict_data=z.ZstdCompressionDict(base, dict_type=z.DICT_TYPE_RAWCONTENT), **opt).compress(raw))
    old, new = ([d[a:b] for a, b in cuts(d)] for d in (CSV, CSV2))
    print(f'zstd {".".join(map(str, z.ZSTD_VERSION))}（仓库锁的是 1.5.7）；一条块记录 = 标记 1 + 长度 4 +（参照的编号 32）+ 压缩后的帧')
    print('旧的 8 块整份压：', [full(c) for c in old], '合计', sum(full(c) for c in old))
    f, p = full(new[1]), prefix(new[1], old[1])
    print(f'新的第 2 块 {len(new[1]):,} B：整份 {f:,} → 记录 {f + 5:,} B；拿旧的第 2 块当参照 {p} → 记录 {p + 37} B')


if __name__ == '__main__':
    import sys
    if '--example' in sys.argv:
        example()
        sys.exit()
    if '--disk' in sys.argv:
        disk()
        sys.exit()
    ok = bad = 0

    def check(name, got, want):
        global ok, bad
        good = got == want
        ok, bad = ok + good, bad + (not good)
        print('一致  ' if good else '不一致', name, '' if good else f'\n    算出 {got}\n    应当 {want}')

    check('BLAKE3 空输入（公开的标准答案）', blake3(b'').hex(), 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262')
    T = (SRC.parent / 'tests/object/identity.rs').read_text()
    want = lambda n: re.search(n + r': &str =\s*"([0-9a-f]+)"', T).group(1)
    check('对象编号带域前缀 DOMAIN_PROBE_ID', object_id(b'layerfs-v2-object-domain-probe').hex(), want('DOMAIN_PROBE_ID'))
    check('小文件的编码 SMALL_FIXTURE_CANONICAL_HEX', whole_object(b'layerfs-stage02-fixture').hex(), want('SMALL_FIXTURE_CANONICAL_HEX'))
    check('小文件的编号 SMALL_FIXTURE_ROOT', construct(b'layerfs-stage02-fixture')[-1][1].hex(), want('SMALL_FIXTURE_ROOT'))
    check('一块的编号 CHUNK_FIXTURE_ID', object_id(chunk_object(b'\x5a' * 8192)).hex(), want('CHUNK_FIXTURE_ID'))
    check('空映射页 EMPTY_LEAF_ID', object_id(extent_leaf([])).hex(), want('EMPTY_LEAF_ID'))
    check('切块规则的指纹（含 256 个 GEAR 值）CDC_PROFILE_ID', cdc_profile_id().hex(), want('CDC_PROFILE_ID'))
    check('映射规则的指纹 MAPPING_PROFILE_ID', mapping_profile_id().hex(), want('MAPPING_PROFILE_ID'))
    check('空文件的状态 EMPTY_STATE_ID', object_id(file_state(0, 0, 0, object_id(extent_leaf([])))).hex(), want('EMPTY_STATE_ID'))
    check('noise(100000) 的切块（complete.rs 里写死的）', [b - a for a, b in cuts(noise(100_000))], [16_396, 17_093, 16_413, 20_273, 19_016, 10_809])
    # 目录树的页：把仓库封存的样本拆成行，用上面的函数重新编码，字节和编号都要一样
    F = SRC.parent / 'tests/fixtures/filesystem'
    M = (F / 'manifest.rs').read_text()
    sealed = lambda n: ((F / f'codec-{n}.bin').read_bytes(), re.search(r'CODEC_%s: .*?\("([0-9a-f]{64})"' % n.replace('-', '_').upper(), M).group(1))

    def same(name, got, sample):
        check(name, (got == sample[0], object_id(got).hex()), (True, sample[1]))
    d = sealed('directory-leaf')
    names, at = {}, 44
    while at < len(d[0]):
        n = int.from_bytes(d[0][at:at + 2], 'big')
        names[d[0][at + 2:at + 2 + n].decode()] = int.from_bytes(d[0][at + 2 + n:at + 10 + n], 'big')
        at += 10 + n
    same('目录页 CODEC_DIRECTORY_LEAF', directory_leaf(names), d)
    t = sealed('inode-leaf')
    same('inode 表的一页 CODEC_INODE_LEAF', inode_leaf({int.from_bytes(t[0][a:a + 8], 'big'): t[0][a + 8:a + 81] for a in range(44, len(t[0]), 81)}), t)
    r = sealed('root')
    v = r[0][13:]
    same('文件系统的根 CODEC_ROOT（含目录树规则的指纹）', filesystem_root(v[44:76], int.from_bytes(v[76:84], 'big'), v[84:116]), r)
    print(f'{ok} 一致，{bad} 不一致')
