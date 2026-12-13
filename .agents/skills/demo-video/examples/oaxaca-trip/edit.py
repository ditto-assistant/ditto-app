"""Edit the Desktop take, the source inserts and the phone take into "One sentence to Oaxaca".

usage: uv run --with numpy --with soundfile --with pillow python -I edit.py <root> [--only x|yt|clean|audio|srt|stills]

Real recorded frames only: Ditto Desktop (Electron) on the simulator build, the
memory viewer clip, the inbox render, and the iOS Simulator phone take. Overlays
are editorial (source labels, a soft highlight on the email's new time, "Time
shortened" pills, a neutral phone bezel, the end card), never product UI. No
burned-in captions: the SRT carries them.
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(sys.argv[1])
ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
WORK, OUT, REC = ROOT / "work", ROOT / "out", ROOT / "rec"
BUILD = WORK / "build"
BUILD.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)
FPS = 30
NAME = "HeyDitto-One-Sentence-to-Oaxaca"
DPR = 2  # Desktop frames are 2x CSS px


# ------------------------------------------------------------------ sources
class Frames:
    def __init__(self, d):
        meta = json.loads((d / "frames.json").read_text())
        self.d, t0 = d, meta["t0"]
        self.items = [(f["ts"] - t0, d / f["file"]) for f in meta["frames"]]
        self.ts = np.array([t for t, _ in self.items])

    def at(self, t):
        i = int(np.searchsorted(self.ts, t + 1e-4, side="right")) - 1
        return self.items[max(i, 0)][1]


TAKE, MEM = Frames(REC / "take"), Frames(REC / "memory")
# The X cut uses a second take of the same run in a narrow Desktop window
# (560x960), so its UI reads at phone size without over-cropping.
TAKE_X, MEM_X = Frames(REC / "take-narrow"), Frames(REC / "memory-narrow")
INBOX = REC / "inbox/inbox.png"
INBOX_X = REC / "inbox/inbox_x.png"
NEWTIME = [json.loads((REC / "inbox/newtime.json").read_text())]  # css rects (x, y, w, h)
NEWTIME_X = json.loads((REC / "inbox/newtime_x.json").read_text())


def events(name):
    return {e["type"]: e["t"] for e in json.loads((REC / name / "events.json").read_text())}


EV, EV_X = events("take"), events("take-narrow")
EV_X["pill"], EV["pill"] = events("memory-narrow")["pill"], events("memory")["pill"]
# Each beat's anchor event: the narrow take's segment keeps the wide one's
# offset from it and its duration, so both cuts share one timeline and mix.
ANCHOR = {"voice": "mic", "memory": "pill", "found": "page-card", "page": "page-full", "glide": "glide",
          "link": "create-link", "send": "approve-send"}


def x_src(beat, st):
    a = ANCHOR.get(beat)
    return st if a is None else EV_X[a] + (st - EV[a])
PHONE_MP4 = REC / "phone/phone.mp4"
PHONE_DIR = BUILD / "phone_frames"
if not PHONE_DIR.exists():
    PHONE_DIR.mkdir()
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(PHONE_MP4), "-vf", f"fps={FPS}", str(PHONE_DIR / "p%05d.png")], check=True)
PHONE = sorted(PHONE_DIR.glob("p*.png"))


def phone_at(t):
    return PHONE[min(max(int(t * FPS), 0), len(PHONE) - 1)]


# Phone screen: Safari's page area only (iOS status bar and Safari bar off), px.
PH_CROP = (0, 186, 1206, 2350)

# ------------------------------------------------------------------ timeline
# (source, src_start, src_end, time_shortened_before, beat)
SEGS = [
    ("take", 1.62, 7.40, False, "voice"),
    ("mem", 2.35, 4.15, False, "memory"),
    ("inbox", 0.0, 3.95, False, "email"),
    ("take", 13.20, 14.80, True, "found"),
    ("take", 23.90, 26.21, False, "page"),
    ("take", 26.21, 30.95, False, "glide"),
    ("take", 36.40, 38.90, True, "link"),
    ("take", 41.80, 47.90, True, "send"),
    ("phone", 3.25, 6.20, False, "arrive"),
    ("phone", 8.30, 21.70, False, "open"),
]
seg_out, t = [], 0.0
for s in SEGS:
    seg_out.append((t, t + s[2] - s[1]))
    t += s[2] - s[1]
TOTAL = t
NF = int(round(TOTAL * FPS))


def locate(ot):
    for s, (oa, ob) in zip(SEGS, seg_out):
        if ot < ob:
            return s, s[1] + (ot - oa), ot - oa
    s = SEGS[-1]
    return s, s[2], seg_out[-1][1] - seg_out[-1][0]


def out_of(beat, st):
    for s, (oa, ob) in zip(SEGS, seg_out):
        if s[4] == beat:
            return oa + st - s[1]
    raise KeyError(beat)


def beat_start(beat):
    return out_of(beat, [s for s in SEGS if s[4] == beat][0][1])


ts_windows = [(seg_out[i][0], seg_out[i][0] + 1.6) for i, s in enumerate(SEGS) if s[3]]
PHONE_AT = beat_start("arrive")
END_AT = out_of("open", 18.95)  # end card once the page lands on Saturday (the clip holds its last frame after 19.96)

# ------------------------------------------------------------------ voice
VO = WORK / "audio/vo"
manifest = json.loads((WORK / "manifest/video.json").read_text())
lines = manifest["vo"]
align = {k: json.loads((VO / f"{k}.align.json").read_text()) for k in lines}
dur = {k: sf.info(str(VO / f"{k}.wav")).duration for k in lines}
# The mic opens on the click plus getUserMedia (~40 ms); the voiced take plays 0.5 s after.
MIC_LATENCY = 0.04
vo_at = {"maya": out_of("voice", EV["mic"] + MIC_LATENCY + 0.5), "nar": beat_start("memory") + 0.15}


def char_t(k, sub):
    a = align[k]
    return vo_at[k] + a["start"][a["text"].index(sub)]


# The email insert starts as the narration reaches "The class".
# (Kept fixed in SEGS; this is reported for checking.)
cues = [
    (vo_at["maya"] + align["maya"]["start"][0], vo_at["maya"] + dur["maya"] + 0.4, lines["maya"]),
    (vo_at["nar"] + align["nar"]["start"][0], char_t("nar", "The class") - 0.05, "Theo wanted hot chocolate."),
    (char_t("nar", "The class"), vo_at["nar"] + dur["nar"] + 0.3, "The class moved to 10:30."),
]


def ts_srt(x):
    ms = int(round(x * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def wrap42(text):
    """Two balanced lines of at most 42 characters, as the pipeline's captions."""
    if len(text) <= 42:
        return text
    words = text.split()
    best = min(range(1, len(words)), key=lambda i: abs(len(" ".join(words[:i])) - len(" ".join(words[i:]))))
    return " ".join(words[:best]) + "\n" + " ".join(words[best:])


