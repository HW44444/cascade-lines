#!/usr/bin/env python3
"""Build the skier's body (js/scan-rider.js) from MakeHuman's CC0 base mesh.

    python3 tools/build-rider.py <ara3d-data/package/assets> js/scan-rider.js

`ara3d-data` is an npm package (CC0-1.0) that carries MakeHuman's data in a
simple container: "MHP1", a JSON header, then raw arrays. Needs numpy.

What it does, and why it is done here rather than in the browser:
  1. shapes the neutral base into an adult,
  2. curls the fingers round a pole grip (needs the 163-bone original rig),
  3. refits every limb to the game's own bone lengths, so the skin hangs off the
     same joint points the IK and the physical body already produce,
  4. cuts it into jacket / trousers / gloves / skin and pushes each layer out to
     the thickness of real ski kit, with creases where cloth bunches.
Faces down -Z with the left hand at -X, like the rest of the rig.
"""
import base64, gzip, json, struct, sys
import numpy as np

SRC, OUT = sys.argv[1], sys.argv[2]
DT = {'Uint32Array': '<u4', 'Uint8Array': 'u1', 'Float32Array': '<f4', 'Uint16Array': '<u2', 'Int16Array': '<i2', 'Int8Array': 'i1'}
def pack(f):
    b = gzip.open(f'{SRC}/{f}').read(); n = struct.unpack('<I', b[4:8])[0]
    j, d = json.loads(b[8:8 + n]), b[8 + n:]
    return j['meta'], {a['name']: np.frombuffer(d, DT[a['type']], a['length'], a['offset']) for a in j['arrays']}

meta, A = pack('base.pack')
P = A['positions'].reshape(-1, 3).astype(float).copy()
tm, TA = pack('targets.pack')
def morph(name, w):
    """indices and offsets are both delta-coded; offsets are int16 in byte planes, x/y/z apart"""
    off, cnt, sc = tm['targets'][name]; sl = slice(off, off + cnt)
    if not cnt: return                     # the average build IS the base mesh
    i = np.cumsum(TA['idx'][sl].astype(int))
    d = np.stack([(TA[c + 'lo'][sl].astype(int) | TA[c + 'hi'][sl].astype(int) << 8).astype('u2').astype('i2').astype(int) for c in 'xyz'], 1).cumsum(0)
    assert i.max() < len(P); print(name, 'max offset', abs(d).max() * sc * w)
    P[i] += d * sc * w
morph('macrodetails/caucasian-male-young', 1.0)
morph('macrodetails/universal-male-young-averagemuscle-averageweight', 1.0)

NB = 13380
bones = meta['bones']; bid = {b['name']: i for i, b in enumerate(bones)}
J = lambda key: P[meta['joints'][key]].mean(0)
head_of = lambda b: J(bones[bid[b]]['head'])
tail_of = lambda b: J(bones[bid[b]]['tail'])
W = np.zeros((len(P), len(bones)))
for v in range(NB):
    a, b = A['wOff'][v], A['wOff'][v + 1]
    W[v, A['wBone'][a:b]] = A['wVal'][a:b]
W[:NB] /= W[:NB].sum(1, keepdims=True)

def rot(axis, a):
    x, y, z = axis / np.linalg.norm(axis); c, s, t = np.cos(a), np.sin(a), 1 - np.cos(a)
    return np.array([[t*x*x+c, t*x*y-s*z, t*x*z+s*y], [t*x*y+s*z, t*y*y+c, t*y*z-s*x], [t*x*z-s*y, t*y*z+s*x, t*z*z+c]])

