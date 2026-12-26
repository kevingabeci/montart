"""Writes scene.rml, the Montart bird: the pause bars are eyes, the play triangle is the beak.
Two artboards share one set of parts: Bird (clear) and Opening (black, opens onto the app).
Every move keys the whole rest pose, so nothing is left over from another move."""
import math
PI = math.pi
CORAL, WHITE, INK, BLUE, GOLD = 'FFFF6A5C', 'FFFFFFFF', 'FF141416', 'FF6FA8FF', 'FFFFC24D'
IO, OUT, BACK, IN, SOFT = (.65, 0, .35, 1), (.16, 1, .3, 1), (.34, 1.56, .64, 1), (.7, 0, .84, 0), (.42, 0, .58, 1)
FALL, RISE = (.5, 0, .9, .6), (.1, .5, .5, 1)
HOLD = None
VM = '0:900'
KINDS = dict(lookX='Number', lookY='Number', wave='Trigger', cheer='Trigger', busy='Boolean', bird='Boolean',
             quick='Boolean', hungry='Boolean', sleepy='Boolean', gulp='Trigger', awake='Boolean')
P = {n: f'0:{(901, 902, 903, 904, 905, 906, 907, 908, 909, 911, 912)[i]}' for i, n in enumerate(KINDS)}
START = dict(lookX='0', lookY='0', busy='false', bird='true', quick='false', hungry='false', sleepy='false', awake='false')

# ---- paint and paths

def stops(cs):
    cs = [c if isinstance(c, tuple) else (c, i / (len(cs) - 1)) for i, c in enumerate(cs)]
    return ''.join(f'<GradientStop colorValue="{c}" position="{p}"/>' for c, p in cs)
def paint(c):
    """A colour, or ('v', y0, y1, colours), ('h', x0, x1, colours), ('r', x, y, radius, colours)."""
    if isinstance(c, str): return f'<SolidColor colorValue="{c}" name="Color"/>'
    if c[0] == 'v': return f'<LinearGradient startX="0" startY="{c[1]}" endX="0" endY="{c[2]}" name="Shade">{stops(c[3])}</LinearGradient>'
    if c[0] == 'h': return f'<LinearGradient startX="{c[1]}" startY="0" endX="{c[2]}" endY="0" name="Shade">{stops(c[3])}</LinearGradient>'
    return f'<RadialGradient startX="{c[1]}" startY="{c[2]}" endX="{c[1] + c[3]}" endY="{c[2]}" name="Shade">{stops(c[4])}</RadialGradient>'
def fill(c): return f'<Fill name="Fill">{paint(c)}</Fill>'
def soft(c, blur): return f'<Fill fillRule="clockwise" name="Soft">{paint(c)}<Feather strength="{blur}" name="Feather"/></Fill>'
def stroke(c, w, extra=''): return f'<Stroke thickness="{w}" cap="round" join="round" name="Line">{paint(c)}{extra}</Stroke>'
def rect(w, h, r, at=''): return f'<Rectangle width="{w}" height="{h}" cornerRadiusTL="{r}" name="Path" {at}/>'
def oval(w, h, at=''): return f'<Ellipse width="{w}" height="{h}" name="Path" {at}/>'
def curve(v, closed=True, at=''):
    """v: x, y, (in dx, dy), (out dx, dy)"""
    s = ''.join(f'<CubicDetachedVertex x="{x}" y="{y}" inRotation="{math.atan2(b, a):.4f}" inDistance="{math.hypot(a, b):.2f}" outRotation="{math.atan2(d, c):.4f}" outDistance="{math.hypot(c, d):.2f}"/>'
                for x, y, (a, b), (c, d) in v)
    return f'<PointsPath isClosed="{str(closed).lower()}" name="Path" {at}>{s}</PointsPath>'
def q(i): return f' id="{i}"'
def tri(r, rad, at='', ids=None):
    """A play triangle pointing right, centred on its middle."""
    s = ''.join(f'<StraightVertex x="{r * math.cos(a):.2f}" y="{r * math.sin(a):.2f}" radius="{rad}"{q(ids[i]) if ids else ""}/>' for i, a in enumerate((0, 2 * PI / 3, 4 * PI / 3)))
    return f'<PointsPath isClosed="true" name="Path" {at}>{s}</PointsPath>'
Z = (0, 0)
BODY = [(0, -286, (-138, 0), (138, 0)), (236, -40, (-10, -138), (12, 84)), (262, 118, (0, -62), (0, 112)), (0, 284, (168, 0), (-168, 0)),
        (-262, 118, (0, 112), (0, -62)), (-236, -40, (-12, 84), (10, -138))]
BELLY = [(-150, 128, (-34, 80), (12, -34)), (-78, 100, (-26, -18), (22, 16)), (0, 78, (-30, 0), (30, 0)), (78, 100, (-22, 16), (26, -18)),
         (150, 128, (-12, -34), (34, 80)), (0, 276, (118, 0), (-118, 0))]
WING = [(-14, -38, (-22, 40), (46, -10)), (84, 74, (-2, -60), (4, 30)), (70, 134, (16, 0), (-12, 0)), (50, 112, (4, 10), (0, 14)), (30, 146, (18, 0), (-12, 0)),
        (14, 114, (2, 12), (-2, 10)), (-8, 126, (14, 2), (-16, -4)), (-26, 50, (0, 30), (0, -30))]
FOOT = [(-50, 18, (0, -18), (0, 12)), (-28, 30, (-12, 0), (8, 0)), (-14, 22, (-4, 4), (4, 6)), (2, 32, (-10, 0), (10, 0)), (18, 22, (-4, 6), (4, 4)), (32, 30, (-8, 0), (12, 0)),
        (50, 18, (0, 12), (0, -18)), (0, -18, (28, 0), (-28, 0))]
LIP = [(-88, -58, (0, 52), (0, -7)), (-74, -70, (-8, 0), (8, 0)), (74, -70, (-8, 0), (8, 0)), (88, -58, (0, -7), (0, 52)), (0, 74, (44, 0), (-44, 0))]
GAPE = [(-68, -40, (0, 42), (0, -7)), (-57, -51, (-6, 0), (6, 0)), (57, -51, (-6, 0), (6, 0)), (68, -40, (0, -7), (0, 42)), (0, 55, (34, 0), (-34, 0))]
BERET = [(-134, -8, (-4, 34), (4, -66)), (36, -110, (-90, -12), (82, 10)), (176, -30, (8, -46), (-6, 42)), (20, 18, (78, 0), (-78, 0))]

# ---- the name, drawn as strokes so it can be written on; x is the left edge of each letter
def letters():
    T, H, B = -44, 124, 40     # top and bottom of the small letters, and where arches begin
    arch = lambda x, w: curve([(x, H, Z, Z), (x, 26, Z, (0, -42)), (x + w / 2, T, (-w * .28, 0), (w * .28, 0)), (x + w, 26, (0, -42), Z), (x + w, H, Z, Z)], False)
    line = lambda *p: curve([(x, y, Z, Z) for x, y in p], False)
    ring = lambda cx: curve([(cx + 84, 40, (0, 46), (0, -46)), (cx, T, (46, 0), (-46, 0)), (cx - 84, 40, (0, -46), (0, 46)), (cx, H, (-46, 0), (46, 0))])
    tee = lambda x: curve([(x, -124, Z, Z), (x, 76, Z, (0, 34)), (x + 48, H, (-34, 0), Z), (x + 62, H, Z, Z)], False) + line((x - 40, T), (x + 60, T))
    return [(262, ring(84)), (532, arch(0, 140) + line((0, T), (0, 30))), (800, tee(0)),
            (958, ring(84) + line((168, T), (168, H))), (1228, line((0, T), (0, H)) + curve([(0, 40, Z, (0, -56)), (84, T, (-46, 0), Z)], False)), (1438, tee(0))]
WIDE = 1438 + 62 + 31

