"""Synthesises the demo's background music (nothing is sampled or downloaded, so there is no licence to carry).
   python music.py        -> public/music/bed.wav  (a soft pad on four slow chords, a faint pulse)
   python music.py alt    -> public/music/alt.wav  (the same chords as a sparse, bell-like arpeggio)
   python music.py up1|up2|up3 -> warm, upbeat major-key beds with a motif, shaker, claps and a gentle bass, no pads:
                                  up1 piano (108 BPM, C), up2 marimba (116 BPM, G), up3 plucked guitar-like (112 BPM, F)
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

def piano(f, d=1.0):
    x = np.arange(int(SR * d)) / SR
    w = sum(a * np.sin(2 * np.pi * f * k * x) * np.exp(-x * (3 + 2.2 * k)) for k, a in ((1, 1), (2, .45), (3, .25), (4, .12)))
    return w * np.minimum(1, x * 800)
def marimba(f, d=0.4):
    x = np.arange(int(SR * d)) / SR
    return (np.sin(2 * np.pi * f * x) * np.exp(-x * 9) + 0.5 * np.sin(2 * np.pi * f * 4 * x) * np.exp(-x * 30)) * np.minimum(1, x * 900)
def shaker(): return noise(0.06, 55)
def clap():
    return sum(noise(0.12, 38) * (np.arange(int(SR * 0.12)) > int(SR * dly)) for dly in (0, .008, .016)) / 3
def tom(f=95, d=0.3):
    x = np.arange(int(SR * d)) / SR
    return np.sin(2 * np.pi * f * x * (1 + 0.3 * np.exp(-x * 25))) * np.exp(-x * 11)
def both(at, sig, g, pan=0.5):
    put(L, at, sig, g * (1 - pan) * 2 * 0.5 + g * 0.5 * (1 - pan)); put(R, at, sig, g * pan)

# Warm, forward-moving beds: a bright motif over I - V - vi - IV, a shaker, soft claps, a gentle bass. No pads, no minor keys.
# motif: 8 eighth-note steps per bar as semitone offsets above the chord's root (None is a rest); the chord is major or minor (vi).
UP = {
    'up1': dict(bpm=108, root=60, prog=[(0, 0), (7, 0), (9, 1), (5, 0)], voice='piano',
                motif=[12, None, 16, 19, None, 16, 14, None]),
    'up2': dict(bpm=116, root=67, prog=[(0, 0), (5, 0), (9, 1), (7, 0)], voice='marimba',
                motif=[12, 16, None, 19, 16, None, 24, 19]),
    'up3': dict(bpm=112, root=65, prog=[(0, 0), (7, 0), (9, 1), (5, 0)], voice='pluck',
                motif=[7, 12, 16, 12, 7, 12, 19, 16]),
}
if name in UP:
    u = UP[name]
    beat = 60.0 / u['bpm']; bar = beat * 4
    for b in range(int(SECS / bar) + 1):
        off, minor = u['prog'][b % 4]
        r = u['root'] + off
        third = 3 if minor else 4
        t0 = b * bar
        # gentle bass: the root on 1, and a lift on the "and" of 2 and on 4
        for k, n in ((0, r - 24), (1.5, r - 24), (3, r - 24 + 7)):
            both(t0 + k * beat, soft(midi(n), 0.5), 0.3)
        for e in range(8):
            te = t0 + e * beat / 2
            both(te, shaker(), 0.05 if e % 2 == 0 else 0.03, 0.3 + 0.4 * (e % 2))
            st = u['motif'][e]
            if st is not None:
                # the motif follows the chord: the third is minor or major, the rest as written
                n = r + st - (1 if (minor and st % 12 == 4) else 0) + (0 if not minor else 0)
                f = midi(n)
                sig = piano(f) if u['voice'] == 'piano' else marimba(f) if u['voice'] == 'marimba' else pluck(f, 0.35, 0.5)
                both(te, sig, 0.16 if e % 2 == 0 else 0.11, 0.35 + 0.3 * (e % 3) / 2)
        for k in (1, 3):
            both(t0 + k * beat, clap(), 0.07)
        if u['voice'] != 'pluck' or b % 2 == 0:
            both(t0, tom(), 0.22)
        # a chord on the first beat, soft, so the motif has something to sit on
        for n in (r, r + third, r + 7):
            both(t0, piano(midi(n)) if u['voice'] == 'piano' else pluck(midi(n), 0.5, 0.25), 0.07)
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