# --- 2. curl the fingers ---------------------------------------------------
for S in 'LR':
    palm_a = head_of(f'finger2-1.{S}') - head_of(f'finger5-1.{S}')
    along = head_of(f'finger3-1.{S}') - head_of(f'wrist.{S}')
    nrm = np.cross(palm_a, along) * (1 if S == 'L' else -1)      # towards the palm or away; the axis is what matters
    for f in range(2, 6):
        M = np.eye(4)
        for k, ang in ((1, 1.0), (2, 1.35), (3, 0.9)):
            h = head_of(f'finger{f}-{k}.{S}'); h = (M @ np.append(h, 1))[:3]
            ax = M[:3, :3] @ palm_a
            R = rot(ax, -ang if S == 'R' else ang)
            L = np.eye(4); L[:3, :3] = R; L[:3, 3] = h - R @ h
            M = L @ M
            b = bid[f'finger{f}-{k}.{S}']; w = W[:NB, b:b + 1]
            if k == 1: acc = np.zeros((NB, 3)); tot = np.zeros((NB, 1))
            acc += w * ((M[:3, :3] @ P[:NB].T).T + M[:3, 3]); tot += w
        P[:NB] = P[:NB] * (1 - tot) + acc

    # the thumb closes over the fingers: swing it onto the first knuckle of the curled index
    h = head_of(f'finger1-2.{S}'); tip = tail_of(f'finger1-3.{S}'); aim = (P[:NB] * W[:NB, bid[f'finger3-2.{S}']][:, None]).sum(0) / W[:NB, bid[f'finger3-2.{S}']].sum()
    d0 = (tip - h) / np.linalg.norm(tip - h); d1 = (aim - h) / np.linalg.norm(aim - h); R = rot(np.cross(d0, d1), np.arccos(np.clip(d0 @ d1, -1, 1)) * .72)
    w = (W[:NB, bid[f'finger1-2.{S}']] + W[:NB, bid[f'finger1-3.{S}']])[:, None]; P[:NB] = P[:NB] * (1 - w) + ((P[:NB] - h) @ R.T + h) * w

# --- 3. refit onto the game's skeleton --------------------------------------
G = ['pelvis', 'torso', 'head', 'uarmL', 'farmL', 'handL', 'uarmR', 'farmR', 'handR', 'thighL', 'shinL', 'thighR', 'shinR', 'footL', 'footR']
gi = {n: i for i, n in enumerate(G)}
def group(n):
    s = n[-1] if n[-2:] in ('.L', '.R') else ''; n0 = n[:-2] if s else n
    if n0.startswith('upperleg'): return 'thigh' + s
    if n0.startswith('lowerleg'): return 'shin' + s
    if n0.startswith(('foot', 'toe')): return 'foot' + s
    if n0.startswith('upperarm'): return 'uarm' + s
    if n0.startswith('lowerarm'): return 'farm' + s
    if n0.startswith(('wrist', 'finger', 'metacarpal')): return 'hand' + s
    if n0 in ('root', 'spine05', 'pelvis'): return 'pelvis'
    if n0.startswith(('spine', 'breast', 'clavicle', 'shoulder', 'neck01')): return 'torso'
    return 'head'
GW = np.zeros((NB, len(G)))
for b in bones: GW[:, gi[group(b['name'])]] += W[:NB, bid[b['name']]]

flip = np.array([-1, 1, -1])                 # +Z facing, L at +X  ->  -Z facing, L at -X
P *= flip
hipY, TOR = 0.95, 0.08
rest = {'hipL': (-.1, hipY - .02, 0), 'hipR': (.1, hipY - .02, 0)}
a = np.radians(48)
for S, sg in (('L', -1), ('R', 1)):
    h = np.array(rest['hip' + S]); rest['knee' + S] = h - [0, .43, 0]; rest['ank' + S] = h - [0, .86, 0]
    s = np.array([sg * .21, hipY + TOR + .45, 0]); d = np.array([sg * np.sin(a), -np.cos(a), 0])
    rest['sh' + S] = s; rest['elb' + S] = s + d * .30; rest['hand' + S] = s + d * .59
rest = {k: np.array(v, float) for k, v in rest.items()}