# ---- timing helpers: a move is a list of (frame, value, ease to the next key)
def spring(t, a, b, d=48, k=1.0):
    """From a to b with one overshoot and a small swing back."""
    s = b - a
    return [(t, a, (.28, .33, .5, 1.01)), (t + round(d * .28), b + s * .22 * k, (.28, .04, .47, 1.03)), (t + round(d * .6), b - s * .05 * k, (.05, -.2, .57, 1.6)), (t + d, b, SOFT)]
def kick(t, v, amount, d=44):
    """Leaves v, swings, and comes back to it."""
    return [(t, v, OUT), (t + round(d * .2), v + amount, SOFT), (t + round(d * .5), v - amount * .45, SOFT), (t + round(d * .76), v + amount * .15, SOFT), (t + d, v, SOFT)]
def pre(v, keys): return [(0, v, HOLD)] + keys if keys[0][0] > 0 else keys

def shut(f): return [(f, 1, SOFT), (f + 5, .05, SOFT), (f + 13, 1.06, SOFT), (f + 20, 1, SOFT)]   # one blink

class Board:
    def __init__(b, base, name, w, h, opening):
        b.base, b.name, b.w, b.h, b.opening = base, name, w, h, opening
        b.ids, b.next, b.anims, b.length = {}, base + 1, [], {}
    def i(b, n):
        if n not in b.ids: b.ids[n] = f'0:{b.next}'; b.next += 1
        return b.ids[n]
    def shape(b, n, x, y, body, extra=''): return f'<Shape x="{x}" y="{y}" name="{n}" id="{b.i(n)}" {extra}>{body}</Shape>'
    def node(b, n, x, y, body, extra=''): return f'<Node x="{x}" y="{y}" name="{n}" id="{b.i(n)}" {extra}>{body}</Node>'
    def clip(b, n, rule=''): return f'<ClippingShape sourceId="{b.i(n)}" name="Clip" {rule}/>'
    def look(b, cx, cy='', turn=''):
        s = f'<DataBindContext sourcePathIds="{VM}-{P["lookX"]}" propertyKey="{15 if turn else 13}" converterId="{cx}"/>'
        return s + (f'<DataBindContext sourcePathIds="{VM}-{P["lookY"]}" propertyKey="14" converterId="{cy}"/>' if cy else '')

    # ---- the drawing, first is on top
    def eye(b, s, x):
        bar = b.shape(f'Bar {s}', 0, 0, rect(90, 310, 28, f'id="{b.i("BarPath " + s)}"') + fill(WHITE))
        pupil = b.node(f'Pupil {s}', 0, -14, f'<Node x="0" y="0" name="Look {s}" id="{b.i("Look " + s)}">{b.look("0:920", "0:921")}'
            + b.shape(f'Glint {s}', 16, -26, oval(32, 36) + fill(WHITE)) + b.shape(f'Glint2 {s}', -17, 24, oval(15, 17) + fill('CCFFFFFF'))
            + b.shape(f'Glow {s}', 0, 0, oval(84, 110) + fill(('r', 4, 62, 62, [('B3FF8A7D', 0), ('00FF6A5C', 1)])))
            + b.shape(f'Dot {s}', 0, 0, oval(84, 110) + fill(INK)) + '</Node>', 'scaleX="0" scaleY="0"')
        smile = b.shape(f'Smile {s}', 0, -8, curve([(-32, 20, Z, (10, -52)), (32, 20, (-10, -52), Z)], False) + stroke(INK, 15), 'opacity="0"')
        nap = b.shape(f'Nap {s}', 0, 14, curve([(-34, -6, Z, (12, 34)), (34, -6, (-12, 34), Z)], False) + stroke('FFE4E6F2', 13), 'opacity="0"')
        return b.node(f'Eye {s}', x, 0, nap + b.node(f'Ball {s}', 0, 0, smile + pupil + bar))
    def wing(b, s, m):
        return b.node(f'Wing {s}', m * 232, 16, b.shape(f'Feather {s}', 0, 0, curve(WING) + fill(('v', -40, 146, ['FF7C82A0', 'FF4B4E62', 'FF33354A'])) + stroke(('v', -40, 146, ['66FFFFFF', '1AFFFFFF']), 4)), f'scaleX="{m}"')
    def mouth(b):
        """The open beak seen from the front: a coral lip round a dark mouth, or round the app in the opening."""
        inner = '' if b.opening else b.shape('Tongue', 0, 22, oval(72, 46) + fill('FFFF8F8A')) + b.shape('Throat', 0, 0, curve(GAPE) + fill(('v', -52, 55, ['FF3A0D16', 'FF7A1F2B'])))
        return b.node('Mouth', 0, 30, inner + b.shape('Lip', 0, 0, curve(LIP) + fill(('v', -70, 74, ['FFFF7466', 'FFE24A3A']))), 'scaleX="0" scaleY="0"')
    def hat(b):
        return b.node('Hat', 0, 0, b.node('Hat Look', 0, 0, b.look('0:924', '0:925') + b.node('Tuft', 0, -246,
            b.shape('Stem', 44, -108, curve([(0, 8, Z, (-2, -16)), (15, -30, (-14, 4), Z)], False) + stroke('FFD8453A', 14))
            + b.shape('Sheen', -30, -66, oval(120, 34, 'rotation="-0.42"') + soft('80FFFFFF', 22))
            + b.shape('Beret', 0, 0, curve(BERET) + fill(('r', -20, -96, 210, ['FFFF9C90', CORAL, 'FFE04A3B'])))
            + b.shape('Band', 0, 14, curve([(-106, 8, Z, (24, -24)), (106, 8, (-24, -24), (-20, 26)), (-106, 8, (20, 26), Z)]) + fill('FFB9352A')), 'rotation="-0.1"')))
    def film(b):
        """A strip of film the bird works on, pulled past the beak."""
        frames = ''.join(b.shape(f'Frame {k}', -450 + k * 130, 0, rect(100, 62, 10) + fill([('v', -31, 31, ['FFFF9184', CORAL]), ('v', -31, 31, ['FF9CC3FF', BLUE])][k % 2])) for k in range(8))
        holes = ''.join(b.shape(f'Holes {k}', 0, y, curve([(-585, 0, Z, Z), (585, 0, Z, Z)], False) + f'<Stroke thickness="11" name="Line">{paint("E6FFFFFF")}<DashPath name="Dash"><Dash length="14" name="On"/><Dash length="12" name="Off"/></DashPath></Stroke>') for k, y in enumerate((-44, 44)))
        strip = b.node('Reel', 0, 0, frames + holes + b.shape('Strip', 0, 0, rect(1170, 116, 4) + fill('FF1A1B22')))
        gate = b.shape('Gate', 0, 0, rect(556, 116, 16))
        return b.node('Film', 0, 158, b.shape('Snip Line', 0, 0, rect(6, 150, 3) + fill(WHITE), 'opacity="0"') + b.shape('Film Edge', 0, 0, rect(556, 116, 16) + stroke('40FFFFFF', 4)) + b.node('Gated', 0, 0, b.clip('Gate') + gate + strip), 'scaleX="0" scaleY="0"')
    def art(b):
        spark = ''.join(b.shape(f'Spark {k}', 0, -60, (tri(22, 5) if k % 2 else rect(14, 40, 6)) + fill([CORAL, WHITE, GOLD, BLUE][k % 4]), 'scaleX="0" scaleY="0"') for k in range(12))
        naps = ''.join(b.shape(f'Zed {k}', 190, -250, curve([(-18, -20, Z, Z), (18, -20, Z, Z), (-18, 20, Z, Z), (18, 20, Z, Z)], False) + stroke('FFE4E6F2', 11), 'opacity="0"') for k in range(3))
        body = b.shape('Body', 0, 0, curve(BODY) + fill(('r', -70, -190, 520, [('FF8A90B0', 0), ('FF565A74', .42), ('FF2C2E3E', 1)])))
        rim = b.shape('Rim', 0, 0, curve(BODY) + stroke(('h', -262, 262, [('A6A9C8FF', 0), ('26FFFFFF', .4), ('26FFFFFF', .62), ('B3FF8A7D', 1)]), 6))
        belly = b.node('Belly Look', 0, 0, b.look('0:926', '0:927') + b.shape('Belly', 0, 0, curve(BELLY) + fill(('v', 78, 276, ['FFF6EFEA', 'FFCFC6CC']))))
        tail = b.node('Tail', 150, 214, b.shape('Tail Feather', 0, 0, curve([(-40, -30, Z, (40, -10)), (128, 6, (-30, -34), (-4, 22)), (92, 30, (16, 0), (-10, 26)), (-30, 46, (60, 14), Z)]) + fill(('h', -40, 128, ['FF33354A', 'FF50546C'])) + stroke('26FFFFFF', 4)))
        foot = lambda s, x: b.shape(f'Foot {s}', x, 268, curve(FOOT) + fill(('v', -18, 32, ['FFFF9184', 'FFE9503F'])))
        costume = lambda n, inner: b.node(n, 0, 0, inner, 'scaleX="0" scaleY="0"')
        cheek = lambda s, x: b.shape(f'Cheek {s}', x, 74, oval(74, 46) + soft('B3FF6A5C', 16))
        play = b.shape('Shine', 0, 0, tri(102, 16) + fill(('h', -60, 90, [('59FFFFFF', 0), ('00FFFFFF', .45), ('40B02A1E', 1)])), 'opacity="0"') \
            + b.shape('Play', 0, 0, tri(102, 16, ids=[b.i(f'Corner {k}') for k in range(3)]) + fill(CORAL))
        face = b.node('Face', 0, 0, b.look('0:922', '0:923') + b.node('Beak', 0, -104, play, f'rotation="{PI / 2:.4f}"') + b.mouth() + b.eye('L', -142) + b.eye('R', 142) + costume('Cheeks', cheek('L', -186) + cheek('R', 186)))
        hole = b.shape('Hole', 0, 30, rect(40000, 40000, 0) + curve(GAPE, at=f'id="{b.i("HolePath")}" scaleX="0" scaleY="0"')) if b.opening else ''
        bird = b.node('Mark', 0, 0, f'<Node x="0" y="0" name="Lean" id="{b.i("Lean")}">{b.look("0:928", turn="1")}' + hole + b.hat() + face + costume('Front', b.wing('L', -1) + b.wing('R', 1)) + ('' if b.opening else b.film())
            + costume('Back', belly + rim + body + foot('L', -96) + foot('R', 96) + tail) + '</Node>')
        rings = ''.join(b.shape(f'Ring {k}', 0, 0, oval(200, 200) + f'<Stroke thickness="10" name="Line" id="{b.i(f"RingLine {k}")}">{paint(c)}</Stroke>', 'scaleX="0" scaleY="0"') for k, c in enumerate((CORAL, WHITE)))
        word = ''.join(b.shape(f'Letter {k}', x, 0, p + stroke(WHITE, 62, f'<TrimPath start="0" end="0" name="Trim" id="{b.i(f"Trim {k}")}"/>'), 'opacity="0"') for k, (x, p) in enumerate(letters())) if b.opening else ''
        ground = b.shape('Ground', 0, 300, oval(430, 46) + soft('33AEB6E0', 26), 'scaleX="0" scaleY="0"')
        body = naps + b.node('Sparks', 0, 0, spark) + b.node('Shift', 0, 0, word + b.node('Hop', 0, 250, b.node('Breath', 0, 0, b.node('Up', 0, -250, bird)))) + rings + ground
        zoom = b.node('Zoom', 0, 0, body)
        if not b.opening: return b.node('Stage', b.w / 2, b.h - 326, zoom)
        glow = b.shape('Aura', 0, 0, oval(1300, 1300) + fill(('r', 0, 0, 640, [('66FF6A5C', 0), ('1FFF6A5C', .5), ('00FF6A5C', 1)])), 'opacity="0"') + b.shape('Aura Cool', 0, 200, oval(1800, 1800) + fill(('r', 0, 0, 900, [('4D4C63B8', 0), ('004C63B8', 1)])), 'opacity="0"')
        return b.node('Stage', b.w / 2, b.h / 2, b.clip('Hole', 'fillRule="evenOdd"') + zoom + glow + b.shape('Night', 0, 0, rect(6000, 6000, 0) + fill('FF000000')))

    # ---- the rest pose, and the plain M
    REST = {('Beak', 'x'): 0, ('Beak', 'y'): 0, ('Beak', 'rotation'): PI / 2, ('Beak', 'scaleX'): .74, ('Beak', 'scaleY'): .84, ('Shine', 'opacity'): 1, ('Mouth', 'scaleX'): 0, ('Mouth', 'scaleY'): 0, ('Mouth', 'y'): 30,
            **{(n, p): 1 for n in ('Front', 'Hat', 'Cheeks', 'Back', 'Hop', 'Zoom', 'Ground') for p in ('scaleX', 'scaleY')},
            ('Hat', 'y'): 0, ('Hat', 'x'): 0, ('Hat', 'rotation'): 0, ('Mark', 'rotation'): 0, ('Mark', 'y'): 0, ('Mark', 'x'): 0, ('Hop', 'y'): 250, ('Hop', 'x'): 0, ('Hop', 'rotation'): 0, ('Zoom', 'y'): 0, ('Shift', 'x'): 0,
            ('Tail', 'rotation'): 0, ('Tuft', 'rotation'): -.1, ('Foot L', 'y'): 268, ('Foot R', 'y'): 268, ('Tail', 'x'): 150,
            **{(f'{n} {s}', p): v for s, m in (('L', -1), ('R', 1)) for n, p, v in (('Eye', 'x', m * 112), ('Eye', 'y', -40), ('Eye', 'opacity', 1), ('Ball', 'opacity', 1), ('BarPath', 'height', 194), ('BarPath', 'width', 122), ('BarPath', 'cornerRadiusTL', 56),
                ('Pupil', 'scaleX', 1), ('Pupil', 'scaleY', 1), ('Pupil', 'opacity', 1), ('Pupil', 'x', -m * 5), ('Pupil', 'y', -8), ('Smile', 'opacity', 0), ('Nap', 'opacity', 0), ('Wing', 'rotation', 0), ('Wing', 'y', 16))},
            **{(f'Corner {k}', 'radius'): 16 for k in range(3)}, **{(f'Spark {k}', p): 0 for k in range(12) for p in ('scaleX', 'scaleY')},
            **{(f'Ring {k}', p): 0 for k in range(2) for p in ('scaleX', 'scaleY')}}
    BIRD_ONLY = {('Film', 'scaleX'): 0, ('Film', 'scaleY'): 0, ('Snip Line', 'opacity'): 0, ('Reel', 'x'): 0, **{(f'Zed {k}', 'opacity'): 0 for k in range(3)}}
    LOGO = {('Beak', 'y'): -104, ('Beak', 'scaleX'): 1, ('Beak', 'scaleY'): 1, ('Shine', 'opacity'): 0, **{(n, p): 0 for n in ('Front', 'Hat', 'Cheeks', 'Back', 'Ground') for p in ('scaleX', 'scaleY')},
            **{(f'{n} {s}', p): v for s, x in (('L', -142), ('R', 142)) for n, p, v in (('Eye', 'x', x), ('Eye', 'y', 0), ('BarPath', 'width', 90), ('BarPath', 'cornerRadiusTL', 28), ('BarPath', 'height', 310), ('Pupil', 'scaleX', 0), ('Pupil', 'scaleY', 0))}}

    def anim(b, name, dur, keys, pose=None, loop=False, bare=False):
        rest = {**b.REST, **({} if b.opening else b.BIRD_ONLY), **(pose or {})}
        every = {} if bare else {k: [(0, v, HOLD)] for k, v in rest.items()}
        every.update(keys)
        b.length[name] = dur
        objects = {}
        for (o, p), ks in every.items():
            ks = [k for n, k in enumerate(ks) if k[0] <= dur and (n + 1 == len(ks) or ks[n + 1][0] != k[0])]   # the later of two at once
            if [f for f, _, _ in ks] != sorted({f for f, _, _ in ks}): raise SystemExit(f'{name}: {o} {p} keys out of order {[f for f, _, _ in ks]}')
            objects.setdefault(o, []).append((p, ks))
        s = f'<LinearAnimation loopValue="{"loop" if loop else "oneShot"}" duration="{dur}" name="{name}" id="{b.i("A " + name)}">'
        for o, ps in objects.items():
            if o not in b.ids: raise SystemExit(f'{name}: nothing is called {o}')
            s += f'<KeyedObject objectId="{b.i(o)}">'
            for p, ks in ps:
                s += f'<KeyedProperty property="{p}">' + ''.join(
                    f'<KeyFrameDouble value="{v:.5g}" frame="{f}" interpolationType="hold"/>' if e is None or n == len(ks) - 1 else
                    f'<KeyFrameDouble value="{v:.5g}" frame="{f}" interpolationType="cubic"><CubicEaseInterpolator x1="{e[0]}" y1="{e[1]}" x2="{e[2]}" y2="{e[3]}"/></KeyFrameDouble>' for n, (f, v, e) in enumerate(ks)) + '</KeyedProperty>'
            s += '</KeyedObject>'
        b.anims.append(s + '</LinearAnimation>')
    def two(b, n, ks): return {(n, 'scaleX'): ks, (n, 'scaleY'): ks}
    def both(b, n, p, f): return {(f'{n} {s}', p): f(m) for s, m in (('L', -1), ('R', 1))}
    def squash(b, *ks):
        """(frame, height, ease): the width answers so the bird keeps its size."""
        return {('Hop', 'scaleY'): [(f, v, e) for f, v, e in ks], ('Hop', 'scaleX'): [(f, 1 + (1 - v) * .75, e) for f, v, e in ks]}
    def ring(b, k, t, size, d=34):
        return {**b.two(f'Ring {k}', [(0, 0, HOLD), (t, .5, OUT), (t + d, size, SOFT)]), (f'RingLine {k}', 'thickness'): [(0, 12, HOLD), (t, 26, OUT), (t + d, 0, SOFT)]}
    def burst(b, t, reach=330, life=56, y0=-60):
        k = {}
        for q in range(12):
            a = -PI / 2 + (q - 5.5) * .37; d = reach + (q * 7 % 4) * 26; x, y = d * math.cos(a), y0 + d * .9 * math.sin(a); late = t + q * 5 % 4
            k.update(b.two(f'Spark {q}', [(0, 0, HOLD), (late, 0, BACK), (late + 12, 1.25, SOFT), (late + life - 20, 1, IN), (late + life, 0, SOFT)]))
            k[(f'Spark {q}', 'x')] = [(0, 0, HOLD), (late, 0, OUT), (late + life, x, SOFT)]
            k[(f'Spark {q}', 'y')] = [(0, y0, HOLD), (late, y0, RISE), (late + 24, y, FALL), (late + life, y + 130, SOFT)]
            k[(f'Spark {q}', 'rotation')] = [(0, 0, HOLD), (late, 0, OUT), (late + life, (q % 2 * 2 - 1) * (3 + q % 3), SOFT)]
        return k
    def gape(b, *ks):
        """(frame, how open 0 to 1, ease): the upper beak swings up until it points at the hat, the lower one drops."""
        lerp = lambda a, z: [(f, a + (z - a) * v, e) for f, v, e in ks]
        return {('Beak', 'y'): lerp(0, -46), ('Beak', 'scaleX'): lerp(.74, -.42), ('Beak', 'scaleY'): lerp(.84, .99), ('Mouth', 'scaleX'): lerp(.8, 1), ('Mouth', 'scaleY'): lerp(0, 1), ('Mouth', 'y'): lerp(-30, 42)}

    # ---- M to bird
    def form(b, t):
        """A ball drops, lands, turns into the play button, and the pause bars burst out of it into the M."""
        k = {('Hop', 'y'): [(0, -330, (.4, .2, .9, .7)), (t, 250, RISE), (t + 11, 140, FALL), (t + 22, 250, SOFT)],
             **b.squash((0, 1.3, SOFT), (t - 3, 1.25, OUT), (t + 2, .55, OUT), (t + 11, 1.12, SOFT), (t + 21, 1.05, OUT), (t + 25, .8, OUT), (t + 34, 1.06, SOFT), (t + 44, 1, SOFT)),
             **{(f'Corner {q}', 'radius'): [(0, 90, HOLD), (t + 2, 90, IO), (t + 20, 16, SOFT)] for q in range(3)},
             ('Beak', 'rotation'): [(0, -2.5 * PI, HOLD), (t, -2.5 * PI, IO), (t + 22, 0, SOFT)] + spring(t + 26, 0, PI / 2, 40, .7),
             ('Beak', 'y'): [(0, 0, HOLD)] + spring(t + 26, 0, -104, 36, .5),
             **b.two('Beak', [(0, 1.1, HOLD), (t + 2, 1.1, OUT), (t + 18, 1.55, SOFT), (t + 26, 1.3, BACK), (t + 44, 1, SOFT)])}
        go = t + 26
        k.update(b.both('Eye', 'x', lambda m: [(0, 0, HOLD)] + spring(go, m * 20, m * 142, 38, .8)))
        k.update(b.both('Eye', 'opacity', lambda m: [(0, 0, HOLD), (go, 1, HOLD)]))
        k.update(b.both('BarPath', 'height', lambda m: [(0, 90, HOLD)] + spring(go, 90, 310, 46, 1.1)))
        return k
    def join(b, k, more):
        """Adds later keys to moves already there."""
        for p, ks in more.items():
            have = k.get(p)
            if have: ks = [x for x in have if x[0] < ks[1 if ks[0][0] == 0 and len(ks) > 1 else 0][0]] + ks[1 if ks[0][0] == 0 and len(ks) > 1 else 0:]
            k[p] = ks
        return k
    def wake(b, t, k, drop):
        """The bars blink, a body fills out behind them, and the beret falls on from above."""
        z = lambda a, v, late=0, d=40, s=.8: [(0, a, HOLD)] + spring(t + late, a, v, d, s)
        m = {**b.two('Back', z(0, 1, 4, 46, .4)), **b.two('Front', z(0, 1, 14, 40)), **b.two('Cheeks', z(0, 1, 26, 34)), **b.two('Ground', z(0, 1, 8, 34, 0)),
             ('Beak', 'y'): z(-104, 0, 4), ('Beak', 'scaleX'): z(1, .74, 4), ('Beak', 'scaleY'): z(1, .84, 4), ('Shine', 'opacity'): [(0, 0, HOLD), (t + 8, 0, SOFT), (t + 26, 1, SOFT)],
             ('Tail', 'rotation'): [(0, 0, HOLD)] + kick(t + 30, 0, -.45, 60)}
        for s, d in (('L', -1), ('R', 1)):
            m[(f'Eye {s}', 'x')] = z(d * 142, d * 112, 4); m[(f'Eye {s}', 'y')] = z(0, -40, 4); m[(f'BarPath {s}', 'width')] = z(90, 122, 4); m[(f'BarPath {s}', 'cornerRadiusTL')] = [(0, 28, HOLD), (t, 28, SOFT), (t + 14, 56, SOFT)]
            m[(f'BarPath {s}', 'height')] = [(0, 310, HOLD), (t, 310, IN), (t + 12, 22, OUT)] + spring(t + 15, 22, 194, 40, .9)
            m.update({(f'Pupil {s}', p): [(0, 0, HOLD)] + spring(t + 16, 0, 1, 36) for p in ('scaleX', 'scaleY')})
            # it looks up at the falling hat, then straight ahead
            m[(f'Pupil {s}', 'y')] = [(0, -8, HOLD), (t + 24, -8, OUT), (t + 34, -30, SOFT), (drop + 4, -30, OUT), (drop + 18, -8, SOFT)]
        hit = drop
        m.update(b.two('Hat', [(0, 0, HOLD), (t + 20, 1, HOLD)]))
        m[('Hat', 'y')] = [(0, -760, HOLD), (t + 20, -760, FALL), (hit, 14, RISE), (hit + 10, -46, FALL), (hit + 20, 0, SOFT)]
        m[('Hat', 'rotation')] = [(0, -.7, HOLD), (t + 20, -.7, SOFT), (hit, .08, OUT), (hit + 10, -.09, SOFT), (hit + 22, 0, SOFT)]
        m[('Tuft', 'rotation')] = [(0, -.1, HOLD)] + kick(hit, -.1, .12, 40)
        m.update(b.squash((0, 1, HOLD), (hit - 2, 1, OUT), (hit + 5, .84, OUT), (hit + 16, 1.07, SOFT), (hit + 28, .98, SOFT), (hit + 40, 1, SOFT)))
        return b.join(k, m)
    def through(b, t, k, base):
        """A breath in, the beak opens onto the app, and the camera flies in."""
        g = b.gape((0, 0, HOLD), (t, 0, OUT), (t + 5, 0, BACK), (t + 22, 1, SOFT))
        for p in (('Beak', 'y'), ('Beak', 'scaleX'), ('Beak', 'scaleY')): g[p] = g[p][1:]
        b.join(k, g)
        b.join(k, {p: v[:1] + v[1:] for p, v in b.squash((t - 14, 1, SOFT), (t, .9, OUT), (t + 14, 1.08, SOFT), (t + 30, 1.02, SOFT)).items()})
        b.join(k, b.both('Wing', 'rotation', lambda m: [(t - 12, 0, SOFT), (t, m * .25, BACK), (t + 18, -m * 1.1, SOFT)]))
        b.join(k, b.both('Pupil', 'y', lambda m: [(t, -8, OUT), (t + 14, 10, SOFT)]))
        b.join(k, {(f'{n}', p): [(t + 4, 1, OUT), (t + 18, 1.14, SOFT)] for n in ('Pupil L', 'Pupil R') for p in ('scaleX', 'scaleY')})
        for p in ('scaleX', 'scaleY'): k[('HolePath', p)] = [(0, 0, HOLD), (t + 5, .8 * (p == 'scaleX'), BACK), (t + 22, 1, SOFT)]
        k[('Hole', 'y')] = [(0, -30, HOLD), (t + 5, -30, BACK), (t + 22, 42, SOFT)]
        go, end, top = t + 16, t + 48, 24
        z = [(go, base, IN), (end, top, SOFT)]
        b.join(k, b.two('Zoom', z))
        # keep the mouth, about 36 below the middle, in the centre as it grows
        b.join(k, {('Zoom', 'y'): [(go - 14, 26, SOFT), (go, 26, IN), (end, -36 * top, SOFT)]})
        k[('Aura', 'opacity')] = k[('Aura', 'opacity')][:-1] + [(go, .8, SOFT), (go + 16, 0, SOFT)]
        k[('Aura Cool', 'opacity')] = k[('Aura Cool', 'opacity')][:-1] + [(go, 1, SOFT), (go + 16, 0, SOFT)]
        return end

    def opening_moves(b):
        for name, quick in (('Full', False), ('Quick', True)):
            t = 20 if not quick else 15
            k = b.form(t); burst = t + 26
            k.update(b.ring(0, t, 2.6)); k.update(b.ring(1, burst, 4.6, 40))
            k[('Ring 0', 'y')] = [(0, 150, HOLD)]; k[('Ring 0', 'scaleY')] = [(f, v * .26, e) for f, v, e in k[('Ring 0', 'scaleY')]]   # a ripple on the floor
            wake = 200 if not quick else 56
            hit = wake + (48 if not quick else 34)
            size = .8
            if quick: k.update(b.two('Zoom', [(0, .8, HOLD)])); k[('Zoom', 'y')] = [(0, 0, HOLD), (wake, 0, SOFT), (wake + 24, 26, SOFT)]
            else:
                w = 86; mid = -(WIDE - 187) / 2; small = .56; back = wake - 26
                k.update(b.two('Zoom', [(0, .8, HOLD), (w, .8, IO), (w + 34, small, SOFT), (back, small, IO), (back + 34, size, SOFT)]))
                k[('Zoom', 'y')] = [(0, 0, HOLD), (wake, 0, SOFT), (wake + 24, 26, SOFT)]
                k[('Shift', 'x')] = [(0, 0, HOLD), (w, 0, IO), (w + 34, mid, SOFT), (back, mid, IO), (back + 34, 0, SOFT)]
                k[('Mark', 'rotation')] = [(0, 0, HOLD), (w, 0, SOFT), (w + 14, -.07, SOFT), (w + 32, .035, SOFT), (w + 46, 0, SOFT), (back, 0, SOFT), (back + 14, .07, SOFT), (back + 32, -.03, SOFT), (back + 44, 0, SOFT)]
                for q in range(6):
                    a, z = w + 12 + q * 6, back - 6 + (5 - q) * 3
                    k[(f'Letter {q}', 'opacity')] = [(0, 0, HOLD), (a, 1, HOLD), (z + 18, 0, HOLD)]
                    k[(f'Trim {q}', 'end')] = [(0, 0, HOLD), (a, .001, IO), (a + 34, 1, HOLD)]
                    k[(f'Trim {q}', 'start')] = [(0, 0, HOLD), (z, 0, IO), (z + 18, .999, SOFT)]
                    k[(f'Letter {q}', 'y')] = [(0, 40, HOLD)] + spring(a, 40, 0, 44)
            k[('Aura', 'opacity')] = [(0, 0, SOFT), (t, .25, OUT), (burst, .3, OUT), (burst + 8, 1, SOFT), (burst + 60, .55, SOFT), (hit, .8, SOFT)]
            k[('Aura Cool', 'opacity')] = [(0, 0, SOFT), (burst, 0, SOFT), (burst + 50, 1, SOFT)]
            b.wake(wake, k, hit)
            sparks = b.burst(hit, 380, 50, -230); k.update(sparks)
            if quick: dive = hit + 30
            else:
                g = hit + 26
                b.join(k, {('Wing R', 'rotation'): [(g, 0, OUT), (g + 14, -2.5, SOFT), (g + 24, -1.95, SOFT), (g + 34, -2.5, SOFT), (g + 44, -1.95, SOFT), (g + 54, -2.5, SOFT), (g + 68, 0, SOFT)],
                           ('Mark', 'rotation'): [(g, 0, SOFT), (g + 16, -.09, SOFT), (g + 52, -.09, SOFT), (g + 68, 0, SOFT)]})
                b.join(k, b.both('Pupil', 'opacity', lambda m: [(g + 10, 1, SOFT), (g + 13, 0, SOFT), (g + 50, 0, SOFT), (g + 53, 1, SOFT)]))
                b.join(k, b.both('Smile', 'opacity', lambda m: [(0, 0, HOLD), (g + 10, 0, SOFT), (g + 13, 1, SOFT), (g + 50, 1, SOFT), (g + 53, 0, SOFT)]))
                dive = g + 76
            end = b.through(dive, k, size)
            # the M blinks once before it wakes: somebody is in there
            if not quick: k.update({(f'Eye {s}', 'scaleY'): [(0, 1, HOLD)] + shut(146) + shut(hit + 92) for s in 'LR'})
            b.anim(name, end + 2, k, b.LOGO)

    # ---- everything the bird does in the app
    def moves(b):
        A = b.anim
        A('Breathe', 200, {('Breath', 'scaleY'): [(0, 1, SOFT), (100, 1.024, SOFT), (200, 1, SOFT)], ('Breath', 'scaleX'): [(0, 1, SOFT), (100, .988, SOFT), (200, 1, SOFT)]}, bare=True, loop=True)
        lid = [(0, 1, SOFT)] + shut(150) + shut(290) + shut(312) + [(430, 1, SOFT)]
        A('Blink', 430, {(f'Eye {s}', 'scaleY'): lid for s in 'LR'}, bare=True, loop=True)
        A('Eyes Open', 60, {(f'Eye {s}', 'scaleY'): [(0, 1, HOLD)] for s in 'LR'}, bare=True, loop=True)
        if b.opening: return b.opening_moves()
        L = b.LOGO
        A('Logo', 60, {}, L)
        A('Logo Busy', 100, {('Beak', 'rotation'): [(0, PI / 2, SOFT), (8, PI / 2 - .25, IO), (54, PI / 2 + 2 * PI + .16, SOFT), (68, PI / 2 + 2 * PI, SOFT)],
                             **{(f'BarPath {s}', 'height'): [(0, 310, HOLD)] + [(o, 310, SOFT), (o + 14, 210, SOFT), (o + 32, 330, SOFT), (o + 46, 310, SOFT)] for s, o in (('L', 16), ('R', 26))}}, L, True)
        A('Wake', 92, b.wake(0, {}, 44), L)
        breeze = lambda m: [(0, 0, SOFT), (75, m * .1, SOFT), (150, 0, SOFT), (225, m * .1, SOFT), (300, 0, SOFT)]
        sway = {('Tuft', 'rotation'): [(0, -.1, SOFT), (90, -.065, SOFT), (200, -.13, SOFT), (300, -.1, SOFT)], ('Mark', 'rotation'): [(0, 0, SOFT), (75, .012, SOFT), (225, -.012, SOFT), (300, 0, SOFT)],
                **b.both('Wing', 'rotation', lambda m: breeze(-m)), ('Tail', 'rotation'): [(0, 0, SOFT), (40, 0, SOFT), (50, -.22, SOFT), (60, .1, SOFT), (70, -.16, SOFT), (84, 0, SOFT), (300, 0, SOFT)]}
        A('Idle', 220, {**sway, **b.both('Wing', 'rotation', lambda m: [(0, 0, SOFT), (110, -m * .1, SOFT), (220, 0, SOFT)]), ('Tuft', 'rotation'): [(0, -.1, SOFT), (70, -.065, SOFT), (150, -.13, SOFT), (220, -.1, SOFT)], ('Mark', 'rotation'): [(0, 0, SOFT), (55, .012, SOFT), (165, -.012, SOFT), (220, 0, SOFT)]})
        glance = lambda m: [(0, -m * 5, SOFT), (8, -m * 5, OUT), (20, -26 - m * 4, SOFT), (62, -26 - m * 4, IO), (78, 26 - m * 4, SOFT), (122, 26 - m * 4, IO), (138, -m * 5, SOFT)]
        A('Glance', 150, {**b.both('Pupil', 'x', glance), ('Mark', 'rotation'): [(0, 0, SOFT), (26, -.07, SOFT), (62, -.07, SOFT), (88, .07, SOFT), (122, .07, SOFT), (146, 0, SOFT)], ('Tuft', 'rotation'): [(0, -.1, SOFT), (32, -.04, SOFT), (66, -.04, SOFT), (94, -.17, SOFT), (128, -.17, SOFT), (150, -.1, SOFT)]})
        A('Fix Hat', 130, {('Wing R', 'rotation'): [(0, 0, SOFT), (8, .14, OUT), (30, -2.75, SOFT), (44, -2.6, SOFT), (56, -2.8, SOFT), (68, -2.6, SOFT), (92, .08, SOFT), (104, 0, SOFT)],
            ('Hat', 'rotation'): [(0, 0, SOFT), (30, 0, SOFT), (42, .15, SOFT), (56, -.13, SOFT), (68, .05, SOFT), (82, 0, SOFT)], ('Hat', 'y'): [(0, 0, SOFT), (30, 0, SOFT), (42, -16, SOFT), (68, -10, SOFT), (80, 6, SOFT), (90, 0, SOFT)],
            **b.both('Pupil', 'y', lambda m: [(0, -8, SOFT), (18, -8, OUT), (30, -30, SOFT), (74, -30, OUT), (90, -8, SOFT)]), **b.both('Pupil', 'x', lambda m: [(0, -m * 5, SOFT), (18, -m * 5, OUT), (30, 14 - m * 5, SOFT), (74, 14 - m * 5, OUT), (90, -m * 5, SOFT)]),
            ('Mark', 'rotation'): [(0, 0, SOFT), (30, -.05, SOFT), (74, -.05, SOFT), (96, 0, SOFT)]})
        A('Shuffle', 96, {('Hop', 'rotation'): [(0, 0, SOFT), (12, -.08, SOFT), (30, .08, SOFT), (48, -.08, SOFT), (66, .08, SOFT), (84, 0, SOFT)], ('Foot R', 'y'): [(0, 268, SOFT), (12, 244, SOFT), (24, 268, SOFT), (36, 268, SOFT), (48, 244, SOFT), (60, 268, SOFT)],
            ('Foot L', 'y'): [(0, 268, SOFT), (18, 268, SOFT), (30, 244, SOFT), (42, 268, SOFT), (54, 268, SOFT), (66, 244, SOFT), (78, 268, SOFT)], ('Tuft', 'rotation'): [(0, -.1, SOFT), (18, 0, SOFT), (36, -.2, SOFT), (54, 0, SOFT), (72, -.2, SOFT), (94, -.1, SOFT)],
            **b.both('Wing', 'rotation', lambda m: [(0, 0, SOFT), (12, -m * .5, SOFT), (30, -m * .2, SOFT), (48, -m * .5, SOFT), (66, -m * .2, SOFT), (88, 0, SOFT)]), ('Tail', 'rotation'): [(0, 0, SOFT), (14, -.3, SOFT), (32, .2, SOFT), (50, -.3, SOFT), (68, .2, SOFT), (88, 0, SOFT)]})
        smile = lambda a, z: {**b.both('Pupil', 'opacity', lambda m: [(0, 1, SOFT), (a, 1, SOFT), (a + 3, 0, SOFT), (z, 0, SOFT), (z + 3, 1, SOFT)]), **b.both('Smile', 'opacity', lambda m: [(0, 0, SOFT), (a, 0, SOFT), (a + 3, 1, SOFT), (z, 1, SOFT), (z + 3, 0, SOFT)])}
        A('Wave', 108, {('Wing R', 'rotation'): [(0, 0, SOFT), (7, .22, OUT), (22, -2.65, SOFT), (34, -2.05, SOFT), (46, -2.65, SOFT), (58, -2.05, SOFT), (70, -2.6, SOFT), (92, .1, SOFT), (104, 0, SOFT)],
            ('Mark', 'rotation'): [(0, 0, SOFT), (7, .03, SOFT), (24, -.1, SOFT), (70, -.09, SOFT), (92, .02, SOFT), (106, 0, SOFT)], ('Tuft', 'rotation'): [(0, -.1, SOFT), (12, -.18, SOFT), (30, .02, SOFT), (72, -.04, SOFT), (96, -.16, SOFT), (108, -.1, SOFT)],
            **b.squash((0, 1, SOFT), (7, .95, OUT), (20, 1.04, SOFT), (40, 1, SOFT)), **smile(18, 74)})
        # the big one: crouch, jump with the beret flying off, land, and it drops back on
        A('Cheer', 134, {**b.squash((0, 1, OUT), (12, .76, OUT), (22, 1.14, SOFT), (36, 1.02, SOFT), (50, 1.08, OUT), (56, .8, OUT), (68, 1.05, SOFT), (80, 1, SOFT), (90, 1, OUT), (95, .86, OUT), (106, 1.05, SOFT), (120, 1, SOFT)),
            ('Hop', 'y'): [(0, 250, HOLD), (14, 250, RISE), (33, 130, FALL), (52, 250, SOFT)], ('Hop', 'rotation'): [(0, 0, SOFT), (14, 0, SOFT), (24, -.1, SOFT), (42, .09, SOFT), (54, 0, SOFT)],
            **b.two('Ground', [(0, 1, SOFT), (14, 1.08, RISE), (33, .6, FALL), (52, 1.1, SOFT), (66, 1, SOFT)]),
            ('Hat', 'y'): [(0, 0, OUT), (12, 10, HOLD), (18, 10, RISE), (54, -190, FALL), (90, 12, RISE), (98, -18, FALL), (106, 0, SOFT)], ('Tuft', 'rotation'): [(0, -.1, SOFT), (12, .02, SOFT), (18, 0, (.2, .3, .8, .7)), (90, 2 * PI - .1, OUT), (98, 2 * PI + .04, SOFT), (110, 2 * PI - .14, SOFT), (122, 2 * PI - .1, SOFT)],
            **b.both('Wing', 'rotation', lambda m: [(0, 0, OUT), (12, m * .35, OUT), (24, -m * 2.55, SOFT), (33, -m * 1.7, SOFT), (42, -m * 2.5, SOFT), (54, -m * 1.6, SOFT), (66, -m * 2.5, SOFT), (90, -m * 2.3, SOFT), (112, m * .1, SOFT), (124, 0, SOFT)]),
            **{(f'Foot {s}', 'y'): [(0, 268, SOFT), (16, 268, OUT), (28, 292, SOFT), (50, 268, SOFT)] for s in 'LR'}, **smile(14, 112), **b.burst(22)})
        # working: film runs past and the beak snips it
        step = lambda f, x: [(f, x, IO), (f + 34, x - 130, SOFT)]
        bite = lambda f: [(f, 0, OUT), (f + 8, .55, IN), (f + 14, 0, SOFT)]
        busy = {**b.two('Film', [(0, 1, HOLD)]), ('Reel', 'x'): step(0, 130) + [(60, 0, IO), (94, -130, SOFT), (120, -130, SOFT)],
            ('Snip Line', 'opacity'): [(0, 0, HOLD), (47, 0, HOLD), (48, 1, SOFT), (58, 0, SOFT), (107, 0, HOLD), (108, 1, SOFT), (118, 0, SOFT)],
            **b.gape((0, 0, SOFT), (32, 0, OUT), (41, .5, IN), (48, 0, SOFT), (92, 0, OUT), (101, .5, IN), (108, 0, SOFT)),
            ('Mark', 'y'): [(0, 0, SOFT), (34, -8, SOFT), (48, 16, OUT), (60, 0, SOFT), (94, -8, SOFT), (108, 16, OUT), (120, 0, SOFT)], ('Mark', 'rotation'): [(0, 0, SOFT), (18, -.035, SOFT), (48, 0, SOFT), (78, .035, SOFT), (108, 0, SOFT)],
            ('Tuft', 'rotation'): [(0, -.1, SOFT), (36, -.12, SOFT), (54, -.02, SOFT), (66, -.13, SOFT), (96, -.12, SOFT), (112, -.02, SOFT), (120, -.1, SOFT)],
            **b.both('Wing', 'rotation', lambda m: [(0, m * .12, SOFT), (17, m * .3, SOFT), (34, m * .12, SOFT), (60, m * .12, SOFT), (77, m * .3, SOFT), (94, m * .12, SOFT)]),
            **b.both('Pupil', 'y', lambda m: [(0, 16, HOLD)]), **b.both('Pupil', 'x', lambda m: [(0, 12 - m * 5, IO), (34, -12 - m * 5, SOFT), (44, -m * 5, SOFT), (60, 12 - m * 5, IO), (94, -12 - m * 5, SOFT), (104, -m * 5, SOFT), (120, 12 - m * 5, SOFT)])}
        for q, t in ((0, 48), (3, 48), (2, 104), (5, 104)):
            side = -1 if q % 2 else 1
            busy.update(b.two(f'Spark {q}', [(0, 0, HOLD), (t, .5, OUT), (t + 6, 1, SOFT), (min(120, t + 26), 0, SOFT)])); busy[(f'Spark {q}', 'x')] = [(0, 0, HOLD), (t, side * 10, OUT), (min(120, t + 26), side * 130, SOFT)]
            busy[(f'Spark {q}', 'y')] = [(0, 100, HOLD), (t, 90, RISE), (t + 9, 20, FALL), (min(120, t + 26), 70, SOFT)]
        A('Busy', 120, busy, loop=True)
        # a video is held over the window: beak wide open, wings up, bouncing
        A('Hungry', 48, {**b.gape((0, .92, SOFT), (24, 1.04, SOFT), (48, .92, SOFT)), ('Hop', 'y'): [(0, 250, RISE), (12, 226, FALL), (24, 250, RISE), (36, 226, FALL), (48, 250, SOFT)], **b.squash((0, .95, OUT), (10, 1.05, SOFT), (24, .95, OUT), (34, 1.05, SOFT), (48, .95, SOFT)),
            **b.both('Wing', 'rotation', lambda m: [(0, -m * 1.7, SOFT), (12, -m * 2.2, SOFT), (24, -m * 1.7, SOFT), (36, -m * 2.2, SOFT), (48, -m * 1.7, SOFT)]), **b.both('Eye', 'y', lambda m: [(0, -62, HOLD)]),
            **{(f'Pupil {s}', p): [(0, 1.16, HOLD)] for s in 'LR' for p in ('scaleX', 'scaleY')}, ('Tuft', 'rotation'): [(0, -.13, SOFT), (12, -.04, SOFT), (24, -.13, SOFT), (36, -.04, SOFT), (48, -.13, SOFT)], ('Tail', 'rotation'): [(0, -.25, SOFT), (12, .15, SOFT), (24, -.25, SOFT), (36, .15, SOFT), (48, -.25, SOFT)],
            ('Hat', 'y'): [(0, -14, SOFT), (12, -22, SOFT), (24, -14, SOFT), (36, -22, SOFT), (48, -14, SOFT)]}, loop=True)
        gulp = {**b.gape((0, 1, OUT), (4, 1.1, IN), (10, 0, SOFT)), **b.squash((0, 1.04, OUT), (10, .82, OUT), (22, 1.1, SOFT), (36, .97, SOFT), (50, 1, SOFT)), ('Back', 'scaleX'): [(0, 1, SOFT), (12, 1, OUT), (24, 1.1, SOFT), (42, .98, SOFT), (54, 1, SOFT)],
            **b.both('Wing', 'rotation', lambda m: [(0, -m * 1.9, IN), (10, m * .1, OUT), (24, -m * .5, SOFT), (44, 0, SOFT)]), **smile(8, 72), ('Hat', 'y'): [(0, -18, IN), (10, 8, OUT), (20, -34, SOFT), (32, 0, SOFT)], ('Tuft', 'rotation'): [(0, -.1, SOFT)] + kick(10, -.1, .12, 44)}
        gulp.update(b.burst(12, 300, 48, 20)); A('Gulp', 80, gulp)
        # nobody around: it nods off under the beret
        z = {**b.both('Ball', 'opacity', lambda m: [(0, 0, HOLD)]), **b.both('Nap', 'opacity', lambda m: [(0, 1, HOLD)]), ('Hat', 'y'): [(0, 26, SOFT), (110, 18, SOFT), (220, 26, SOFT)], ('Hat', 'rotation'): [(0, .1, HOLD)], **b.squash((0, .93, SOFT), (110, .98, SOFT), (220, .93, SOFT)),
            ('Mark', 'rotation'): [(0, .05, SOFT), (110, .075, SOFT), (220, .05, SOFT)], **b.both('Wing', 'rotation', lambda m: [(0, m * .1, SOFT), (110, -m * .03, SOFT), (220, m * .1, SOFT)]), ('Beak', 'y'): [(0, 14, HOLD)]}
        for q in range(3):
            s = q * 62; far = .75 + q * .25
            z[(f'Zed {q}', 'opacity')] = [(0, 0, HOLD), (s, 0, SOFT), (s + 20, 1, SOFT), (s + 64, 1, SOFT), (s + 92, 0, SOFT)] if s else [(0, 0, SOFT), (20, 1, SOFT), (64, 1, SOFT), (92, 0, SOFT)]
            z[(f'Zed {q}', 'x')] = ([(0, 190, HOLD)] if s else []) + [(s, 220, SOFT), (s + 46, 286, SOFT), (s + 92, 262 + q * 24, SOFT)]
            z[(f'Zed {q}', 'y')] = ([(0, -190, HOLD)] if s else []) + [(s, -190, (.3, .3, .7, .7)), (s + 92, -370, SOFT)]
            z.update(b.two(f'Zed {q}', ([(0, far * .5, HOLD)] if s else []) + [(s, far * .5, SOFT), (s + 92, far * 1.25, SOFT)]))
        A('Doze', 220, z, loop=True)
        A('Startle', 56, {**b.squash((0, .9, OUT), (8, 1.15, SOFT), (22, .92, SOFT), (36, 1.02, SOFT), (48, 1, SOFT)), ('Hop', 'y'): [(0, 250, RISE), (10, 190, FALL), (20, 250, SOFT)], ('Hat', 'y'): [(0, 20, RISE), (12, -90, FALL), (28, 6, OUT), (38, 0, SOFT)],
            **{(f'Pupil {s}', p): [(0, .7, OUT), (10, .62, SOFT), (32, .62, BACK), (48, 1, SOFT)] for s in 'LR' for p in ('scaleX', 'scaleY')}, **b.both('Wing', 'rotation', lambda m: [(0, 0, OUT), (9, -m * 1.5, SOFT), (30, -m * .2, SOFT), (46, 0, SOFT)])})

    # ---- which move plays when
    def when(b, p, v=True):
        ty = KINDS[p]; key = '686' if ty == 'Trigger' else '634'
        a, c = ('0', '0') if ty == 'Trigger' else ('false', str(v).lower())
        return f'<TransitionViewModelCondition><TransitionPropertyViewModelComparator><BindableProperty{ty} propertyValue="{a}"><DataBindContext sourcePathIds="{VM}-{P[p]}" propertyKey="{key}"/></BindableProperty{ty}></TransitionPropertyViewModelComparator><TransitionValue{ty}Comparator value="{c}"/></TransitionViewModelCondition>'
    def to(b, n, ms=0, cond='', end=False):
        e = ' enableExitTime="true" exitTimeIsPercetange="true" exitTime="100"' if end else ''
        ease = f' interpolationType="cubic"' if ms else ''; glide = '<CubicEaseInterpolator x1="0.4" y1="0" x2="0.2" y2="1"/>' if ms else ''
        return f'<StateTransition stateToId="{b.i("S " + n)}" duration="{ms}"{e}{ease}>{cond}{glide}</StateTransition>'
    def layer(b, name, entry, states, random=()):
        s = f'<StateMachineLayer name="{name}" id="{b.i("L " + name)}"><AnyState x="200" y="-160"/><ExitState x="700" y="-160"/><EntryState>{entry}</EntryState>'
        for j, (n, t) in enumerate(states.items()):
            s += f'<AnimationState x="{200 + j % 4 * 220}" y="{j // 4 * 90}" animationId="{b.i("A " + n)}" reset="{str(name == "Actions").lower()}"{" random=%strue%s" % (chr(34), chr(34)) if n in random else ""} id="{b.i("S " + n)}">{t}</AnimationState>'
        return s + '</StateMachineLayer>'
    def machine(b):
        T, W = b.to, b.when
        if b.opening: act = b.layer('Actions', T('Quick', 0, W('quick')) + T('Full'), {'Full': '', 'Quick': ''})
        else:
            gone = T('Logo', 160, W('bird', False))
            call = T('Gulp', 60, W('gulp')) + T('Hungry', 180, W('hungry')) + T('Cheer', 120, W('cheer')) + T('Wave', 140, W('wave')) + T('Busy', 260, W('busy')) + T('Doze', 700, W('sleepy')) + gone
            rest = T('Idle', 260, '', True)
            act = b.layer('Actions', T('Idle', 0, W('awake')) + T('Logo'), {
                'Logo': T('Wake', 0, W('bird'), True) + T('Logo Busy', 0, W('busy'), True), 'Logo Busy': T('Logo', 0, W('busy', False), True), 'Wake': T('Idle', 200, '', True),
                'Idle': call + ''.join(T(n, 200, '', True) for n in ('Glance', 'Fix Hat', 'Shuffle')), 'Glance': call + rest, 'Fix Hat': call + rest, 'Shuffle': call + rest,
                'Wave': T('Hungry', 180, W('hungry')) + T('Cheer', 120, W('cheer')) + rest, 'Cheer': T('Hungry', 180, W('hungry')) + rest,
                'Busy': T('Cheer', 160, W('cheer')) + T('Idle', 300, W('busy', False)),
                'Hungry': T('Gulp', 40, W('gulp')) + T('Idle', 260, W('hungry', False)), 'Gulp': rest,
                'Doze': T('Gulp', 60, W('gulp')) + T('Hungry', 160, W('hungry')) + T('Cheer', 160, W('cheer')) + T('Startle', 90, W('sleepy', False)), 'Startle': call + rest}, ('Idle',))
        tap = '' if b.opening else f'<StateMachineListenerSingle targetId="{b.i("Body")}" listenerTypeValue="click" name="Tap To Cheer" id="{b.i("Tap")}"><ListenerViewModelChange><BindablePropertyTrigger propertyValue="1"><DataBindContext sourcePathIds="{VM}-{P["cheer"]}" propertyKey="686" direction="true"/></BindablePropertyTrigger></ListenerViewModelChange></StateMachineListenerSingle>'
        return (f'<StateMachine name="Montart" id="{b.i("SM")}">{tap}' + b.layer('Breathe', T('Breathe'), {'Breathe': ''})
                + (b.layer('Blink', T('Eyes Open'), {'Eyes Open': ''}) if b.opening else b.layer('Blink', T('Blink', 0, W('bird')) + T('Eyes Open'), {'Blink': T('Eyes Open', 0, W('bird', False)), 'Eyes Open': T('Blink', 0, W('bird'))})) + act + '</StateMachine>')
    def xml(b):
        art = b.art(); b.moves(); m = b.machine()
        return (f'<Artboard defaultStateMachineId="{b.i("SM")}" viewModelId="{VM}" viewModelInstanceId="0:910" x="{b.base}" width="{b.w}" height="{b.h}" styleId="{b.i("Style")}" name="{b.name}" id="0:{b.base}"{" isComponent=%strue%s" % (chr(34), chr(34)) if b.opening else ""}>'
                f'<LayoutComponentStyle name="Artboard Style" id="{b.i("Style")}"/>{art}{m}{"".join(b.anims)}</Artboard>')

