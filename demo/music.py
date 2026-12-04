"""Synthesises the demo's background music (nothing is sampled or downloaded, so there is no licence to carry).
   python music.py        -> public/music/bed.wav  (a soft pad on four slow chords, a faint pulse)
   python music.py alt    -> public/music/alt.wav  (the same chords as a sparse, bell-like arpeggio)
   python music.py up1|up2|up3 -> upbeat major-key beds, 104-118 BPM: up1 plucked arpeggio with a soft kick, up2 off-beat stabs and claps,
                                  up3 sparkling sixteenth plucks
Both are 150 seconds at 22 kHz, stereo, quiet; the video lowers them further under each line of narration."""
import sys
import wave
import numpy as np

SR, SECS = 22050, 150
name = sys.argv[1] if len(sys.argv) > 1 else 'bed'
t = np.arange(SR * SECS) / SR
rng = np.random.default_rng(7)
# Am - F - C - G, 8 seconds each, as note frequencies (Hz).
CH = [[110.0, 220.0, 261.63, 329.63], [87.31, 174.61, 261.63, 349.23], [130.81, 196.0, 261.63, 329.63], [98.0, 196.0, 246.94, 293.66]]
BAR = 8.0

def chord_gain(i, k):
    # Each chord fades in and out over its bar, overlapping its neighbours.
    ph = (t - k * BAR) / BAR
    return np.clip(np.sin(np.pi * np.clip(ph + 0.25, 0, 1.5) / 1.5), 0, 1) if i >= 0 else 0

L = np.zeros_like(t); R = np.zeros_like(t)

def midi(n): return 440.0 * 2 ** ((n - 69) / 12)
def put(buf, at, sig, gain=1.0):
    i = int(at * SR)
    if i >= len(buf): return
    sig = sig[: len(buf) - i]
    buf[i:i + len(sig)] += sig * gain
def pluck(f, d=0.5, bright=0.35):
    x = np.arange(int(SR * d)) / SR
    return (np.sin(2 * np.pi * f * x) + bright * np.sin(2 * np.pi * f * 2 * x) + bright / 3 * np.sin(2 * np.pi * f * 3 * x)) * np.exp(-x * 7) * np.minimum(1, x * 600)
def soft(f, d=0.9):
    x = np.arange(int(SR * d)) / SR
    return np.sin(2 * np.pi * f * x) * np.exp(-x * 3.5) * np.minimum(1, x * 300)
def kick(d=0.25):
    x = np.arange(int(SR * d)) / SR
    return np.sin(2 * np.pi * (48 * x + 90 * (1 - np.exp(-x * 30)) / 30)) * np.exp(-x * 14)
def noise(d, decay, hp=True):
    x = np.arange(int(SR * d)) / SR
    n = rng.standard_normal(len(x))
    if hp: n = np.diff(n, prepend=0)
    return n * np.exp(-x * decay)

