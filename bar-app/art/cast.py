"""Octopus and robot, copied from Clawback's character set (bar-app/art/sprites.py) so this app stays self-contained."""
from pinch import FRONT, W, H, shift  # noqa: F401

# ---- More characters for the `character` setting. Same sections and timing as Pinch, own palettes. ----

OCTOPUS = {**FRONT, "H": (0xD2, 0xA8, 0xFF, 0xFF), "B": (0xA1, 0x5C, 0xE8, 0xFF), "S": (0x5E, 0x2A, 0x9E, 0xFF)}
ROBOT = {**FRONT, "H": (0x8C, 0xF0, 0xF0, 0xFF), "B": (0x36, 0xC2, 0xC2, 0xFF), "S": (0x1A, 0x6E, 0x6E, 0xFF),
         "A": (0xFF, 0xD4, 0x00, 0xFF), "a": (0x6E, 0x5C, 0x10, 0xFF)}

OCTO_HEAD = [
    "................",
    "......BBBH......",
    "....BBBBBBHH....",
    "...BBBBBBBBHH...",
    "...BBBBBBBBBH...",
    "..SBBBBBBBBBBH..",
    "..SB{e}BBBB{e}BH..",
    "..SB{e}BBBB{e}BH..",
    "..SBBBBBBBBBBB..",
    "...SBBBBBBBBB...",
]
OCTO_EYES = {"open": ("WW", "WW"), "alert": ("YY", "YY"), "blink": ("BB", "WW"), "happy": ("WW", "BB"),
             "sleep": ("BB", "SS")}
OCTO_LEGS = {
    "a": [
        "..SB.SB..BS.BH..",
        ".SB..SB..BS..BH.",
        ".SB.SB....BS.BH.",
        "..SB.S....S.BH..",
        "...S........H...",
        "................",
    ],
    "b": [
        "..SB.SB..BS.BH..",
        "..SB.SB..BS.BH..",
        ".SB..SB..BS..BH.",
        ".S..SB....BS..H.",
        "....S......S....",
        "................",
    ],
    "curl": [
        "..SBSB....BSBH..",
        "...SB.SBBS.BH...",
        "....SSB..BHH....",
        "................",
        "................",
        "................",
    ],
}
# Outer arms raised beside the head (alert/cheer): drawn over rows 4..9.
OCTO_ARM_L = [(1, 9, "S"), (1, 8, "B"), (0, 7, "B"), (0, 6, "S"), (1, 5, "B"), (2, 10, "S")]
OCTO_ARM_R = [(14, 9, "B"), (14, 8, "H"), (15, 7, "H"), (15, 6, "B"), (14, 5, "H"), (13, 10, "B")]


def octopus(eyes="open", legs="a", arms=(), dy=0, extra=None):
    top, bottom = OCTO_EYES[eyes]
    head = [r.replace("{e}", top, 1).replace("{e}", top, 1) if i == 6 else r for i, r in enumerate(OCTO_HEAD)]
    head = [r.replace("{e}", bottom, 1).replace("{e}", bottom, 1) if i == 7 else r for i, r in enumerate(head)]
    legs_rows = OCTO_LEGS[legs]
    if legs == "curl":
        rows = ["." * W] + head[1:] + legs_rows
    else:
        rows = head + legs_rows
    rows = rows[:H]
    g = [list(r) for r in rows]
    pts = []
    if "l" in arms:
        pts += OCTO_ARM_L
    if "r" in arms:
        pts += OCTO_ARM_R
    for x, y, ch in pts + (extra or []):
        g[y][x] = ch
    rows = ["".join(r) for r in g]
    return shift(rows, dy) if dy else rows


def octopus_sections():
    frames, secs = [], []

    def add(name, seq):
        start = len(frames)
        frames.extend(seq)
        secs.append({"name": name, "start": start, "end": len(frames) - 1})

    a, b = octopus(legs="a"), octopus(legs="b")
    add("idle", [a] * 6 + [b] * 6 + [a] * 4 + [octopus(eyes="blink")] + [a] * 3 + [b] * 6 + [a] * 6)
    add("alert", [octopus(eyes="alert", arms="l")] * 4 + [octopus(eyes="alert")] * 2
        + [octopus(eyes="alert", arms="r", legs="b")] * 4 + [octopus(eyes="alert")] * 6)
    c = octopus(legs="curl", dy=1)
    add("snip", [c, c, a, c, c, a, a, a])
    up = octopus(eyes="happy", arms="lr")
    hop = octopus(eyes="happy", arms="lr", dy=-1, extra=[(7, 1, "s"), (8, 0, "s"), (8, 2, "s"), (9, 1, "s")])
    add("cheer", [up, hop, hop, up, up, hop, hop, up, octopus(eyes="happy"), octopus(eyes="happy")])
    s = octopus(eyes="sleep", legs="b")
    add("sleep", [s] * 4 + [octopus(eyes="sleep", legs="b", extra=[(13, 4, "Z")])] * 4
        + [octopus(eyes="sleep", legs="b", extra=[(14, 2, "Z"), (13, 4, "Z")])] * 4
        + [octopus(eyes="sleep", legs="b", extra=[(15, 0, "Z"), (14, 2, "Z")])] * 4)
    return frames, secs