U = 0.1                                       # decimetres to metres
X = np.zeros((len(G), 4, 4))
def seg(name, a0, a1, b0, b1, rad):
    """map MakeHuman's a0->a1 onto the game's b0->b1: stretch along, `rad` across"""
    la, lb = np.linalg.norm(a1 - a0), np.linalg.norm(b1 - b0); da, db = (a1 - a0) / la, (b1 - b0) / lb
    v = np.cross(da, db); c = da @ db
    R = rot(v, np.arctan2(np.linalg.norm(v), c)) if np.linalg.norm(v) > 1e-6 else np.eye(3)
    S = rad * np.eye(3) + (lb / la - rad) * np.outer(da, da)
    M = np.eye(4); M[:3, :3] = R @ S; M[:3, 3] = b0 - R @ S @ a0; X[gi[name]] = M
HJ = lambda b: head_of(b)
print('scale check', 'thigh', np.linalg.norm(HJ('upperleg01.L') - HJ('lowerleg01.L')) * U, 'shin', np.linalg.norm(HJ('lowerleg01.L') - HJ('foot.L')) * U,
      'uarm', np.linalg.norm(HJ('upperarm01.L') - HJ('lowerarm01.L')) * U, 'farm', np.linalg.norm(HJ('lowerarm01.L') - HJ('wrist.L')) * U,
      'shoulders', abs(HJ('upperarm01.L')[0]) * U, 'hips', abs(HJ('upperleg01.L')[0]) * U)
for S in 'LR':
    hip, knee, ank = HJ(f'upperleg01.{S}'), HJ(f'lowerleg01.{S}'), HJ(f'foot.{S}')
    sh, elb, wr = HJ(f'upperarm01.{S}'), HJ(f'lowerarm01.{S}'), HJ(f'wrist.{S}')
    seg('thigh' + S, hip, knee, rest['hip' + S], rest['knee' + S], U)
    seg('shin' + S, knee, ank, rest['knee' + S], rest['ank' + S], U)
    seg('uarm' + S, sh, elb, rest['sh' + S], rest['elb' + S], U)
    seg('farm' + S, elb, wr, rest['elb' + S], rest['hand' + S] - (rest['hand' + S] - rest['elb' + S]) * .17, U)
    seg('hand' + S, elb, wr, rest['elb' + S], rest['hand' + S] - (rest['hand' + S] - rest['elb' + S]) * .17, U)
    d = rest['hand' + S] - rest['elb' + S]; d /= np.linalg.norm(d)
    M = np.eye(4); R = X[gi['farm' + S]][:3, :3]; u, _, vt = np.linalg.svd(R); R = u @ vt * U
    M[:3, :3] = R; M[:3, 3] = (rest['hand' + S] - d * .29 * .17) - R @ wr; X[gi['hand' + S]] = M
    M = np.eye(4); M[:3, :3] *= U; M[:3, 3] = rest['ank' + S] - U * ank; X[gi['foot' + S]] = M
hipc = (HJ('upperleg01.L') + HJ('upperleg01.R')) / 2; shc = (HJ('upperarm01.L') + HJ('upperarm01.R')) / 2
sx = .21 / abs(HJ('upperarm01.L')[0]); hx = .1 / abs(HJ('upperleg01.L')[0]); sy = (TOR + .45 + .02) / (shc[1] - hipc[1])
def box(name, c0, c1, s):
    M = np.eye(4); M[:3, :3] = np.diag(s); M[:3, 3] = c1 - np.array(s) * c0; X[gi[name]] = M
box('pelvis', hipc, np.array([0, hipY - .02, 0]), (max(hx, U * .97), sy, U))
box('torso', shc, np.array([0, hipY + TOR + .45, 0]), (sx, sy, U))
hd = P[:NB][GW[:, gi['head']] > .9]; hc = np.array([0, (hd[:, 1].max() + hd[:, 1].min()) / 2, HJ('head')[2]])
box('head', hc, np.array([0, hipY + TOR + .69, -.005]), (U, U, U))
V = np.einsum('vb,bij,vj->vi', GW, X[:, :3, :], np.c_[P[:NB], np.ones(NB)])
print('head box', hd.min(0) * U, hd.max(0) * U)