srt = "".join(f"{i}\n{ts_srt(s)} --> {ts_srt(e)}\n{wrap42(c)}\n\n" for i, (s, e, c) in enumerate(cues, 1))

# ------------------------------------------------------------------ type
AVENIR = "/System/Library/Fonts/Avenir Next.ttc"
SERIF = "/System/Library/Fonts/Supplemental/Iowan Old Style.ttc"


def font(size, weight="Demi Bold"):
    return ImageFont.truetype(AVENIR, size, index={"Regular": 7, "Medium": 5, "Demi Bold": 2, "Bold": 0, "Heavy": 8}[weight])


def serif(size, italic=False, bold=False):
    try:
        return ImageFont.truetype(SERIF, size, index=(3 if bold and italic else 1 if bold else 2 if italic else 0))
    except OSError:
        return ImageFont.truetype("/System/Library/Fonts/Supplemental/Georgia.ttf", size)


def pill(text, size, dot=None):
    f = font(size, "Demi Bold")
    l, t_, r, b = f.getbbox(text)
    px, py = int(size * 0.75), int(size * 0.42)
    dw = int(size * 0.9) if dot else 0
    w, h = r - l + 2 * px + dw, b - t_ + 2 * py
    im = Image.new("RGBA", (w + 4, h + 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((2, 2, w + 1, h + 1), radius=h // 2, fill=(14, 14, 16, 228), outline=(210, 210, 210, 200), width=2)
    if dot:
        cy, cx, rr = 2 + h / 2, 2 + px + size * 0.3, size * 0.27
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=dot)
    d.text((2 + px + dw - l, 2 + py - t_), text, font=f, fill=(240, 240, 240, 255))
    return im


def fade(ot, a, b, f=0.2):
    if ot < a or ot >= b:
        return 0.0
    return max(0.0, min(1.0, (ot - a) / f, (b - ot) / f))


def put(base, ov, xy, alpha):
    if alpha <= 0:
        return
    if alpha < 1:
        ov = ov.copy()
        ov.putalpha(ov.getchannel("A").point(lambda v: int(v * alpha)))
    base.alpha_composite(ov, (int(round(xy[0])), int(round(xy[1]))))


# ------------------------------------------------------------------ framing (CSS px of the 1280x828 window)
def ease(k):
    return k * k * (3 - 2 * k)


def at(keys, ot):
    for (ta, ra), (tb, rb) in zip(keys, keys[1:]):
        if ta <= ot < tb:
            k = ease((ot - ta) / (tb - ta))
            return tuple(ra[i] + (rb[i] - ra[i]) * k for i in range(4))
    return keys[-1][1] if ot >= keys[-1][0] else keys[0][1]


def link_t(st):
    return out_of("link", st)


def send_t(st):
    return out_of("send", st)


# Landscape (16:9) crops per beat: list of (out_time, (x, y, w, h)).
L = {
    "voice": [(0, (330, 362, 820, 461)), (1.4, (400, 392, 770, 433)), (99, (400, 392, 770, 433))],
    "memory": [(0, (440, 40, 840, 473)), (99, (460, 50, 800, 450))],
    "found": [(0, (360, 0, 880, 495)), (99, (380, 20, 840, 473))],
    "page": [(0, (0, 64, 1280, 720)), (99, (30, 70, 1220, 686))],
    "glide": [(0, (30, 70, 1220, 686)), (2.6, (110, 84, 1080, 608)), (99, (110, 84, 1080, 608))],
    "link": [(0, (322, 56, 958, 539)), (0.7, (372, 300, 853, 480)), (99, (372, 300, 853, 480))],
    "send": [(0, (380, 200, 820, 461)), (2.6, (380, 200, 820, 461)), (4.1, (380, 290, 820, 461)), (99, (380, 290, 820, 461))],
}
# Portrait (X) crops: any aspect, scaled to 1080 wide and centred.
V = {  # CSS px of the narrow 560x960 window
    "voice": [(0, (0, 600, 560, 360)), (1.4, (0, 660, 560, 300)), (99, (0, 660, 560, 300))],
    "memory": [(0, (0, 0, 560, 470)), (99, (10, 10, 540, 453))],
    "found": [(0, (0, 20, 560, 640)), (99, (0, 30, 560, 630))],
    "page": [(0, (0, 44, 560, 700)), (99, (0, 44, 560, 700))],
    "glide": [(0, (0, 44, 560, 700)), (99, (0, 44, 560, 700))],
    "link": [(0, (0, 110, 560, 700)), (0.8, (0, 150, 560, 700)), (99, (0, 150, 560, 700))],
    "send": [(0, (0, 300, 560, 520)), (99, (0, 300, 560, 520))],
}
BG = (16, 17, 20)
PAPER = (236, 225, 206)


def desktop_frame(beat, st, narrow=False):
    if narrow:
        st = x_src(beat, st)
        src = MEM_X.at(st) if beat == "memory" else TAKE_X.at(st)
    else:
        src = MEM.at(st) if beat == "memory" else TAKE.at(st)
    return Image.open(src).convert("RGB")


def crop_css(img, box, size):
    x, y, w, h = box
    return img.crop((int(x * DPR), int(y * DPR), int((x + w) * DPR), int((y + h) * DPR))).resize(size, Image.LANCZOS)


# Source-label pills
LBL = {k: (pill(t, 36, dot), pill(t, 36, dot)) for k, t, dot in [
    ("memory", "From Maya's memory", (233, 154, 45)), ("email", "From her inbox", (90, 140, 240))]}
TS = (pill("Time shortened", 28), pill("Time shortened", 32))

# ------------------------------------------------------------------ phone
def phone_screen(st, height):
    im = Image.open(phone_at(st)).convert("RGB").crop(PH_CROP)
    w = int(round(im.width * height / im.height))
    return im.resize((w, height), Image.LANCZOS)


def phone_device(screen):
    """A neutral phone bezel around the recorded screen (editorial frame)."""
    w, h = screen.size
    b = int(w * 0.035)
    W, H = w + 2 * b, h + 2 * b
    r = int(w * 0.11)
    dev = Image.new("RGBA", (W + 40, H + 40), (0, 0, 0, 0))
    shadow = Image.new("L", dev.size, 0)
    ImageDraw.Draw(shadow).rounded_rectangle((20, 28, 20 + W, 28 + H), radius=r + b, fill=150)
    dev.paste((0, 0, 0, 255), (0, 0), shadow.filter(ImageFilter.GaussianBlur(16)))
    d = ImageDraw.Draw(dev)
    d.rounded_rectangle((20, 20, 20 + W, 20 + H), radius=r + b, fill=(22, 22, 24, 255), outline=(70, 70, 76, 255), width=3)
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255)
    dev.paste(screen, (20 + b, 20 + b), mask)
    return dev


END_LINE = "All I said was ‘my friend.’"


def end_card_text(size, max_w, color=(245, 238, 226)):
    f = serif(size, italic=True)
    ls = [END_LINE] if f.getlength(END_LINE) <= max_w else ["All I said was", "\u2018my friend.\u2019"]
    lh = int(size * 1.18)
    im = Image.new("RGBA", (int(max_w), lh * len(ls) + int(size * 0.9)), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for i, l in enumerate(ls):
        d.text((0, i * lh), l, font=f, fill=color + (255,))
    mark = font(int(size * 0.34), "Bold")
    d.text((2, lh * len(ls) + size * 0.32), "H E Y D I T T O", font=mark, fill=(233, 154, 45, 255))
    return im


END_L, END_V = end_card_text(84, 700), end_card_text(64, 940)


def backdrop(size):
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    g = np.exp(-(((xx - w * 0.5) / (w * 0.7)) ** 2 + ((yy - h * 0.45) / (h * 0.8)) ** 2))
    base = np.array([20, 18, 17], float)[None, None] + g[..., None] * np.array([34, 24, 14], float)[None, None]
    return Image.fromarray(base.clip(0, 255).astype(np.uint8)).convert("RGBA")


BACK_L, BACK_V = backdrop((1920, 1080)), backdrop((1080, 1350))


# ------------------------------------------------------------------ inbox insert
INBOX_IM = Image.open(INBOX).convert("RGB")


INBOX_X_IM = Image.open(INBOX_X).convert("RGB")


def inbox_frame(size, box, ot_local, hl_alpha, narrow=False):
    img = crop_css(INBOX_X_IM if narrow else INBOX_IM, box, size).convert("RGBA")
    if hl_alpha > 0:
        s = size[0] / box[2]
        ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        for x, y, w, h in (NEWTIME_X if narrow else NEWTIME):
            rx, ry = (x - box[0]) * s, (y - box[1]) * s
            d.rounded_rectangle((rx - 4, ry - 3, rx + w * s + 4, ry + h * s + 4), radius=int(6 * s),
                                fill=(255, 205, 80, int(70 * hl_alpha)), outline=(240, 170, 40, int(255 * hl_alpha)), width=3)
        img.alpha_composite(ov)
    return img


INBOX_L = [(0, (120, 0, 1040, 585)), (3.95, (190, 40, 900, 506))]
INBOX_V = [(0, (0, 0, 560, 520)), (3.95, (14, 40, 532, 494))]

# ------------------------------------------------------------------ compose
CLEAN = False  # the clean master: no editorial labels, pills or end card


def labels(img, beat, ot, landscape):
    if CLEAN:
        return
    i = 0 if landscape else 1
    W = img.width
    for wa, wb in ts_windows:
        p = TS[i]
        put(img, p, (W - 36 - p.width, 34), fade(ot, wa, wb))
    for key, beat_name in (("memory", "memory"), ("email", "email")):
        a, b = seg_out[[s[4] for s in SEGS].index(beat_name)]
        p = LBL[key][i]
        put(img, p, (40, img.height - 40 - p.height), fade(ot, a + 0.05, b, 0.18))


def compose(ot, landscape):
    size = (1920, 1080) if landscape else (1080, 1350)
    s, st, local = locate(ot)
    src, _, _, _, beat = s
    canvas = (BACK_L if landscape else BACK_V).copy()
    if src == "phone":
        return compose_phone(canvas, st, ot, landscape)
    if src == "inbox":
        keys = INBOX_L if landscape else INBOX_V
        box = at(keys, local)
        hl = 0.0 if CLEAN else max(0.0, min(1.0, (local - 0.6) / 0.3))
        if landscape:
            img = inbox_frame(size, box, local, hl)
            canvas = img
        else:
            w = 1080
            h = int(round(box[3] * w / box[2]))
            img = inbox_frame((w, h), box, local, hl, narrow=True)
            canvas.alpha_composite(img, (0, (1350 - h) // 2))
        labels(canvas, beat, ot, landscape)
        return canvas
    if beat == "memory" and landscape:
        # The memory reads best as the narrow window's card, floated on the backdrop.
        img = crop_css(desktop_frame(beat, st, narrow=True), at(V["memory"], local), (1003, 840)).convert("RGBA")
        mask = Image.new("L", img.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, img.width - 1, img.height - 1), radius=22, fill=255)
        sh = Image.new("L", (img.width + 80, img.height + 80), 0)
        ImageDraw.Draw(sh).rounded_rectangle((40, 52, 40 + img.width, 52 + img.height), radius=22, fill=170)
        x0, y0 = (1920 - img.width) // 2, (1080 - img.height) // 2
        canvas.paste((0, 0, 0, 255), (x0 - 40, y0 - 40), sh.filter(ImageFilter.GaussianBlur(18)))
        canvas.paste(img, (x0, y0), mask)
        labels(canvas, beat, ot, landscape)
        return canvas
    frame = desktop_frame(beat, st, narrow=not landscape)
    keys = (L if landscape else V)[beat]
    box = at(keys, local)
    if landscape:
        canvas = crop_css(frame, box, size).convert("RGBA")
    else:
        w = 1080
        h = int(round(box[3] * w / box[2]))
        img = crop_css(frame, box, (w, h)).convert("RGBA")
        canvas.alpha_composite(img, (0, (1350 - h) // 2))
    labels(canvas, beat, ot, landscape)
    return canvas


def compose_phone(canvas, st, ot, landscape):
    end_k = 0.0 if CLEAN else ease(max(0.0, min(1.0, (ot - END_AT) / 0.9)))
    if landscape:
        h = 980
        dev = phone_device(phone_screen(st, h - 70))
        x = (1920 - dev.width) / 2 + end_k * 330
        canvas.alpha_composite(dev, (int(x), int((1080 - dev.height) / 2)))
        put(canvas, END_L, (300 - 20 * (1 - end_k), 1080 / 2 - END_L.height / 2), end_k)
    else:
        h = int(1230 - 180 * end_k)
        dev = phone_device(phone_screen(st, h - 70))
        canvas.alpha_composite(dev, (int((1080 - dev.width) / 2), int(34)))
        put(canvas, END_V, (80, 1350 - END_V.height - 40 + 20 * (1 - end_k)), end_k)
    # The cut to the phone: a short dissolve from the sent card.
    a = beat_start("arrive")
    if a <= ot < a + 0.35:
        prev = compose(a - 1.0 / FPS, landscape)
        k = (ot - a) / 0.35
        canvas = Image.blend(prev, canvas, ease(k))
    return canvas


# ------------------------------------------------------------------ audio
def tone(freq, dur_s, sr, decay, amp):
    t = np.arange(int(dur_s * sr)) / sr
    return np.sin(2 * np.pi * freq * t) * np.exp(-t / decay) * amp


def click(sr, rng, amp=0.26):
    n = int(0.03 * sr)
    x = rng.standard_normal(n) * np.exp(-np.arange(n) / (0.004 * sr))
    x = np.convolve(x, np.ones(6) / 6, mode="same")
    return x * amp


def event_out_times():
    take_ev = json.loads((REC / "take/events.json").read_text())
    clicks = []
    for e in take_ev:
        if e["type"] in ("mic", "send", "create-link", "approve-send"):
            for s, (oa, ob) in zip(SEGS, seg_out):
                if s[0] == "take" and s[1] <= e["t"] <= s[2]:
                    clicks.append(oa + e["t"] - s[1])
    mem_ev = json.loads((REC / "memory/events.json").read_text())
    return clicks


def build_audio():
    sr = 48000
    n = int(math.ceil(TOTAL * sr))
    voice = np.zeros(n)
    for k in lines:
        tmp = BUILD / f"{k}.48k.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(VO / f"{k}.wav"), "-ar", str(sr), "-ac", "1",
                        "-af", "highpass=f=90", str(tmp)], check=True)
        x, _ = sf.read(str(tmp))
        if k == "maya":  # a laptop mic in a room, close and dry
            x = np.convolve(x, np.r_[1.0, np.zeros(int(0.011 * sr)), 0.12], mode="full")[: len(x)]
        i = int(vo_at[k] * sr)
        voice[i:i + len(x)] += x[: n - i]
    sfx = np.zeros(n)
    rng = np.random.default_rng(11)
    for t_ in event_out_times():
        i = int(t_ * sr)
        c = click(sr, rng)
        sfx[i:i + len(c)] += c[: n - i]
    # phone: the message lands, and the tap on the preview
    arrive = out_of("arrive", 5.15)
    tap = out_of("open", 8.45)
    for t_, f1, f2 in ((arrive, 1046.5, 1568.0),):
        i = int(t_ * sr)
        p = tone(f1, 0.25, sr, 0.06, 0.045)
        p2 = tone(f2, 0.3, sr, 0.08, 0.034)
        sfx[i:i + len(p)] += p[: n - i]
        j = i + int(0.07 * sr)
        sfx[j:j + len(p2)] += p2[: n - j]
    c = click(sr, rng, 0.2)
    i = int(tap * sr)
    sfx[i:i + len(c)] += c[: n - i]

    m, msr = sf.read(str(WORK / "music/track.wav"))
    if m.ndim > 1:
        m = m.mean(axis=1)
    if msr != sr:
        tmp = BUILD / "music48.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(WORK / "music/track.wav"), "-ac", "1", "-ar", str(sr), str(tmp)], check=True)
        m, _ = sf.read(str(tmp))
    # Desktop: the groove, started 1.4 s late so the beat lands after "ten
    # thirty". Phone: the score's own soft-keys outro (bar 19 on), no drums
    # or bass, crossfaded in on the cut.
    lead = int(1.4 * sr)
    desk = np.pad(m, (lead, 0))
    desk = np.pad(desk, (0, max(0, n - len(desk))))[:n]
    tail_from = int(18 * 4 * 60 / 86 * sr)
    soft = m[tail_from:]
    k0 = int((PHONE_AT - 0.3) * sr)
    phone = np.zeros(n)
    seg = soft[: n - k0]
    phone[k0:k0 + len(seg)] = seg
    xf = np.clip((np.arange(n) - k0) / (0.9 * sr), 0, 1)
    m = desk * (1 - xf) + phone * xf
    tt = np.arange(n) / sr
    # level automation (dB): bed under the desktop, near silent on the phone reveal
    pts = [(0, -12), (0.9, -12), (2.0, -20), (beat_start("memory") - 0.3, -14), (beat_start("memory") + 0.2, -19),
           (beat_start("found"), -12), (PHONE_AT - 0.4, -12), (PHONE_AT + 0.6, -18), (END_AT, -18), (END_AT + 1.0, -16), (TOTAL, -28)]
    gdb = np.interp(tt, [p[0] for p in pts], [p[1] for p in pts])
    rms = lambda a: math.sqrt(np.mean(a[np.abs(a) > 1e-4] ** 2))
    m = m / rms(m) * rms(voice) * 10 ** (gdb / 20) * 10 ** (4 / 20)
    env = (np.abs(voice) > 0.01).astype(float)
    win = int(0.35 * sr)
    env = np.clip(np.convolve(env, np.ones(win) / win, mode="same") * 3, 0, 1)
    m *= 10 ** (-7 * env / 20)
    fi = int(0.6 * sr)
    m[:fi] *= np.linspace(0, 1, fi)
    fo = int(1.5 * sr)
    m[-fo:] *= np.linspace(1, 0, fo)
    mix = voice + m + sfx
    raw = BUILD / "mix_raw.wav"
    sf.write(str(raw), np.stack([mix, mix], axis=1), sr, subtype="FLOAT")
    p = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(raw), "-af", "loudnorm=I=-16:TP=-1.5:LRA=25:print_format=json",
                        "-f", "null", "-"], capture_output=True, text=True)
    blk = p.stderr[p.stderr.rindex("Parsed_loudnorm"):]
    js = json.loads(blk[blk.index("{"):blk.rindex("}") + 1])
    # LRA 25 keeps loudnorm linear: the quiet phone reveal must stay quiet.
    af = (f"loudnorm=I=-16:TP=-1.5:LRA=25:measured_I={js['input_i']}:measured_TP={js['input_tp']}:"
          f"measured_LRA={js['input_lra']}:measured_thresh={js['input_thresh']}:offset={js['target_offset']}:linear=true")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-af", af + ",aresample=48000", "-c:a", "pcm_s24le",
                    str(BUILD / "mix.wav")], check=True)
    print("audio:", js["input_i"], "-> -16")


