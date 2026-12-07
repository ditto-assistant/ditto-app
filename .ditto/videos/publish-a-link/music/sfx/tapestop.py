# usage: tapestop.py <in.wav> <start_s> <dur_s> <out.wav>
# Plays a slice with the tape speed falling from 1 to 0 (quadratic), like a deck stopping.
import sys, numpy as np, soundfile as sf
src, start, dur, out = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
x, sr = sf.read(src, always_2d=True)
x = x[int(start * sr): int((start + dur * 2) * sr)]
n = int(dur * sr)
t = np.arange(n) / n
speed = (1 - t) ** 1.6
pos = np.cumsum(speed)
pos = np.clip(pos, 0, len(x) - 2)
i = pos.astype(int); f = (pos - i)[:, None]
y = x[i] * (1 - f) + x[i + 1] * f
# lowpass-ish darkening as it slows: simple one-pole with cutoff falling
a = 0.15 + 0.8 * t
for c in range(y.shape[1]):
    z = 0.0
    for k in range(n):
        z += (1 - a[k]) * (y[k, c] - z)
        y[k, c] = z
y *= np.minimum(1, (1 - t) * 6)[:, None]
y /= max(1e-9, np.abs(y).max()) / 0.8
sf.write(out, y, sr)