# --- 4. kit -----------------------------------------------------------------
F = A['faceVerts'].reshape(-1, 4).astype(int); FU = A['faceUVs'].reshape(-1, 4).astype(int); uvs = A['uvs'].reshape(-1, 2)
GW4 = GW.copy()
def normals(V, F):
    n = np.cross(V[F[:, 2]] - V[F[:, 0]], V[F[:, 3]] - V[F[:, 1]]); N = np.zeros_like(V)
    for k in range(4): np.add.at(N, F[:, k], n)
    return N / np.maximum(1e-9, np.linalg.norm(N, axis=1, keepdims=True))
nb = [set() for _ in range(NB)]
for f in F:
    for k in range(4): nb[f[k]].update((f[(k + 1) % 4], f[(k + 3) % 4]))
def smooth(V, mask, it, lam=.5):
    V = V.copy(); ids = np.where(mask)[0]
    for _ in range(it):
        Q = V.copy()
        for v in ids:
            if nb[v]: Q[v] = V[v] * (1 - lam) + V[list(nb[v])].mean(0) * lam
        V = Q
    return V
dom = GW.argmax(1); isg = lambda *n: np.isin(dom, [gi[x] for x in n])
arm_u = np.zeros(NB); leg_u = np.zeros(NB)
for S in 'LR':
    d = rest['hand' + S] - rest['sh' + S]; m = isg('uarm' + S, 'farm' + S, 'hand' + S); arm_u[m] = ((V[m] - rest['sh' + S]) @ d) / (d @ d)
    m = isg('thigh' + S, 'shin' + S, 'foot' + S); leg_u[m] = (rest['hip' + S][1] - V[m][:, 1]) / .86
rng = np.random.RandomState(4)
def noise3(P, f, seed):
    r = np.random.RandomState(seed); s = 0
    for _ in range(5):
        k = r.normal(size=3); k *= f * (.7 + .6 * r.rand()) / np.linalg.norm(k); s = s + np.sin(P @ k + r.rand() * 6.28)
    return s / 5
g = lambda x, c, w: np.exp(-((x - c) / w) ** 2)
y = V[:, 1]
armm, legm = isg('uarmL', 'uarmR', 'farmL', 'farmR', 'handL', 'handR'), isg('thighL', 'thighR', 'shinL', 'shinR')
fold = lambda u, m, c, w, f, s: np.where(m, g(u, c, w) * np.sin(u * f + 2.2 * noise3(V, 9, s)), 0)
jfold = fold(arm_u, armm, .5, .17, 75, 1) + .8 * fold(arm_u, armm, .82, .1, 90, 2) + .7 * np.where(~armm & ~legm, g(y, hipY + .1, .11) * np.sin(y * 70 + 3 * noise3(V, 8, 3)), 0)
pfold = fold(leg_u, legm, .5, .13, 60, 5) + 1.1 * fold(leg_u, legm, .93, .12, 62, 6) + .5 * fold(leg_u, legm, .08, .1, 45, 7)
cloth = isg('torso', 'pelvis', 'uarmL', 'uarmR', 'farmL', 'farmR', 'thighL', 'thighR', 'shinL', 'shinR')
V0 = smooth(V, cloth, 5)
trunkv = isg('torso', 'pelvis') & (V[:, 1] < hipY + TOR + .44)
V0 = smooth(V0, trunkv, 40)                    # a shell jacket hangs off the shoulders; it does not follow the chest
crotch = (abs(V[:, 0]) < .09) & (abs(y0 := V[:, 1] - (hipY - .1)) < .1)
V0 = smooth(V0, crotch, 25)
N0 = normals(V0, F)
jack = V0 + N0 * (.034 + .010 * g(arm_u, .45, .4) * armm + .006 * noise3(V, 14, 11) + .0065 * jfold)[:, None]
# The shell bridges what is under it: pull the trunk of the jacket onto a rounded
# tube whose width and depth are measured off the body at each height.
tk = (isg('torso', 'pelvis') | (legm & (V[:, 1] > hipY - .22)))
ys = np.linspace(hipY - .2, hipY + TOR + .5, 24); rx, rz, cz = [], [], []
for q in ys:
    m = tk & (abs(jack[:, 1] - q) < .035); x, z = jack[m, 0], jack[m, 2]
    rx.append(np.percentile(abs(x), 96)); lo_, hi_ = np.percentile(z, 5), np.percentile(z, 95); rz.append((hi_ - lo_) / 2 + .004); cz.append((hi_ + lo_) / 2)