def render(kind):
    size, name = {
        "x": ("1080x1350", f"{NAME}-X-1080x1350.mp4"),
        "yt": ("1920x1080", f"{NAME}-YouTube-1920x1080.mp4"),
        "clean": ("1920x1080", f"{NAME}-clean-master-1920x1080.mp4"),
    }[kind]
    out = OUT / name
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", size, "-r", str(FPS), "-i", "-",
           "-i", str(BUILD / "mix.wav"), "-map", "0:v", "-map", "1:a",
           "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-profile:v", "high", "-r", str(FPS),
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(out)]
    global CLEAN
    CLEAN = kind == "clean"
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for fi in range(NF):
        img = compose(fi / FPS, landscape=(kind != "x"))
        p.stdin.write(img.convert("RGB").tobytes())
    p.stdin.close()
    returncode = p.wait()
    if returncode != 0:
        raise subprocess.CalledProcessError(returncode, cmd)
    print("wrote", out)


def stills():
    for ot in [0.5, 3.0, 5.5, 7.0, 9.0, 11.0, 13.0, 15.5, 18.5, 21.5, 24.0, 26.5, 28.5, 31.0, 33.0, 35.5, 38.0, 40.0, TOTAL - 0.5]:
        for land in (True, False):
            if ot < TOTAL:
                compose(ot, land).convert("RGB").save(BUILD / f"still_{'L' if land else 'V'}_{ot:05.1f}.jpg", quality=85)