ROBO = [
    ".......{a}........",
    ".......S........",
    "...HHHHHHHHHH...",
    "..SBBBBBBBBBBH..",
    "..SB{e}BBBB{e}BH..",
    "..SB{e}BBBB{e}BH..",
    "..SBBBBBBBBBBH..",
    "..SBB{m}BBH..",
    "..SSSSSSSSSSSS..",
    ".....SBBBBH.....",
    "....SBBBBBBH....",
    "....SBBBBBBH....",
    "....SSSSSSSS....",
    "....SS....SH....",
    "....SS....SH....",
    "................",
]
ROBO_EYES = {"open": ("WW", "WW"), "alert": ("YY", "YY"), "blink": ("BB", "WW"), "happy": ("WW", "BB"),
             "sleep": ("BB", "SS"), "squint": ("BB", "WB")}
ROBO_MOUTH = {"flat": "SSSSSS", "smile": "SBBBBS", "o": "BBSSBB"}
ARMS_DOWN = [(3, 10, "S"), (3, 11, "S"), (12, 10, "H"), (12, 11, "H")]
ARMS_UP_L = [(3, 9, "S"), (2, 8, "S"), (1, 7, "S")]
ARMS_UP_R = [(12, 9, "H"), (13, 8, "H"), (14, 7, "H")]


def robot(eyes="open", mouth="flat", antenna="A", arms="", dy=0, extra=None):
    top, bottom = ROBO_EYES[eyes]
    rows = []
    for i, r in enumerate(ROBO):
        r = r.replace("{a}", antenna)
        if i == 4:
            r = r.replace("{e}", top)
        if i == 5:
            r = r.replace("{e}", bottom)
        r = r.replace("{m}", ROBO_MOUTH[mouth])
        rows.append(r)
    g = [list(r) for r in rows]
    pts = []
    pts += ARMS_UP_L if "l" in arms else ARMS_DOWN[:2]
    pts += ARMS_UP_R if "r" in arms else ARMS_DOWN[2:]
    for x, y, ch in pts + (extra or []):
        g[y][x] = ch
    rows = ["".join(r) for r in g]
    return shift(rows, dy) if dy else rows


def robot_sections():
    frames, secs = [], []

    def add(name, seq):
        start = len(frames)
        frames.extend(seq)
        secs.append({"name": name, "start": start, "end": len(frames) - 1})

    on, off = robot(), robot(antenna="a")
    add("idle", [on] * 8 + [off] * 8 + [on] * 4 + [robot(eyes="blink")] + [on] * 3 + [off] * 8)
    add("alert", [robot(eyes="alert", mouth="o", arms="l")] * 4 + [robot(eyes="alert", mouth="o", antenna="a")] * 2
        + [robot(eyes="alert", mouth="o", arms="r")] * 4 + [robot(eyes="alert", mouth="o", antenna="a")] * 6)
    sq = robot(eyes="squint", mouth="smile")
    add("snip", [sq, sq, on, sq, sq, on, on, on])
    up = robot(eyes="happy", mouth="smile", arms="lr")
    hop = robot(eyes="happy", mouth="smile", arms="lr", dy=-1, extra=[(3, 1, "s"), (2, 0, "s"), (2, 2, "s"), (1, 1, "s")])
    add("cheer", [up, hop, hop, up, up, hop, hop, up, robot(eyes="happy", mouth="smile"), robot(eyes="happy", mouth="smile")])
    s = robot(eyes="sleep", antenna="a")
    add("sleep", [s] * 4 + [robot(eyes="sleep", antenna="a", extra=[(13, 4, "Z")])] * 4
        + [robot(eyes="sleep", antenna="a", extra=[(14, 2, "Z"), (13, 4, "Z")])] * 4
        + [robot(eyes="sleep", antenna="a", extra=[(15, 0, "Z"), (14, 2, "Z")])] * 4)
    return frames, secs