rx = [q + .012 for q in rx]; rz = [q + .016 for q in rz]
sm = lambda a: np.convolve(np.pad(a, 3, 'edge'), np.ones(7) / 7, 'valid')
rx, rz, cz = (np.interp(jack[:, 1], ys, sm(a)) for a in (rx, rz, cz))
e_ = (np.abs(jack[:, 0] / rx) ** 2.5 + np.abs((jack[:, 2] - cz) / rz) ** 2.5) ** (1 / 2.5)
k_ = np.where(tk, G_ := np.clip((e_ - .45) / .3, 0, 1) * np.clip((hipY + TOR + .47 - jack[:, 1]) / .12, 0, 1), 0) * .85
t_ = jack.copy(); t_[:, 0] = jack[:, 0] / np.maximum(e_, .3); t_[:, 2] = cz + (jack[:, 2] - cz) / np.maximum(e_, .3)
jack = jack * (1 - k_[:, None]) + t_ * k_[:, None] + N0 * (.0065 * jfold * (k_ > 0))[:, None]
under = np.clip((V0[:, 1] - (hipY - .19)) / .03, 0, 1)      # beneath the jacket: thin, so it cannot poke through
pant = V0 + N0 * ((.024 - .032 * under) + .020 * np.clip(leg_u, 0, 1) * legm + .006 * noise3(V, 13, 12) + .0075 * pfold)[:, None]
glove = smooth(V, isg('handL', 'handR'), 2) + normals(smooth(V, isg('handL', 'handR'), 2), F) * .010
fc = V[F].mean(1); fd = np.array([np.bincount(dom[f], minlength=len(G)).argmax() for f in F])
isf = lambda *n: np.isin(fd, [gi[x] for x in n])
fau, flu = arm_u[F].mean(1), leg_u[F].mean(1)
legs = isf('thighL', 'thighR', 'shinL', 'shinR'); arms = isf('uarmL', 'uarmR', 'farmL', 'farmR')
hands = isf('handL', 'handR'); trunk = isf('torso', 'pelvis')
neck = trunk & (fc[:, 1] > hipY + TOR + .545) & (abs(fc[:, 0]) < .1)
L = {
    'jacket': ((trunk & ~neck) | (legs & (fc[:, 1] > hipY - .135)) | (arms & (fau < .9)), jack, 0),
    'pants': ((legs & (flu < 1.02)) | (isf('pelvis') & (fc[:, 1] < hipY + .10)), pant, 1),
    'gloves': (hands | (arms & (fau > .80)), glove, 2),
    'skin': (isf('head') | neck, V, 3),
}
pos, nor, uv, sk, wt, reg, tri, groups = [], [], [], [], [], [], [], []
n0 = 0
def edge_verts(ff):
    """vertices on the open edge of a cut-out piece"""
    c = {}
    for f in ff:
        for k in range(4):
            e = tuple(sorted((int(f[k]), int(f[(k + 1) % 4])))); c[e] = c.get(e, 0) + 1
    return np.array(sorted({v for e, n in c.items() if n == 1 for v in e}))
