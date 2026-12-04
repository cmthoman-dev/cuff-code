"""Synthesises the demo's background music (nothing is sampled or downloaded, so there is no licence to carry).
   python music.py        -> public/music/bed.wav  (a soft pad on four slow chords, a faint pulse)
   python music.py alt    -> public/music/alt.wav  (the same chords as a sparse, bell-like arpeggio)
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
if name == 'bed':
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