vm = (f'<ViewModel defaultInstanceId="0:910" name="Montart" id="{VM}">' + ''.join(f'<ViewModelProperty{t} name="{n}" id="{P[n]}"/>' for n, t in KINDS.items()) + '<ViewModelInstance exports="true" name="Default" id="0:910">'
      + ''.join(f'<ViewModelInstance{t} ' + (f'propertyValue="{START[n]}" ' if n in START else '') + f'viewModelPropertyId="{P[n]}"/>' for n, t in KINDS.items()) + '</ViewModelInstance></ViewModel>')
# How far each layer follows the pointer: the nearer it is, the further it goes, so the head seems to turn.
FOLLOW = [('EyeX', 15), ('EyeY', 20), ('FaceX', 24), ('FaceY', 14), ('HatX', 13), ('HatY', 7), ('BellyX', 14), ('BellyY', 5), ('Lean', .05)]
conv = '<DataConverterInterpolator interpolationType="linear" duration="0.2" name="Smooth" id="0:930"/>'
for i, (n, r) in enumerate(FOLLOW):
    conv += f'<DataConverterGroup name="{n}" id="0:{920 + i}"><DataConverterGroupItem converterId="0:{940 + i}"/><DataConverterGroupItem converterId="0:930"/></DataConverterGroup><DataConverterRangeMapper minInput="-1" maxInput="1" minOutput="-{r}" maxOutput="{r}" clampLower="true" clampUpper="true" name="{n} Range" id="0:{940 + i}"/>'
bird, opening = Board(1000, 'Bird', 800, 1000, False), Board(5000, 'Opening', 1280, 800, True)
xml = '<Rive version="1" kind="fragment">' + bird.xml() + opening.xml() + vm + conv + '</Rive>\n'
open('scene.rml', 'w').write(xml)
print({n: bird.length[n] for n in bird.length}, {n: opening.length[n] for n in ('Full', 'Quick')})
