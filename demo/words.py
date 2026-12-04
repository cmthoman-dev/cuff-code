# When each word of every narration line starts, so the picture can follow the words: the dictated lines appear on the watch as they
# are said, a tap lands on the word that names it, a diagram's box comes in with its name. The voice server gives no word times, so the
# line is heard back by the dictation model (Whisper, on the CPU) with word times, and those are matched to the words of the script
# (lines.js is the truth; a word Whisper heard differently gets a time between its neighbours).
# Writes src/words.json: { id: [the second each word starts] }, the words being the line's text split at spaces.
#   <the dictation server's python> words.py [ids...]      (bridge/stt/.venv, see ../docs/SETUP.md; it has faster-whisper)
import difflib
import json
import os
import re
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel

here = os.path.dirname(os.path.abspath(__file__))
lines = json.loads(subprocess.check_output(['node', '-e', "console.log(JSON.stringify(require('./lines').LINES))"], cwd=here))
out_file = os.path.join(here, 'src', 'words.json')
out = json.load(open(out_file)) if os.path.exists(out_file) else {}
model = WhisperModel(os.environ.get('CUFF_STT_MODEL', 'distil-small.en'), device='cpu', compute_type='int8')
plain = lambda w: re.sub(r"[^a-z0-9']", '', w.lower())

for id in sys.argv[1:] or list(lines):
    wav = os.path.join(here, 'public', 'voice', id + '.wav')
    if not os.path.exists(wav):
        continue
    script = lines[id]['text'].split(' ')
    raw = open(wav, 'rb').read()  # 16-bit mono, as voice.js writes it; Whisper wants 16 kHz
    rate = int.from_bytes(raw[24:28], 'little')
    pcm = np.frombuffer(raw[44:len(raw) - (len(raw) - 44) % 2], dtype='<i2').astype(np.float32) / 32768
    sound = np.interp(np.arange(0, len(pcm), rate / 16000), np.arange(len(pcm)), pcm).astype(np.float32)
    segments, info = model.transcribe(sound,language='en', beam_size=5, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
    heard = [w for s in segments for w in s.words]
    a, b = [plain(w) for w in script], [plain(w.word) for w in heard]
    times = [None] * len(script)
    for i, j, n in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        for k in range(n):
            times[i + k] = heard[j + k].start
    times[0] = 0.0
    # A word that was not matched: spread between its matched neighbours (the end of the sound after the last one).
    known = [i for i, t in enumerate(times) if t is not None]
    for x, y in zip(known, known[1:] + [len(script)]):
        end = times[y] if y < len(script) else info.duration
        for k in range(x + 1, y):
            times[k] = times[x] + (end - times[x]) * (k - x) / (y - x)
    for k in range(1, len(times)):
        times[k] = max(times[k], times[k - 1])
    out[id] = [round(t, 2) for t in times]
    missed = len(script) - len(known)
    print(id, f'{info.duration:.2f}s', f'{missed} of {len(script)} words placed between neighbours' if missed else 'ok', flush=True)

json.dump(out, open(out_file, 'w'), separators=(',', ':'))
open(out_file, 'a').write('\n')