UP = {
    # name: bpm, root midi, chord roots (semitones from root), minor flags per chord
    'up1': dict(bpm=110, root=60, prog=[(0, 0), (7, 0), (9, 1), (5, 0)], style='arp'),
    'up2': dict(bpm=118, root=67, prog=[(0, 0), (5, 0), (9, 1), (7, 0)], style='stab'),
    'up3': dict(bpm=104, root=62, prog=[(0, 0), (9, 1), (5, 0), (7, 0)], style='spark'),
}
if name in UP:
    u = UP[name]
    beat = 60.0 / u['bpm']; bar = beat * 4
    nbars = int(SECS / bar) + 1
    for b in range(nbars):
        off, minor = u['prog'][b % 4]
        r = u['root'] + off
        tri = [r, r + (3 if minor else 4), r + 7]
        t0 = b * bar
        # a warm pad, one chord per bar
        for n in tri:
            for det, buf in ((0.998, L), (1.002, R)):
                x = np.arange(int(SR * (bar + 0.4))) / SR
                env = np.minimum(1, x / 0.15) * np.minimum(1, (bar + 0.4 - x) / 0.4)
                put(buf, t0, np.sin(2 * np.pi * midi(n - 12) * det * x) * env, 0.07)
        # bass on the beat's off-beats
        for k in (0, 1.5, 2.5, 3):
            put(L, t0 + k * beat, soft(midi(r - 24), 0.45), 0.26); put(R, t0 + k * beat, soft(midi(r - 24), 0.45), 0.26)
        for k in range(4):
            tk = t0 + k * beat
            if u['style'] == 'arp':
                if k in (0, 2):
                    put(L, tk, kick(), 0.5); put(R, tk, kick(), 0.5)
                for e in range(2):
                    h = noise(0.05, 70); put(L, tk + e * beat / 2 + beat / 4, h, 0.035); put(R, tk + e * beat / 2 + beat / 4, h, 0.035)
                for e in range(2):
                    n = [tri[0] + 12, tri[1] + 12, tri[2] + 12, tri[1] + 12][(k * 2 + e) % 4]
                    put(L if (k + e) % 2 else R, tk + e * beat / 2, pluck(midi(n), 0.4), 0.2)
            elif u['style'] == 'stab':
                put(L, tk, kick(), 0.45); put(R, tk, kick(), 0.45)
                if k in (1, 3):
                    c = noise(0.14, 30); put(L, tk, c, 0.06); put(R, tk, c, 0.06)
                for e in (0.5,):
                    for n in tri:
                        put(L, tk + e * beat, pluck(midi(n + 12), 0.22, 0.2), 0.11); put(R, tk + e * beat, pluck(midi(n + 12), 0.22, 0.2), 0.11)
                h = noise(0.04, 90); put(L, tk + beat / 2, h, 0.03); put(R, tk + beat / 2, h, 0.03)
            else:
                put(L, tk, kick(), 0.4); put(R, tk, kick(), 0.4)
                for e in range(4):
                    n = [tri[0] + 12, tri[2] + 12, tri[1] + 24, tri[2] + 12][e]
                    put(R if e % 2 else L, tk + e * beat / 4, pluck(midi(n), 0.25, 0.5), 0.13)
                h = noise(0.04, 90); put(L, tk + beat / 2, h, 0.04); put(R, tk + beat / 2, h, 0.04)
elif name == 'bed':
    for k in range(int(SECS / BAR) + 1):
        notes = CH[k % 4]
        env = np.clip(np.sin(np.pi * np.clip((t - k * BAR + 1.5) / (BAR + 3), 0, 1)), 0, 1) ** 1.5
        for j, f in enumerate(notes):
            for det, side in ((0.997, 0), (1.003, 1)):
                w = np.sin(2 * np.pi * f * det * t + j) * 0.5 + np.sin(2 * np.pi * f * 2 * det * t) * 0.08
                (L if side == 0 else R).__iadd__(w * env * (0.5 if j == 0 else 0.3))
    pulse = 0.55 + 0.45 * np.sin(2 * np.pi * t / 4.0)   # a slow breathing swell
    L *= pulse; R *= pulse
else:
    step = 0.5
    for n in range(int(SECS / step)):
        k = int(n * step / BAR)
        f = CH[k % 4][[1, 2, 3, 2][n % 4]] * (2 if n % 8 >= 4 else 1)
        t0 = n * step
        m = t >= t0
        d = np.where(m, t - t0, 0)
        w = (np.sin(2 * np.pi * f * d) + 0.3 * np.sin(2 * np.pi * f * 2.01 * d)) * np.exp(-d * 2.6) * m * 0.25
        pan = 0.3 + 0.4 * ((n * 7) % 5) / 4
        L += w * (1 - pan); R += w * pan
    # a quiet pad underneath
    for k in range(int(SECS / BAR) + 1):
        env = np.clip(np.sin(np.pi * np.clip((t - k * BAR + 1.5) / (BAR + 3), 0, 1)), 0, 1)
        w = np.sin(2 * np.pi * CH[k % 4][0] * t) * env * 0.25
        L += w; R += w
fade = np.clip(t / 3, 0, 1) * np.clip((SECS - t) / 3, 0, 1)
out = np.stack([L * fade, R * fade], 1)
out = out / np.abs(out).max() * 0.5
with wave.open(f'public/music/{name}.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((out * 32767).astype('<i2').tobytes())
print(name, 'done')