def cover():
    """Phone on the itinerary beside "I never said his name." (1920x1080 and 1080x1350)."""
    st = SEGS[-1][2] - 0.1
    for land in (True, False):
        size = (1920, 1080) if land else (1080, 1350)
        c = (BACK_L if land else BACK_V).copy()
        f = serif(96 if land else 84, italic=True)
        txt = "I never said\nhis name."
        if land:
            dev = phone_device(phone_screen(st, 910))
            c.alpha_composite(dev, (1920 - dev.width - 190, (1080 - dev.height) // 2))
            d = ImageDraw.Draw(c)
            d.multiline_text((190, 330), txt, font=f, fill=(245, 238, 226), spacing=18)
            d.text((194, 640), "H E Y D I T T O", font=font(32, "Bold"), fill=(233, 154, 45))
        else:
            dev = phone_device(phone_screen(st, 960))
            c.alpha_composite(dev, ((1080 - dev.width) // 2, 30))
            d = ImageDraw.Draw(c)
            d.multiline_text((90, 1090), txt, font=f, fill=(245, 238, 226), spacing=10)
            d.text((800, 1285), "H E Y D I T T O", font=font(26, "Bold"), fill=(233, 154, 45))
        c.convert("RGB").save(OUT / f"{NAME}-cover-{'1920x1080' if land else '1080x1350'}.png")


if __name__ == "__main__":
    print(f"total {TOTAL:.2f}s, {NF} frames")
    print("segments", [(s[4], round(a, 2), round(b, 2)) for s, (a, b) in zip(SEGS, seg_out)])
    print("vo", {k: (round(v, 2), round(v + dur[k], 2)) for k, v in vo_at.items()}, "'The class' at", round(char_t("nar", "The class"), 2),
          "email insert at", round(beat_start("email"), 2))
    print("time shortened", [(round(a, 2), round(b, 2)) for a, b in ts_windows], "end card", round(END_AT, 2))
    for kind in ("x", "yt"):
        (OUT / f"{NAME}-{'X-1080x1350' if kind == 'x' else 'YouTube-1920x1080'}.srt").write_text(srt, encoding="utf-8")
    (OUT / f"{NAME}-clean-master-1920x1080.srt").write_text(srt, encoding="utf-8")
    json.dump({"segments": SEGS, "seg_out": seg_out, "vo_at": vo_at, "cues": cues, "ts": ts_windows, "end": END_AT},
              open(BUILD / "timeline.json", "w"), indent=1)
    if ONLY == "srt":
        sys.exit()
    if ONLY == "stills":
        stills()
        sys.exit()
    if ONLY == "cover":
        cover()
        sys.exit()
    if ONLY in (None, "audio", "remux"):
        build_audio()
    if ONLY == "remux":
        for f in OUT.glob(f"{NAME}-*.mp4"):
            tmp = f.with_suffix(".tmp.mp4")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(f), "-i", str(BUILD / "mix.wav"), "-map", "0:v", "-map", "1:a",
                            "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", str(tmp)], check=True)
            tmp.replace(f)
            print("remuxed", f.name)
        sys.exit()
    for k in ("x", "yt", "clean"):
        if ONLY in (None, k):
            render(k)
    if ONLY is None:
        cover()