def trim(ff, VV, name):
    """Hems follow the mesh's own zigzag; sew them straight."""
    VV = VV.copy(); e = edge_verts(ff)
    if name == 'jacket':
        h = e[(VV[e, 1] < hipY) & ~armm[e]]; VV[h, 1] = hipY - .165
        h = e[(VV[e, 1] > hipY + TOR + .5) & ~armm[e]]; VV[h, 1] = hipY + TOR + .575
    for S in 'LR':
        if name in ('jacket', 'gloves'):
            a0, d = rest['sh' + S], rest['hand' + S] - rest['sh' + S]; side = (VV[e, 0] < 0) == (S == 'L')
            u = ((VV[e] - a0) @ d) / (d @ d); t = .905 if name == 'jacket' else .80
            m = side & armm[e] & (abs(u - t) < .12); VV[e[m]] += (t - u[m])[:, None] * d
        if name == 'pants':
            m = VV[e, 1] < rest['ankL'][1] + .1; VV[e[m], 1] = rest['ankL'][1] - .035
    return VV
for name, (fm, VV, r) in L.items():
    ff, fu = F[fm], FU[fm]
    VV = trim(ff, VV, name)
    N = normals(VV, ff)
    keys, inv = np.unique(np.stack([ff.ravel(), fu.ravel()], 1), axis=0, return_inverse=True); inv = np.asarray(inv).reshape(-1, 4)
    v = keys[:, 0]; t = uvs[keys[:, 1]]
    WW = GW4.copy()
    if name == 'jacket':
        # A jacket is one tube round both hips. Left on the thigh bones its tail
        # splits down the middle with every stride, so hand most of that weight
        # to the pelvis and blur what is left across the seat.
        for t_b in ('thighL', 'thighR'):
            q_ = WW[:, gi[t_b]] * .62; WW[:, gi[t_b]] -= q_; WW[:, gi['pelvis']] += q_
        m_ = np.where(isg('pelvis', 'thighL', 'thighR'))[0]
        for _ in range(30):
            Q = WW.copy()
            for q in m_: Q[q] = WW[q] * .5 + WW[list(nb[q])].mean(0) * .5
            WW = Q
    top = np.argsort(-WW[v], 1)[:, :4]; w = np.take_along_axis(WW[v], top, 1); w /= w.sum(1, keepdims=True)
    start = sum(len(x) for x in tri) * 1
    q = np.concatenate([inv[:, [0, 1, 2]], inv[:, [0, 2, 3]]]) + n0
    pos.append(VV[v]); nor.append(N[v]); uv.append(t); sk.append(top); wt.append(w); reg.append(np.full(len(v), r)); tri.append(q.ravel())
    groups.append([start, q.size, r]); n0 += len(v); print(name, len(v), len(q))
pos, nor, uv, sk, wt = map(np.concatenate, (pos, nor, uv, sk, wt)); reg = np.concatenate(reg); tri = np.concatenate(tri)
assert n0 < 65536
lo, hi = pos.min(0), pos.max(0)
b64 = lambda a: base64.b64encode(a.tobytes()).decode()
o = {'n': int(n0), 'lo': lo.round(5).tolist(), 'hi': hi.round(5).tolist(), 'bones': G, 'groups': groups,
     'rest': {k: v.round(5).tolist() for k, v in rest.items()}, 'hipY': hipY,
     'pos': b64(np.round((pos - lo) / (hi - lo) * 65535).astype('<u2')), 'nor': b64(np.round(nor * 127).astype('i1')),
     'uv': b64(np.round(np.clip(uv, 0, 1) * 65535).astype('<u2')), 'si': b64(sk.astype('u1')), 'sw': b64(np.round(wt * 255).astype('u1')), 'idx': b64(tri.astype('<u2'))}
open(OUT, 'w').write('/* Generated by tools/build-rider.py from MakeHuman data (CC0). Do not edit by hand. */\nwindow.G.SCAN_RIDER = ' + json.dumps(o, separators=(',', ':')) + ';\n')
print('bbox', lo, hi, 'verts', n0, 'tris', len(tri) // 3)
