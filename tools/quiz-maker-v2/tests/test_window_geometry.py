#!/usr/bin/env python3
"""R-QM-WIN-1: the Quiz Maker never reopens off-screen. A window saved on a display that is now unplugged
(phone, second monitor) must not be restored; the centred default is used instead. Pure Python, no Tk window."""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from modules import common  # noqa: E402

PRIMARY = [(0, 0, 1920, 1080)]
SECOND = PRIMARY + [(1920, 0, 3840, 1080)]
fails = []


def check(name, got, want):
    if got != want:
        fails.append("{}: got {!r}, want {!r}".format(name, got, want))


check("parse", common.parse_geometry("1180x820+100+50"), (1180, 820, 100, 50))
check("parse negative", common.parse_geometry("1180x820+-1920+0"), (1180, 820, -1920, 0))
check("parse garbage", common.parse_geometry("zoomed"), None)
check("parse None", common.parse_geometry(None), None)
check("on primary", common.geometry_visible("1180x820+100+50", 1920, 1080, PRIMARY), True)
check("on primary, default monitors", common.geometry_visible("1180x820+100+50", 1920, 1080), True)
check("unplugged right display", common.geometry_visible("1180x820+2500+100", 1920, 1080, PRIMARY), False)
check("right display connected", common.geometry_visible("1180x820+2500+100", 1920, 1080, SECOND), True)
check("unplugged left display", common.geometry_visible("1180x820+-1920+0", 1920, 1080, PRIMARY), False)
check("title bar just off the right edge", common.geometry_visible("1180x820+1850+0", 1920, 1080, PRIMARY), False)
check("oversized", common.geometry_visible("2500x1400+0+0", 1920, 1080, PRIMARY), False)
check("tiny", common.geometry_visible("50x50+10+10", 1920, 1080, PRIMARY), False)
check("garbage", common.geometry_visible("not a geometry", 1920, 1080, PRIMARY), False)
mons = common._monitor_rects()
check("monitor list shape", mons is None or all(len(r) == 4 for r in mons), True)

if fails:
    print("FAIL R-QM-WIN-1\n  " + "\n  ".join(fails))
    sys.exit(1)
print("PASS R-QM-WIN-1 (window geometry restore stays on a connected monitor; monitors now: {})".format(mons))
