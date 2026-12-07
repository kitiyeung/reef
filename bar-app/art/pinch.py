"""Pinch, Clawback's crab, copied from bar-app/art/sprites.py so Reef builds on its own. One character per pixel.

The character is Pinch, a small crab who holds things for you while you focus and hands them back after.
Light comes from the top right (BUSY's icon guidelines): highlight top/right, shadow bottom/left.
"""

# Front palette (RGBA). '.' is transparent.
FRONT = {
    ".": (0, 0, 0, 0),
    "H": (0xFF, 0x9A, 0x6B, 0xFF),  # shell highlight
    "B": (0xE8, 0x45, 0x3C, 0xFF),  # shell base (the app's red)
    "S": (0x93, 0x22, 0x1C, 0xFF),  # shell shadow
    "W": (0xFF, 0xFF, 0xFF, 0xFF),  # eye white
    "Y": (0xFF, 0xC4, 0x00, 0xFF),  # alert eye (amber)
    "Z": (0x8F, 0xB8, 0xFF, 0xFF),  # sleep z (soft blue)
    "G": (0x4C, 0xD9, 0x64, 0xFF),  # sparkle (green, success)
    "s": (0xFF, 0xE0, 0x8A, 0xFF),  # sparkle (warm white)
}

W, H = 16, 16

# Body: rows 8..15. Eyes on stalks at rows 5..7. Claws at rows 0..8, left x0..4 and right x11..15.
BODY = [
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "....HHHHHHHH....",
    "...BBBBBBBBHH...",
    "..SBBBBBBBBBHH..",
    "..SBBBBBBBBBBH..",
    "...SBBBBBBBBB...",
    "....SSSSSSSS....",
    "...S.S.SS.S.S...",
    "..S..S....S..S..",
    "................",
]


def blank():
    return [list("." * W) for _ in range(H)]


def stamp(grid, rows, x, y):
    for dy, row in enumerate(rows):
        for dx, ch in enumerate(row):
            if ch == "." or not (0 <= y + dy < H and 0 <= x + dx < W):
                continue
            grid[y + dy][x + dx] = ch
    return grid


def shift(rows, dy):
    """Moves a whole grid up (dy < 0) or down."""
    out = ["." * W] * H
    out = [list(r) for r in out]
    for y, row in enumerate(rows):
        if 0 <= y + dy < H:
            out[y + dy] = list(row)
    return ["".join(r) for r in out]


# Eyes on stalks, 2 px apart from each other. Each variant is 3 rows placed at (5, 5).
EYE_VARIANTS = {
    "open": ["W....W", "W....W", "S....S"],
    "blink": ["......", "W....W", "S....S"],
    "alert": ["Y....Y", "Y....Y", "S....S"],
    "happy": ["......", "W....W", "S....S"],
    "sleep": ["......", "......", "S....S"],
}

# Claws. Each is 5 wide x 6 tall, drawn for the left side; the right side is mirrored with tones swapped so the
# light still comes from the top right.
CLAW = {
    "open": [
        ".BH..",
        "B..H.",
        "SB.B.",
        ".SBB.",
        "..SB.",
        "...S.",
    ],
    "closed": [
        ".BH..",
        "BBBH.",
        "SBBB.",
        ".SBB.",
        "..SB.",
        "...S.",
    ],
    "up": [
        "B..H.",
        "SB.B.",
        ".SBB.",
        "..SB.",
        "..SB.",
        "...S.",
    ],
}


def mirror(rows):
    swap = {"H": "S", "S": "H"}
    return ["".join(swap.get(c, c) for c in reversed(r)) for r in rows]


def crab(eyes="open", left="open", right="open", lift_left=0, lift_right=0, dy=0, extra=None):
    g = blank()
    stamp(g, BODY, 0, 0)
    stamp(g, EYE_VARIANTS[eyes], 5, 4)
    # Claws sit beside the body; arms join at row 9.
    stamp(g, CLAW[left], 0, 3 - lift_left)
    stamp(g, mirror(CLAW[right]), 11, 3 - lift_right)
    rows = ["".join(r) for r in g]
    if dy:
        rows = shift(rows, dy)
    if extra:
        g = [list(r) for r in rows]
        for x, y, ch in extra:
            if 0 <= x < W and 0 <= y < H:
                g[y][x] = ch
        rows = ["".join(r) for r in g]
    return rows


def sections():
    """Frames and sections of the front animation. Played by the firmware, so it costs the app nothing per frame."""
    frames = []
    secs = []

    def add(name, seq):
        start = len(frames)
        frames.extend(seq)
        secs.append({"name": name, "start": start, "end": len(frames) - 1})

    base = crab()
    # idle: calm. Mostly still, a slow breath (claws tick), one blink, a glance. 8 fps, 32 frames = 4 s loop.
    idle = [base] * 10 + [crab(eyes="blink")] * 1 + [base] * 9 + [crab(left="closed")] * 2 + [base] * 2
    idle += [crab(right="closed")] * 2 + [base] * 6
    add("idle", idle)

    # alert: something waits for you. Claws up, waving in turn, amber eyes. 16 frames = 2 s loop.
    a1 = crab(eyes="alert", left="up", right="open", lift_left=1)
    a2 = crab(eyes="alert", left="open", right="up", lift_right=1)
    a0 = crab(eyes="alert")
    add("alert", [a1] * 4 + [a0] * 2 + [a2] * 4 + [a0] * 6)

    # snip: one-shot after an answer or dismiss. Both claws snap shut twice.
    c = crab(left="closed", right="closed")
    o = crab()
    add("snip", [c, c, o, c, c, o, o, o])

    # cheer: one-shot when the list is empty. A hop with claws up and a sparkle.
    up = crab(eyes="happy", left="up", right="up", lift_left=1, lift_right=1)
    hop = crab(eyes="happy", left="up", right="up", lift_left=1, lift_right=1, dy=-1,
               extra=[(7, 1, "s"), (8, 0, "s"), (8, 2, "s"), (9, 1, "s")])
    add("cheer", [up, hop, hop, up, up, hop, hop, up, crab(eyes="happy"), crab(eyes="happy")])

    # sleep: offline or waiting for the plugin. Eyes shut, a z drifts up. 16 frames = 2 s loop.
    s = crab(eyes="sleep", left="closed", right="closed")
    z = [s] * 4
    z += [crab(eyes="sleep", left="closed", right="closed", extra=[(12, 4, "Z")])] * 4
    z += [crab(eyes="sleep", left="closed", right="closed", extra=[(13, 2, "Z"), (12, 4, "Z")])] * 4
    z += [crab(eyes="sleep", left="closed", right="closed", extra=[(14, 0, "Z"), (13, 2, "Z")])] * 4
    add("sleep", z)
    return frames, secs
