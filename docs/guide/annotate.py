"""Adds numbered callouts to the rendered watch screens for docs/GUIDE.md.

The screens come from the screenshot tests (./gradlew :app:recordRoborazziDebug), which write
docs/guide/screens/*.png. This masks each to the round watch face, adds a bezel, and puts a
numbered marker outside the bezel with a line to each feature the guide explains. The numbers
match the lists under each picture in GUIDE.md.

Run: python docs/guide/annotate.py   (needs Pillow)
"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "screens")
OUT = os.path.join(HERE, "annotated")
SIZE = 480  # the screens are 480 x 480 (a 240 dp round watch at xhdpi)
MARGIN = 70
BEZEL = 12
ACCENT = (217, 119, 87)  # clay orange, the default theme's accent

# Each screen: the points (in the 480 px screen) the numbered markers point at, in order.
CALLOUTS = {
    "home": [(240, 180), (240, 385), (440, 120)],
    "home-updates": [(240, 103), (248, 452)],
    "home-lower": [(240, 190), (240, 300), (240, 395)],
    "new-chat": [(345, 196), (345, 308)],
    "project": [(240, 28), (240, 130), (240, 240), (240, 465), (240, 410)],
    "project-relay": [(240, 225), (240, 330)],
    "threads": [(240, 240), (240, 334), (240, 448)],
    "chat-top": [(240, 30), (240, 146), (260, 270), (457, 300)],
    "chat-reply": [(240, 250), (240, 440)],
    # Reply with conversation mode off and on: no callouts.
    "chat-voice-off": [],
    "chat-voice-on": [],
    "chat-cards": [(240, 124), (240, 320), (240, 440)],
    "chat-tasks": [(240, 225), (240, 332), (250, 444)],
    "chat-tasks-jobs": [(240, 152), (240, 255), (240, 333), (250, 444)],
    "chat-tasks-empty": [(240, 235), (250, 444)],
    "chat-updates": [(240, 103), (240, 190), (240, 291), (240, 444)],
    "chat-updates-lower": [(55, 150), (240, 215), (240, 335), (250, 444)],
    "project-updates": [(240, 103), (248, 452)],
    "chat-working": [(240, 30), (200, 112), (240, 290), (240, 370), (240, 440)],
    "chat-dim": [(298, 96), (120, 195), (292, 300), (176, 399)],
    "chat-dim-working": [(298, 96), (152, 195), (340, 300), (176, 399)],
    # (None: a number the picture has no feature for: the title gives way to the question.)
    "chat-dim-question": [(298, 96), None, (330, 203), (176, 399), (360, 273)],
    # Reading aloud, dimmed: the numbers go on from the dimmed chat's list (6: the reading controls).
    "chat-dim-reading": [None, None, None, None, None, (140, 302)],
    "chat-dim-paused": [],
    # Reading aloud: the playback controls a long press opens; paused, and a project's chat: no callouts.
    "chat-reading": [(128, 265)],
    "chat-reading-paused": [],
    # The reading's volume at the right edge while the dial turns: no callouts.
    "chat-reading-volume": [],
    "project-reading": [],
    "chat-bar": [(181, 33), (266, 49)],
    "model": [(395, 222), (240, 335), (240, 417)],
    "details": [(240, 160), (240, 275), (240, 345)],
    "helpers": [(240, 226), (240, 330)],
    "folders": [(240, 226), (240, 338)],
    "folder": [(240, 226), (240, 338)],
    "archived": [(240, 226)],
    "accounts": [(240, 240), (240, 355)],
    "account": [(305, 255), (300, 330)],
    "account-lower": [(335, 200), (335, 277), (335, 355)],
    "voices": [(240, 212)],
    "settings-1": [(240, 142), (240, 254), (240, 366)],
    "settings-2": [(240, 174), (240, 288)],
    "weekly-account": [],
    "history-settings": [],
    "settings-3": [(240, 228), (240, 350)],
    "settings-4": [(240, 130), (240, 242), (240, 354)],
    "settings-5": [(240, 297), (240, 405)],
    "settings-6": [(240, 346)],
    "settings-7": [(240, 228), (240, 340)],
    "settings-8": [(240, 280), (240, 390)],
    "settings-9": [(240, 262), (240, 374)],
    "settings-10": [(240, 212)],
    "settings-11": [(240, 290), (240, 400)],
    # Conversation mode's Screen timeout row and its answers: no callouts.
    "settings-screen-timeout": [],
    "choice-screen-timeout": [],
    # A setting with two answers, and what it says when the answer picked is not installed on the computer.
    "choice-dictation": [(240, 238), (240, 350)],
    "choice-send-after-a-pause": [(240, 238), (240, 350)],
    "not-set-up-dictation": [(240, 182), (192, 283), (337, 283)],
    "themes": [(240, 172), (240, 282), (240, 392)],
    # The list scrolled to its end: Rose and Mono are the fifth and sixth, so the numbers go on from there.
    "themes-2": [None, None, None, None, (240, 128), (330, 240)],
    # The same chat in each colour scheme: no callouts.
    "theme-indigo": [],
    "theme-amber": [],
    "theme-mint": [],
    "theme-rose": [],
    "theme-mono": [],
    "theme-clay": [],
    "settings-12": [(240, 207), (240, 318), (240, 420)],
    "chat-question": [(240, 210), (240, 342), (240, 440)],
    "chat-permission": [(240, 192), (240, 270)],
    "chat-permission-lower": [(240, 110), (240, 230), (240, 350)],
    "chat-dim-permission": [(240, 225), (240, 290)],
    "home-permission": [(240, 208)],
    "chat-plan": [(240, 300)],
    "chat-file": [(240, 150)],
    "model-lower": [(240, 153), (240, 265)],
    "model-compact": [(240, 127), (240, 340)],
    "model-workers": [(240, 275), (240, 390)],
    "archive": [(240, 240), (240, 338)],
    "bridge-setup": [(240, 150), (240, 255), (240, 365)],
    "dictation-review": [(240, 100), (240, 254), (180, 362), (296, 362)],
    "dictation-listening": [(240, 36), (240, 290), (94, 362), (180, 420), (294, 420), (384, 362)],
    "dictation-countdown": [(240, 300), (384, 362)],
    "dictation-enroll": [(240, 132), (198, 423), (282, 423)],
    "dictation-starting": [(240, 138), (240, 210), (240, 315)],
    "dictation-failed": [(240, 192), (182, 292), (298, 292)],
}


def font(size):
    for name in ("arialbd.ttf", "DejaVuSans-Bold.ttf", "Arial Bold.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def place_markers(points):
    """Puts each marker outside the bezel, in the direction of its point from the centre (points on
    the vertical middle go left and right in turn), and keeps markers from overlapping."""
    c = SIZE / 2
    ring = SIZE / 2 + BEZEL + 30
    angles = []
    side = 1
    for x, y in points:
        dx, dy = x - c, y - c
        if abs(dx) < 40:  # on the middle line: alternate sides, at the point's height
            dx = side * 100
            side = -side
        angles.append(math.atan2(dy, dx))
    # spread markers that would sit closer than ~16 degrees
    order = sorted(range(len(angles)), key=lambda i: angles[i])
    for a, b in zip(order, order[1:]):
        if angles[b] - angles[a] < 0.28:
            angles[b] = angles[a] + 0.28
    return [(c + ring * math.cos(a), c + ring * math.sin(a)) for a in angles]


def annotate(name, points):
    shot = Image.open(os.path.join(SRC, name + ".png")).convert("RGBA").resize((SIZE, SIZE))
    full = SIZE + 2 * MARGIN
    canvas = Image.new("RGBA", (full, full), (0, 0, 0, 0))
    d = ImageDraw.Draw(canvas)
    o = MARGIN
    # bezel, then the round screen
    d.ellipse((o - BEZEL, o - BEZEL, o + SIZE + BEZEL, o + SIZE + BEZEL), fill=(40, 40, 44, 255))
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, SIZE - 1, SIZE - 1), fill=255)
    canvas.paste(shot, (o, o), mask)
    f = font(22)
    shown = [(n, p) for n, p in enumerate(points, start=1) if p is not None]
    for (n, (px, py)), (mx, my) in zip(shown, place_markers([p for _, p in shown])):
        tx, ty, mx, my = px + o, py + o, mx + o, my + o
        d.line((mx, my, tx, ty), fill=ACCENT + (255,), width=3)
        d.ellipse((tx - 6, ty - 6, tx + 6, ty + 6), fill=ACCENT + (255,), outline=(255, 255, 255, 255), width=2)
        r = 18
        d.ellipse((mx - r, my - r, mx + r, my + r), fill=ACCENT + (255,), outline=(255, 255, 255, 255), width=3)
        d.text((mx, my + 1), str(n), fill=(24, 10, 5, 255), font=f, anchor="mm")
    canvas.save(os.path.join(OUT, name + ".png"))


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, points in CALLOUTS.items():
        if os.path.exists(os.path.join(SRC, name + ".png")):
            annotate(name, points)
        else:
            print("missing screen:", name)


if __name__ == "__main__":
    main()
