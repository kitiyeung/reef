"""Reef's animations: Bolt the robot (from Clawback's character set, see cast.py) running your agents' workshop.

Sections, all 16x16 at 8 fps, light from the top right:
  idle   loop  nothing is running: a slow breath, a blink
  work   loop  workers are running: Bolt hammers, a spark on each strike
  alert  loop  a card waits for you (review or blocked): arms raised in turn, amber eyes
  snip   once  a card was queued, retried or sent back: a quick squint and nod
  cheer  once  a card was approved: a hop with arms up and a sparkle
  sleep  loop  offline or the token was refused: eyes shut, a z drifts up
"""
from cast import ROBOT, W, H, robot, robot_sections  # noqa: F401

FRONT = dict(ROBOT)
FRONT["M"] = (0xC8, 0xD2, 0xDC, 0xFF)  # hammer head
FRONT["K"] = (0x9A, 0x6A, 0x46, 0xFF)  # hammer handle


def hammer(up):
    """A hammer in the right hand. Raised: head above the hand. Struck: head down beside the body, a spark."""
    if up:
        return [(13, 4, "M"), (14, 4, "M"), (15, 4, "M"), (14, 5, "M"), (14, 6, "K")]
    return [(13, 10, "K"), (14, 11, "M"), (15, 11, "M"), (14, 12, "M"), (15, 12, "M"), (15, 13, "s"), (12, 13, "s")]


def sections():
    frames, secs = [], []

    def add(name, seq):
        start = len(frames)
        frames.extend(seq)
        secs.append({"name": name, "start": start, "end": len(frames) - 1})

    pf, ps = robot_sections()

    def reuse(name):
        s = next(x for x in ps if x["name"] == name)
        add(name, pf[s["start"]: s["end"] + 1])

    reuse("idle")

    # work: 1 s loop. Hammer up (held), strike with a spark, a short rest.
    up = robot(arms="r", extra=hammer(True))
    hit = robot(eyes="squint", extra=hammer(False))
    rest = robot(extra=[p for p in hammer(False) if p[2] != "s"])
    add("work", [up, up, up, hit, rest, rest, up, up])

    reuse("alert")
    reuse("snip")
    reuse("cheer")
    reuse("sleep")
    return frames, secs
