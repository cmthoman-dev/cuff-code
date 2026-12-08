"""Speech to text for the watch's voice messages, on this PC (faster-whisper, distil-small.en on the
Nvidia card: about 0.15 s a pass and ~0.5 GB of its memory; the CPU with distil-small.en if there is no card).

The bridge starts this once and keeps it running. It listens only on localhost: each TCP connection
is one message. The bridge pipes in 16 kHz mono 16-bit audio as the watch records it and half-closes
when you tap Send; this answers in lines of JSON: {"partial": "..."} while you speak, then
{"text": "..."} or {"error": "..."}. Each partial also says how much of the audio has been read for it,
{"at": ms}, and each voice-match answer where its block of audio ends: with the audio the watch has sent,
that tells the watch whether the text has caught up with what was said (it waits for that before it
starts counting down to send). Each partial also says whether the text is still settling
({"settling": true}): words of the part being spoken are not final yet, or a finished part is still
being re-read carefully. The watch starts no countdown until it has settled.

Speech is cut into parts at pauses. The part being spoken is re-read about five times a second for
live text; once a pause ends it, its text is kept and no longer changes (no flicker). Each part is read
with the text before it, minus its last full stop, as context, so a sentence you pause in can carry on.
Each finished part is then re-read carefully (beam search) in the background and swapped in; on Send
only the last part is left to read.
"""
import collections
import hashlib
import hmac
import json
import os
import re
import socket
import socketserver
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
import time

import glob

# The libraries below (ONNX Runtime, Hugging Face Hub) can send usage telemetry unless told not to, and
# read these switches when they are first imported. They are set here, before that, so a server started
# by hand behaves as the bridge's own start does. A value you set yourself, even "0", is left alone.
TELEMETRY_OFF = {"ORT_DISABLE_TELEMETRY": "1", "HF_HUB_DISABLE_TELEMETRY": "1", "DO_NOT_TRACK": "1"}
for _name, _value in TELEMETRY_OFF.items():
    if not os.environ.get(_name):
        os.environ[_name] = _value


def resolve_cpus(spec, count):
    """The CPUs a CUFF_STT_CPUS value names on a computer with [count] logical CPUs, as
    (sorted list or None for all, warning). Same rules as bridge/cpus.js: empty is all; a list such as
    "8-15", "8,10,12-15" or "2,5,9-11"; CPUs this computer doesn't have are dropped; a list with none
    that exist, or one that isn't a list, means all. Never raises."""
    count = max(1, int(count or 1))
    text = "".join(str(spec or "").split())
    if not text:
        return None, ""
    want, gone = set(), []
    for part in text.split(","):
        m = re.fullmatch(r"(\d{1,6})(?:-(\d{1,6}))?", part)
        if not m or (m.group(2) is not None and int(m.group(2)) < int(m.group(1))):
            return None, 'ignoring "%s": not a list of CPU numbers and ranges such as 8-15; using all CPUs' % spec
        lo = int(m.group(1))
        hi = lo if m.group(2) is None else int(m.group(2))
        want.update(range(lo, min(hi, count - 1) + 1))
        if hi >= count:
            gone.append(str(hi) if max(lo, count) == hi else "%d-%d" % (max(lo, count), hi))
    warning = ""
    if gone and not want:
        warning = "%s names no CPU that exists (this computer has %d: 0-%d); using all CPUs" % (spec, count, count - 1)
    elif gone:
        warning = "%s names CPUs that do not exist (this computer has %d: 0-%d); ignoring %s" % (spec, count, count - 1, ",".join(gone))
    if not want or len(want) >= count:
        return None, warning
    return sorted(want), warning


def pin_cpus(spec):
    """Keeps this process (the speech and voice-match models) to the logical CPUs in
    CUFF_STT_CPUS, so it doesn't fight builds on the others. The count is read here, at run
    time. Empty: all of them. A wrong setting never stops speech."""
    cpus, warning = resolve_cpus(spec, os.cpu_count())
    if warning:
        print("CUFF_STT_CPUS: " + warning, file=sys.stderr, flush=True)
    if not cpus:
        return
    try:
        if sys.platform == "win32":
            import ctypes
            mask = sum(1 << c for c in cpus)
            k = ctypes.windll.kernel32
            k.GetCurrentProcess.restype = ctypes.c_void_p
            k.SetProcessAffinityMask.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
            k.SetProcessAffinityMask(k.GetCurrentProcess(), mask)
        else:
            os.sched_setaffinity(0, set(cpus))
    except Exception:
        pass


STT_CPUS = os.environ.get("CUFF_STT_CPUS", "")
pin_cpus(STT_CPUS)

# The CUDA libraries are pip packages in this venv (nvidia-cublas-cu12, nvidia-cudnn-cu12).
for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
    os.add_dll_directory(d)
    os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]

import numpy as np
from faster_whisper import WhisperModel

PORT = int(os.environ.get("CUFF_STT_PORT", "8791"))
MODEL = os.environ.get("CUFF_STT_MODEL", "distil-small.en")


# The Hugging Face models are loaded at the exact commit named in models.json, not at "main" (a branch
# can be changed by whoever owns the repository, a commit cannot). Files already in the Hugging Face
# cache at that commit are used as they are, with no lookup on the network first. Missing or unreadable
# models.json stops the server rather than loading unpinned models without saying so.
def load_pins() -> dict:
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "models.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        raise RuntimeError(f"models.json (the pinned model versions) cannot be read: {e}") from e


PINS = load_pins()


def whisper_pin(name: str):
    """The models.json entry of the Whisper model called [name] (or one of its aliases), None for one that isn't pinned."""
    for m in PINS["huggingface"]:
        if m["role"] == "whisper" and name in [m["name"], *m.get("aliases", [])]:
            return m
    return None


def whisper_revision(name: str):
    """The pinned commit of the Whisper model called [name], None for one that isn't pinned."""
    pin = whisper_pin(name)
    return pin["revision"] if pin else None


def fetch_pinned(fetch, repo: str, name: str, revision: str) -> str:
    """One pinned Hugging Face file: from the cache when it is there at that commit (no network at all),
    otherwise downloaded."""
    try:
        return fetch(repo_id=repo, filename=name, revision=revision, local_files_only=True)
    except (OSError, ValueError):
        return fetch(repo_id=repo, filename=name, revision=revision)


def pinned_files_cached(pin: dict, fetch=None) -> bool:
    """Whether every file of the pinned model is in the Hugging Face cache at its commit. Each is looked up
    one by one, so a half-finished download counts as not cached (the cache's own folder check cannot
    always tell)."""
    if fetch is None:
        from huggingface_hub import hf_hub_download as fetch
    try:
        for f in pin["files"]:
            fetch(repo_id=pin["repo"], filename=f["name"], revision=pin["revision"], local_files_only=True)
    except (OSError, ValueError):
        return False
    return True


def open_whisper(device: str, name: str = "", **kw):
    """The Whisper model called [name] (the configured one when not given), on [device]."""
    name = name or MODEL
    pin = whisper_pin(name)
    rev = pin["revision"] if pin else None
    if rev is None and not os.path.isdir(name):
        print(f"note: Whisper model {name!r} has no pinned commit in models.json: loading whatever its main branch holds", flush=True)
    if pin is not None and pinned_files_cached(pin):
        # All of it is in the cache at that commit: load it without asking Hugging Face anything. If that
        # still fails to find it, the load below fetches it as it always did. A failure to open the model
        # itself (no graphics card, say) is not caught here and is raised as before.
        try:
            return WhisperModel(name, device=device, revision=rev, local_files_only=True, **kw)
        except (OSError, ValueError):
            pass
    return WhisperModel(name, device=device, revision=rev, **kw)


RATE = 16000
PROMPT = "Hi Claude. Can you check the build, and then commit it? Thanks."
MAX_SEGMENT = 28 * RATE  # cut a segment this long even without a pause
PAUSE = int(1.2 * RATE)  # quiet this long ends a part: longer than a pause mid-sentence
WINDOW = RATE // 10

CPU_MODEL = "distil-small.en"  # what the processor reads with: larger ones are too slow there
SLOW_PASS = 2.5  # seconds: a pass on the card that takes longer than this means the card is busy
PROBE_EVERY = 20.0  # seconds between looks at whether the card is free again
PROBE_GOOD = 0.6  # seconds: a one-second test pass this quick means it is
PROBES_NEEDED = 2  # ... this many times running


def device_mode(value) -> str:
    """What CUFF_STT_DEVICE asks for: "cpu" (the processor only), "cuda" (the graphics card
    only) or "auto" (anything else, and the default): the card while it is quick, the processor while
    it is not."""
    v = str(value or "").strip().lower()
    return "cpu" if v == "cpu" else "cuda" if v in ("cuda", "gpu") else "auto"


class CardWatch:
    """Which of the two dictation runs on, in "auto" mode. A graphics card shared with a game or an
    editor makes a pass that takes a tenth of a second take many seconds while that program is busy;
    the processor takes a second or two whatever the card is doing. So: the card, until one pass on
    it is slow; then the processor, with a short test pass on the card now and then, and back to the
    card once the test is quick a few times running. No clock of its own: the caller passes the time."""

    def __init__(self, slow=SLOW_PASS, every=PROBE_EVERY, good=PROBE_GOOD, needed=PROBES_NEEDED):
        self.slow, self.every, self.good, self.needed = slow, every, good, needed
        self.on_card = True
        self.probing = False
        self.last_probe = 0.0
        self.streak = 0

    def card_was_slow(self, now: float) -> bool:
        """A pass on the card took too long. True when this is what moves dictation off it."""
        moved = self.on_card
        self.on_card = False
        self.streak = 0
        self.last_probe = now  # the first look comes a while after, not at once
        return moved

    def should_probe(self, now: float) -> bool:
        return not self.on_card and not self.probing and now - self.last_probe >= self.every

    def probe_started(self, now: float) -> None:
        self.probing = True
        self.last_probe = now

    def probe_done(self, took: float) -> bool:
        """A test pass on the card took [took] seconds. True when dictation goes back to the card."""
        self.probing = False
        if self.on_card:
            return False
        self.streak = self.streak + 1 if took <= self.good else 0
        if self.streak >= self.needed:
            self.on_card = True
            self.streak = 0
            return True
        return False


MODE = device_mode(os.environ.get("CUFF_STT_DEVICE"))
card_model = None  # the model on the graphics card, when there is a working one and it may be used
cpu_model = None  # the model on the processor: there from the start without a card, loaded in the background with one
if MODE != "cpu":
    try:
        card_model = open_whisper("cuda", compute_type="int8_float16")
        # The card's libraries may only turn out to be missing at the first pass.
        list(card_model.transcribe(np.zeros(RATE, dtype=np.float32), language="en", beam_size=1, without_timestamps=True)[0])
    except Exception as e:  # noqa: BLE001
        print(f"no working GPU ({e}); using the CPU", flush=True)
        card_model = None
        MODEL = CPU_MODEL
if card_model is None:
    cpu_model = open_whisper("cpu", compute_type="int8", cpu_threads=8)
DEVICE = "cuda" if card_model is not None else "cpu"
FALLBACK = MODE == "auto" and card_model is not None  # the card, with the processor to fall back on
watch = CardWatch()
cpu_ready = threading.Event()
if cpu_model is not None:
    cpu_ready.set()


def load_cpu_model() -> None:
    """The processor's model, for when the card is busy: loaded once, in the background at the start."""
    global cpu_model
    try:
        m = open_whisper("cpu", CPU_MODEL, compute_type="int8", cpu_threads=8)
        list(m.transcribe(np.zeros(RATE, dtype=np.float32), language="en", beam_size=1, without_timestamps=True)[0])
        cpu_model = m
    except Exception as e:  # noqa: BLE001
        print(f"the CPU model would not load ({e}): dictation stays on the card", flush=True)
    cpu_ready.set()


lock = threading.Lock()  # one pass at a time: they each use all the cores

# Punctuation and capitals for the whole message, from the words alone (a small ONNX model on the CPU,
# ~45 ms): Whisper reads each part on its own and puts a full stop at every pause; this sees the
# sentences whole, however long you stopped in the middle of one.
from punctuators.models import PunctCapSegModelONNX


def load_punct_model(fetch=None, config_cls=None, model_cls=PunctCapSegModelONNX):
    """The punctuation model at its pinned commit. The library's own from_pretrained("pcs_en") takes no
    revision, so the three files it would fetch are fetched here at that commit (the cached copy is used
    as it is when it is there) and the model is built from the folder they are in."""
    if fetch is None:
        from huggingface_hub import hf_hub_download as fetch
    if config_cls is None:
        from punctuators.models.punc_cap_seg_model import PunctCapSegConfigONNX as config_cls
    pin = next(m for m in PINS["huggingface"] if m["role"] == "punctuation")
    names = {f["name"]: fetch_pinned(fetch, pin["repo"], f["name"], pin["revision"]) for f in pin["files"]}
    by_end = {os.path.splitext(n)[1]: n for n in names}  # .model: the tokenizer, .onnx: the network, .yaml: its settings
    spe, onnx, cfg = by_end[".model"], by_end[".onnx"], by_end[".yaml"]
    folders = {os.path.dirname(p) for p in names.values()}
    if len(folders) != 1:
        raise RuntimeError("the punctuation model's files are not in one folder")
    return model_cls(config_cls(spe_filename=spe, model_filename=onnx, config_filename=cfg, directory=folders.pop()))


punct_model = load_punct_model()
punct_lock = threading.Lock()


def punctuate(text: str) -> str:
    words = re.sub(r"[.,?!;:…]+", " ", text).lower().split()
    if not words:
        return ""
    with punct_lock:
        try:
            return punct_model.infer([" ".join(words)], apply_sbd=False)[0]
        except Exception as e:  # noqa: BLE001
            log(f"punctuation failed: {e}")
            return text


def read(m, audio: np.ndarray, before: str, careful: bool):
    """One pass of [m] over [audio]: the words kept, and the ones left out as doubtful."""
    segments, _ = m.transcribe(
        audio, language="en", beam_size=5 if careful else 1, initial_prompt=context(before),
        condition_on_previous_text=False, without_timestamps=True,
        # Silero VAD drops the stretches with no speech first: given silence or room noise, Whisper
        # makes up words ("He said", "Thank you").
        vad_filter=True, vad_parameters={"threshold": 0.45, "min_silence_duration_ms": 500, "speech_pad_ms": 400},
    )
    # A word or two the model itself doubts were speech (a breath or an "uh" while you think comes
    # out as "But." or "Duh."): left out. Real short answers ("Yes.") come with confidence.
    kept, doubtful = [], []
    for s in segments:
        words = s.text.split()
        unsure = s.no_speech_prob > 0.5 or s.avg_logprob < -0.9
        (doubtful if unsure and len(words) <= 2 else kept).append(s.text.strip())
    return " ".join(kept), doubtful


card_pool = ThreadPoolExecutor(max_workers=2)  # the pass on the card, and the test pass


def probe_card() -> None:
    """A one-second test pass on the card, to see whether it is free again."""
    start = time.time()
    try:
        list(card_model.transcribe(np.random.default_rng(0).normal(0, 0.05, RATE).astype(np.float32), language="en", beam_size=1, vad_filter=False, without_timestamps=True)[0])
        took = time.time() - start
    except Exception:  # noqa: BLE001
        took = float("inf")
    if watch.probe_done(took):
        log("the graphics card is free again: dictation is back on it")


def read_somewhere(audio: np.ndarray, before: str, careful: bool):
    """The pass, on the card or the processor (see CardWatch). A pass on the card that is not back in
    SLOW_PASS seconds is left to finish on its own and read again on the processor: nothing waits
    behind a busy card for longer than that."""
    if card_model is None:
        return read(cpu_model, audio, before, careful)
    if not FALLBACK:
        return read(card_model, audio, before, careful)
    now = time.time()
    if watch.on_card:
        job = card_pool.submit(read, card_model, audio, before, careful)
        try:
            return job.result(timeout=watch.slow)
        except FutureTimeout:
            cpu_ready.wait()
            if cpu_model is None:
                return job.result()  # nothing to fall back on
            if watch.card_was_slow(time.time()):
                log(f"the graphics card is busy (a pass took over {watch.slow:g}s): dictation moves to the CPU")
    elif watch.should_probe(now):
        watch.probe_started(now)
        card_pool.submit(probe_card)
    cpu_ready.wait()
    return read(cpu_model if cpu_model is not None else card_model, audio, before, careful)


def transcribe(audio: np.ndarray, before: str = "", careful: bool = False) -> str:
    """[careful]: the final pass, with beam search (several candidates weighed, not just the first
    guess): better words and punctuation, still well under a second on the card."""
    if len(audio) < RATE:  # pad to a second
        audio = np.concatenate([audio, np.zeros(RATE + 1600 - len(audio), dtype=np.float32)])
    with lock:
        start = time.time()
        text, doubtful = read_somewhere(audio, before, careful)
        took = int((time.time() - start) * 1000)
    log(pass_line(careful, len(audio), took, context(before), text, doubtful))
    # Whisper's notes about the sound, not words said: [talking in background], (laughs).
    text = re.sub(r"\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪[^♪]*♪?", " ", text)
    # Filler sounds, said or "heard" in a vibration or a rustle (a notification buzz comes out as
    # "Mhm."): not words a message needs.
    text = FILLER.sub(" ", text)
    text = re.sub(r"\s+([,.?!])", r"", re.sub(r"\s+", " ", text)).strip()
    return re.sub(r"^[,.?!\s]+", "", text)


def pass_line(careful: bool, samples: int, took: int, ctx: str, text: str, doubtful: list) -> str:
    """The log line for one pass: its kind, length and time; the words only when LOG_TEXT is on (what
    was said is the private part), otherwise just how many."""
    line = f"{'careful' if careful else 'live'} {samples / RATE:.1f}s {took}ms"
    if LOG_TEXT:
        return line + f" | ctx: {ctx!r} | {text!r}" + (f" | left out {doubtful!r}" if doubtful else "")
    return line + f" | {len(text.split())} words" + (f" | left out {len(doubtful)} doubtful" if doubtful else "")


FILLER = re.compile(r",?\s*(?<![\w'])(m+h+m+|m+-h+m+|h+m+|u+h+|u+m+|e+r+m+|m{2,})(?![\w'])[,.?!]*", re.IGNORECASE)


def context(before: str) -> str:
    """What Whisper is told came before: the message so far, left open (no final full stop) so it can
    carry the sentence on; or, at the start, a punctuated example to copy the style of."""
    if not before:
        return PROMPT
    # Only the last dozen words or so: a longer prompt makes Whisper repeat words, drop them, or
    # copy phrases out of the prompt.
    tail = " ".join(before.split()[-14:])
    return re.sub(r"\.\s*$", "", tail)


def join(parts):
    """Live segments, cut at pauses: drop the "..." Whisper ends a cut sentence with, and carry on
    in lower case when the previous part didn't end a sentence."""
    out = ""
    for t in parts:
        t = re.sub(r"\s*(\.\.\.|…)\s*$", "", t.strip())
        if not t:
            continue
        if out and out[-1] not in ".?!" and t[:1].isupper() and not t.startswith("I ") and t[:2] != "I'":
            t = t[0].lower() + t[1:]
        # Whisper carried the sentence on (it starts in lower case): the full stop before it goes.
        if out.endswith(".") and not out.endswith("...") and t[:1].islower():
            out = out[:-1]
        out = f"{out} {t}" if out else t
    # A message starts with a capital, even when a filler sound before its first word was dropped.
    return out[:1].upper() + out[1:]


# The bridge's own folder (it passes CUFF_STATE_DIR on when that is set).
STATE = os.environ.get("CUFF_STATE_DIR") or os.path.join(os.path.expanduser("~"), ".cuffcode")
LOG = os.path.join(STATE, "stt.log")
# Who may use this server: the bridge starts it with a random key of that start (CUFF_STT_SECRET;
# it also keeps it in stt-secret in its own folder, which a bridge that comes later reads), and every
# connection must carry proof that it knows it. Without this any program on the computer could send
# audio, or {"enroll": true} and replace your voiceprint. No key at all: every connection is refused.
def load_secret() -> str:
    key = os.environ.get("CUFF_STT_SECRET", "").strip()
    if not key:
        try:
            with open(os.path.join(STATE, "stt-secret"), encoding="utf-8") as f:
                key = f.read().strip()
        except OSError:
            key = ""
    return key


SECRET = load_secret()
AUTH_WINDOW = 300  # seconds a proof stays good: the same computer's clock, so this is generous


def proof(label: str, stamp) -> str:
    """The proof of the key for [label] ("cuff-code-stt": a client's, "server": ours) and [stamp]."""
    return hmac.new(SECRET.encode(), f"{label}:{stamp}".encode(), hashlib.sha256).hexdigest()


def allowed(settings: dict) -> bool:
    """Whether a connection's first line carries the proof of the key: {"ts": ms, "auth": hex}."""
    if not SECRET:
        return False
    try:
        ts = int(settings.get("ts"))
    except (TypeError, ValueError):
        return False
    if abs(time.time() * 1000 - ts) > AUTH_WINDOW * 1000:
        return False
    return hmac.compare_digest(str(settings.get("auth", "")), proof("cuff-code-stt", ts))


# Whether stt.log may hold what was said: off unless CUFF_STT_LOG_TEXT=1. The log then has
# each pass's length, time and the voice-match scores, but no words.
LOG_TEXT = os.environ.get("CUFF_STT_LOG_TEXT", "") == "1"
# The most audio one message may carry (bytes of 16 kHz 16-bit mono): twenty minutes of dictation, a
# voice sample five. A connection that sends more is ended, so one can't fill the memory.
MAX_AUDIO = 20 * 60 * RATE * 2
MAX_SAMPLE = 5 * 60 * RATE * 2
# This file as it was when the server started: the bridge replaces a server left running from before an update.
try:
    STAMP = os.path.getmtime(os.path.abspath(__file__))
except OSError:
    STAMP = 0.0


def log(line: str):
    """Each pass, for looking into a bad transcript. Stays on this PC; trimmed when it gets big."""
    try:
        if os.path.exists(LOG) and os.path.getsize(LOG) > 2_000_000:
            os.replace(LOG, LOG + ".old")
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%H:%M:%S')} {line}\n")
    except OSError:
        pass


# --- Voice match ---
# Only your voice: a small speaker model (CAM++ from WeSpeaker, ~29 MB, ONNX on the CPU, ~25 ms for a
# couple of seconds) turns speech into a voiceprint. Each half second you speak is compared with the
# one saved from a sample you recorded; what isn't you is silenced before Whisper hears it, and the
# watch is told which parts were you, for its silence timers.
# Downloaded files live in the speech home (CUFF_STT_HOME, which the bridge sets: a release install keeps it
# beside its versions, so an update finds them), else next to this file as in a git checkout.
STT_HOME = os.environ.get("CUFF_STT_HOME") or os.path.dirname(os.path.abspath(__file__))
SPK_MODEL = os.path.join(STT_HOME, "models", "wespeaker_en_voxceleb_CAM++.onnx")
# Where it is downloaded from: the commit pinned in models.json, on Hugging Face (a release asset, where it
# used to come from, can be replaced; a commit cannot). Hugging Face answers with a redirect to its file
# store, which urlopen follows.
SPK_URL = f"https://huggingface.co/{PINS['speaker']['repo']}/resolve/{PINS['speaker']['revision']}/{PINS['speaker']['name']}"
# Cosine similarity a half second (heard with the second before it) needs to count as you (the watch
# sets it per message: Match strictness). Same
# speaker scored 0.64-0.91 in tests, another voice 0.30-0.47; stt.log shows each score, to tune.
MATCH = float(os.environ.get("CUFF_VOICE_MATCH", "0.45"))
BLOCK = RATE // 2
LENIENCY = 0.2  # how far below the bar a block straight after your speech may score and still be you
ALONE_SLACK = 0.1  # how far below the bar a block may score on its own (without your speech before it)
START_BLOCKS = 2  # the opening is judged once it has a second of speech, or you pause
# A short word at the start (or after a pause) carries too little voice to score well ("Okay" alone
# scores 0.37 when the same voice scores 0.6-0.8 over a sentence). A loud block that just misses the bar is
# held back until the speech right after it is known, then judged once more together with that speech:
RESCUE_MARGIN = 0.15  # how far under the bar (on its own and in its context) a block may score to get a second look
RESCUE_BLOCKS = 3  # ... and only when a confident block comes within this many blocks (1.5 s) after it
CONFIDENT_MARGIN = 0.1  # a confident block is a full match this far over the bar
RESCUE_MAX_LOUD = 6  # the most speech (in blocks, 3 s) that is judged together
# The model is a download that is then run on every message: it must be this exact file (SHA-256 of the
# release the bridge has always used). A different version of the model needs this changed with it.
SPK_SHA256 = "7acd352a0372de23ce49379b02864833b7f3f501b4ea25248fc977389f08e5fc"
spk = None
spk_lock = threading.Lock()


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def spk_pin(key: str):
    return PINS.get("speaker", {}).get(key, "?")


# Why the speaker model was last refused, beside it, for the doctor (bridge/doctor.js) to report; removed
# once the expected file is in place.
def spk_refused_file() -> str:
    return SPK_MODEL + ".refused.json"


def speaker_refused(what: str, got_size=None, got_sha=None):
    """Says, once for this attempt, that Voice match can't have its speaker model: one ERROR line in stt.log
    (what happened, expected against what came, which file, what to do), and a note for the doctor."""
    log(f"ERROR voice match: {what}. Voice match cannot record a voice sample or check a voice until the expected file "
        f"is at {SPK_MODEL}: see docs/SETUP.md, Voice match.")
    note = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "reason": what, "file": SPK_MODEL, "url": SPK_URL,
            "expected_size": spk_pin("size"), "expected_sha256": SPK_SHA256}
    if got_size is not None:
        note.update(got_size=got_size, got_sha256=got_sha)
    try:
        os.makedirs(os.path.dirname(spk_refused_file()), exist_ok=True)
        with open(spk_refused_file(), "w", encoding="utf-8") as f:
            json.dump(note, f)
    except OSError:
        pass


def speaker():
    """The speaker model, loaded (and the first time downloaded) on first use."""
    global spk
    with spk_lock:
        if spk is None:
            import sherpa_onnx
            if not os.path.exists(SPK_MODEL):
                import shutil
                import urllib.request
                os.makedirs(os.path.dirname(SPK_MODEL), exist_ok=True)
                # A stalled download gives up (and the message with it) rather than hold every message.
                try:
                    with urllib.request.urlopen(SPK_URL, timeout=30) as got, open(SPK_MODEL + ".part", "wb") as f:
                        shutil.copyfileobj(got, f)
                except Exception as e:  # noqa: BLE001
                    speaker_refused(f"the speaker model could not be downloaded from {SPK_URL} ({e or type(e).__name__})")
                    raise
                # Checked before it is put in place: a file that isn't the known model is never kept.
                got_sha = file_sha256(SPK_MODEL + ".part")
                if got_sha != SPK_SHA256:
                    got_size = os.path.getsize(SPK_MODEL + ".part")
                    os.remove(SPK_MODEL + ".part")
                    speaker_refused(f"the speaker model download was refused and not used: {SPK_URL} gave {got_size} bytes with "
                                    f"SHA-256 {got_sha}, expected {spk_pin('size')} bytes with SHA-256 {SPK_SHA256} (pinned in bridge/stt/models.json)",
                                    got_size, got_sha)
                    raise RuntimeError("the downloaded speaker model is not the expected file (checksum differs)")
                os.replace(SPK_MODEL + ".part", SPK_MODEL)
            else:
                got_sha = file_sha256(SPK_MODEL)
                if got_sha != SPK_SHA256:
                    got_size = os.path.getsize(SPK_MODEL)
                    speaker_refused(f"the speaker model in place is not used: it is {got_size} bytes with SHA-256 {got_sha}, expected "
                                    f"{spk_pin('size')} bytes with SHA-256 {SPK_SHA256} (pinned in bridge/stt/models.json); delete it to download it again",
                                    got_size, got_sha)
                    raise RuntimeError(f"{SPK_MODEL} is not the expected speaker model (checksum differs): delete it to download it again")
            spk = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=SPK_MODEL, num_threads=2))
            # In place and the expected file: an earlier refusal no longer stands.
            try:
                os.remove(spk_refused_file())
            except OSError:
                pass
        return spk


def embed(audio: np.ndarray) -> np.ndarray:
    ex = speaker()
    with spk_lock:
        s = ex.create_stream()
        s.accept_waveform(RATE, audio)
        s.input_finished()
        e = np.array(ex.compute(s), dtype=np.float32)
    return e / (np.linalg.norm(e) or 1)


def enroll(audio: np.ndarray, file: str) -> float:
    """Makes the voiceprint from a sample: the average of each two seconds that is mostly speech."""
    lv = levels(audio)
    loud = lv > loud_bar(audio)
    picks = []
    step = 10  # level windows are 0.1 s: two-second stretches, a second apart
    for i in range(0, len(lv) - 2 * step + 1, step):
        if loud[i:i + 2 * step].mean() >= 0.6:
            picks.append(embed(audio[i * WINDOW:(i + 2 * step) * WINDOW]))
    if len(picks) < 4:
        raise ValueError("Not enough speech: read the text aloud for 15 seconds or so")
    mean = np.mean(picks, axis=0)
    mean /= np.linalg.norm(mean) or 1
    spread = float(np.mean([p @ mean for p in picks]))
    # Written whole or not at all: a half-written voiceprint would read as none.
    part = file + ".part.npy"
    np.save(part, mean)
    os.replace(part, file)
    log(f"voiceprint saved from {len(picks)} stretches; their likeness to it {spread:.2f}")
    return float(loud.sum()) / 10


class Block:
    """A half second of audio on its way through the Matcher."""

    def __init__(self, orig, loud, mine, score, seq):
        self.orig = orig  # as heard
        self.audio = orig  # as handed on: silence if it wasn't you
        self.loud, self.mine, self.score, self.seq = loud, mine, score, seq
        self.sure = mine  # you, as judged when it came in (not only because the block after it vouched)
        self.near = False  # a near miss (see Matcher._decide)
        self.low = False  # loud, not sure, and too far under the bar to be a near miss


class Matcher:
    """Decides, half a second at a time, which audio is you. A block is kept when it is you, or quiet
    next to a block that is (so soft starts and ends of words survive); the rest becomes silence.
    Decisions come one block late, as the next block is needed to know.

    The opening of a message is held back until there is a second of speech (or a pause), then judged
    as a whole: half a second alone scores you poorly (a first word like "No" would be lost), and
    letting the opening through unchecked would let other people in."""

    def __init__(self, voiceprint: np.ndarray, threshold: float = MATCH):
        self.print = voiceprint
        self.threshold = threshold
        self.raw = np.zeros(0, dtype=np.float32)  # the last couple of seconds, for context
        self.history = []  # 0.1 s levels so far, for the background noise level
        self.prev = None  # the block waiting for its decision (a Block)
        self.held = []  # decided blocks not yet handed on: from a near miss on, until the speech after it is known
        self.seq = 0  # blocks so far, of every kind (their order, for how far apart two are)
        self.mine_before = False
        self.opening = []  # (audio, loud) held from the first speech until it is judged; None once done
        self.count = 0  # blocks so far
        self.speech = []  # (block number, audio) of the last few blocks with speech in them
        self.you_at = -10  # the last block with speech that was you

    def _loud(self, block: np.ndarray) -> bool:
        lv = levels(block)
        self.history.extend(lv.tolist())
        hist = np.array(self.history[-600:])
        floor = np.sort(hist)[len(hist) // 10] if len(hist) else 0.0
        self.raw = np.concatenate([self.raw, block])[-3 * BLOCK:]
        return int(np.sum(lv > max(250 / 32768, floor * 2.5))) >= 2

    def _sim(self, audio: np.ndarray) -> float:
        sim = float(embed(audio) @ self.print)
        log(f"voice match {sim:.2f}")
        return sim

    def feed(self, block: np.ndarray) -> list:
        """Takes the next block; returns the blocks decided so far, each (audio, kept or silenced; whether it was you)."""
        # Exact zeros are the watch's own silence (sent after Backspace to end a part), not the room:
        # passed on as silence without touching the noise level or the context a match is judged in.
        if not np.any(block):
            return self._step(block, False, False)
        loud = self._loud(block)
        if self.opening is not None:
            if not loud and not self.opening:
                return self._step(block, False, False)  # quiet before any speech: nothing to hold
            self.opening.append((block, loud))
            speech = sum(1 for _, l in self.opening if l)
            # Half a second of quiet after it is enough: a one-word reply is judged at once.
            paused = len(self.opening) >= 2 and not self.opening[-1][1]
            if speech < START_BLOCKS and not paused and len(self.opening) < 2 * START_BLOCKS:
                return []
            return self._open()
        self.count += 1
        if not loud:
            return self._step(block, False, False)
        # Judged with the speech just before it (within three seconds), not the quiet around it: a word
        # or two after a pause, judged with that quiet, scores as someone else and is lost.
        recent = [a for i, a in self.speech if self.count - i <= 6][-1:]
        sim = self._sim(np.concatenate(recent + [block]))
        # With your speech as context someone else scores higher too: on its own, it must still be
        # close to you (yours ~0.5-0.8 there, another voice ~0.2-0.3 in tests).
        alone = float(embed(block) @ self.print) if recent else sim
        full = sim >= self.threshold and alone >= self.threshold - ALONE_SLACK
        log(f"voice match alone {alone:.2f}")
        # Straight on from speech that was you (half a second ago or less), a block that scores a
        # little low is still you: a breath or a pause mid-thought scores low, and silencing it cuts
        # holes in the sentence that make the whole of it go missing.
        # Only a full match counts as "you just spoke": leniency doesn't carry itself on, so a voice that
        # cuts in right after you gets a moment at most.
        mine = full or (self.count - self.you_at <= 2 and sim >= self.threshold - LENIENCY)
        # A confident block is one that is clearly you, and only such a block gives the blocks just
        # before it a second look (see _rescue): never one that only scraped through.
        confident = full and sim >= self.threshold + CONFIDENT_MARGIN and alone >= self.threshold
        if full:
            self.you_at = self.count
        # Only what was you is context for what follows: someone else's speech in it would drag your
        # next words down, or carry theirs up.
        if full:
            self.speech = [(i, a) for i, a in self.speech if self.count - i <= 6][-1:] + [(self.count, block)]
        return self._step(block, True, mine, min(sim, alone), confident)

    def finish(self) -> list:
        outs = self._open() if self.opening else []
        self.opening = None
        if self.prev is not None:
            self.held.append(self._decide(self.prev, mine_after=False))
            self.prev = None
        return outs + self._flush(force=True)

    def _open(self) -> list:
        """Judges the held opening as a whole and lets it through the usual way."""
        held, self.opening = self.opening, None
        speech = [a for a, l in held if l]
        score = self._sim(np.concatenate(speech)) if speech else None
        mine = score is not None and score >= self.threshold
        if mine:
            self.speech = [(self.count, a) for a in speech[-2:]]
            self.you_at = self.count
        outs = []
        for audio, loud in held:
            outs += self._step(audio, loud, loud and mine, score if loud else None)
        return outs

    def _step(self, block, loud, mine, score=None, confident=False) -> list:
        """[score]: how well a loud block matched, on its own and with its context (None if not judged)."""
        self.seq += 1
        if self.prev is not None:
            self.held.append(self._decide(self.prev, mine_after=mine))
        self.prev = Block(block, loud, mine, score, self.seq - 1)
        if confident:
            self._rescue(self.prev)
        return self._flush()

    def _decide(self, blk, mine_after):
        # The first half second of a phrase is judged with mostly silence around it and scores low
        # even when it is you; the block after it is judged with it in its context, so a match there
        # vouches for it too (else the first words go missing).
        mine = blk.mine or (blk.loud and mine_after)
        keep = mine or (not blk.loud and (self.mine_before or mine_after))
        self.mine_before = mine
        blk.mine = mine
        blk.audio = blk.orig if keep else np.zeros_like(blk.orig)
        # A near miss: loud, not you, but not far off. Everything decided after it waits behind it
        # (blocks are handed on in order) for at most RESCUE_BLOCKS blocks; any other block goes on at once.
        close = blk.score is not None and blk.score >= self.threshold - RESCUE_MARGIN
        blk.near = blk.loud and not mine and close
        blk.low = blk.loud and not blk.sure and not close
        return blk

    def _waiting(self, blk) -> bool:
        """A near miss that a confident block still to come could give a second look."""
        return blk.near and blk.seq >= self.seq - RESCUE_BLOCKS

    def _flush(self, force: bool = False) -> list:
        """The decided blocks to hand on, in order: all of them, unless a near miss is still waiting."""
        outs = []
        while self.held and (force or not self._waiting(self.held[0])):
            blk = self.held.pop(0)
            outs.append((blk.audio, blk.mine))
        return outs

    def _rescue(self, last):
        """[last] is a confident block (clearly you). Near misses within RESCUE_BLOCKS blocks before it,
        and the speech between, are judged once more as one stretch together with it, and kept only if
        that whole stretch passes the bar like any other speech. Tried from the earliest near miss on, so
        that the longest stretch that passes wins; a block that fails on its own, and fails here too, is lost."""
        held = self.held
        first = len(held)  # back from the confident block: stop at speech that scored far too low, even if the block after it vouched for it
        for j in range(len(held) - 1, -1, -1):
            b = held[j]
            if last.seq - b.seq > RESCUE_BLOCKS or b.low:
                break
            first = j
        for i in range(first, len(held)):
            if not held[i].near:
                continue
            speech = [b.orig for b in held[i:] if b.loud] + [last.orig]
            if len(speech) > RESCUE_MAX_LOUD:
                continue
            if self._sim(np.concatenate(speech)) >= self.threshold:
                for b in held[i:]:
                    b.audio, b.mine, b.near = b.orig, b.mine or b.loud, False
                log(f"voice match kept {sum(1 for b in held[i:] if b.loud)} block(s) with the speech after them")
                return


def voiceprint():
    try:
        return np.load(VOICEPRINT)
    except (OSError, ValueError):
        return None


VOICEPRINT = os.environ.get("CUFF_VOICEPRINT") or os.path.join(STATE, "voiceprint.npy")


def match_required() -> bool:
    """Voice match is switched on (the bridge's own note of it): then every message is checked,
    whatever the connection asks for. A missing voiceprint does not switch the check off: the message
    is refused ("record your voice again") rather than let through unchecked."""
    try:
        with open(os.path.join(STATE, "voicematch.json"), encoding="utf-8") as f:
            return bool(json.load(f).get("on"))
    except (OSError, ValueError, AttributeError):
        return False


def levels(audio: np.ndarray) -> np.ndarray:
    n = len(audio) // WINDOW
    if n == 0:
        return np.zeros(0)
    return np.sqrt(np.mean(audio[: n * WINDOW].reshape(n, WINDOW) ** 2, axis=1))


def loud_bar(audio: np.ndarray) -> float:
    """A little above the quietest moments: background noise doesn't count as talking."""
    lv = levels(audio)
    floor = np.sort(lv)[len(lv) // 10] if len(lv) else 0.0
    return max(250 / 32768, floor * 2.5)


def has_speech(audio: np.ndarray) -> bool:
    return int(np.sum(levels(audio) > loud_bar(audio))) >= 3


def _bare(text: str) -> list:
    return [w for w in re.sub(r"[^\w\s']", " ", text.lower()).split() if w]


def keep_found(before: str, text: str, added: np.ndarray) -> str:
    """A live pass read over more audio than the last, and that was only quiet, yet it came back with
    fewer words (the last one or two sentences gone: Whisper drops the tail of a part more often the
    longer the pause after it runs). Nothing was un-said, so the words the last pass found stay; the
    careful re-read at the end of the part has the final word."""
    old, new = _bare(before), _bare(text)
    if before and len(new) < len(old) and old[: len(new)] == new and not has_speech(added):
        return before
    return text


def quiet_tail(audio: np.ndarray, pause: int = PAUSE) -> bool:
    """The last [pause] samples are quiet: you stopped, long enough to end a sentence."""
    if len(audio) < pause:
        return False
    return bool(np.all(levels(audio[-pause:]) <= loud_bar(audio)))


class Message(socketserver.BaseRequestHandler):
    def handle(self):
        sock: socket.socket = self.request
        out_lock = threading.Lock()
        buf = bytearray()
        state = {"ended": False, "seg_start": 0, "kept": [], "live": "", "at": 0, "polishing": 0}
        cond = threading.Condition()
        careful = ThreadPoolExecutor(max_workers=1)  # re-reads each finished part, in order
        # The bridge's first line: this message's settings (the watch's "Pause before new sentence").
        head = bytearray()
        while b"\n" not in head:
            got = sock.recv(256)
            if not got or len(head) > 65536:
                return
            head.extend(got)
        line, _, rest = bytes(head).partition(b"\n")
        try:
            settings = json.loads(line)
        except ValueError:
            settings = {}
        if not isinstance(settings, dict):
            settings = {}
        # Only the bridge (it knows the key of this start) may use the server: anything else is told
        # no and nothing it sent is read.
        if not allowed(settings):
            log("refused a connection that did not carry the key")
            try:
                sock.sendall((json.dumps({"error": "Not allowed: this server only answers the bridge"}) + "\n").encode())
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            return
        try:
            pause = int(min(max(float(settings.get("pause", 2)), 0.5), 10) * RATE)
        except (TypeError, ValueError):
            pause = PAUSE
        # The bridge asking which server this is (one left running from before an update is replaced).
        # It sends a number of its own; the proof of the key for it shows this is the real server.
        if settings.get("hello"):
            reply = {"pid": os.getpid(), "stamp": STAMP, "cpus": STT_CPUS.strip()}
            if settings.get("nonce") is not None:
                reply["proof"] = proof("server", settings.get("nonce"))
            try:
                sock.sendall((json.dumps(reply) + "\n").encode())
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            return
        if settings.get("enroll"):
            # Always this computer's own voiceprint file, whatever the connection names.
            self.enroll(sock, bytearray(rest), VOICEPRINT)
            return
        # Voice match on: the audio goes through the matcher on its way in. When it is on and can't
        # be done (the voiceprint unreadable, the speaker model missing or broken), nothing is
        # written down at all: a message never goes through unchecked.
        matcher = None
        if settings.get("match") or match_required():
            try:
                print_ = voiceprint()
                if print_ is None:
                    raise RuntimeError("the voiceprint can't be read: record your voice again")
                speaker()
                try:
                    level = min(max(float(settings.get("level", MATCH)), 0.1), 0.9)
                except (TypeError, ValueError):
                    level = MATCH
                matcher = Matcher(print_, level)
            except Exception as e:  # noqa: BLE001
                log(f"voice match unavailable, message refused: {e}")
                try:
                    sock.sendall((json.dumps({"error": f"Voice match isn't working ({e}). Nothing was written down."}) + "\n").encode())
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                return
        pending = bytearray(rest)
        placed = collections.deque()  # where each block given to the matcher lies in buf, until it is decided

        def polish(i, audio):
            """Re-read part [i] carefully, with the (already polished) parts before it as context."""
            try:
                better = transcribe(audio, join(state["kept"][:i]), careful=True)
                if better:
                    state["kept"][i] = better
            finally:
                with cond:
                    state["polishing"] -= 1
            # Told even when the text came out the same: the watch is waiting for this part to settle.
            try:
                say(partial(state["at"]))
            except OSError:
                pass

        def reread(i, audio):
            """Queues part [i] for its careful re-read; the text counts as settling until it is done."""
            with cond:
                state["polishing"] += 1
            careful.submit(polish, i, audio)

        def partial(at):
            """What the watch is told as you speak: the text, its parts, how far it has read, and whether
            it is still settling (the part being spoken has words not final yet, or a re-read is to come)."""
            settling = bool(state["live"].strip()) or state["polishing"] > 0
            return {"partial": shown(), "parts": counts(), "at": at, "settling": settling}

        def say(obj):
            with out_lock:
                sock.sendall((json.dumps(obj) + "\n").encode())

        def shown():
            return punctuate(join(state["kept"] + [state["live"]]))

        def counts():
            """How many of the shown words each part has, in order (the one being spoken last): the
            watch's Backspace takes a word off a part, so a re-read of another part doesn't move it."""
            return [len(re.sub(r"[.,?!;:…]+", " ", t).split()) for t in state["kept"] + [state["live"]]]  # as punctuate splits them

        def upto():
            """How far the buffer is decided: with voice match, only audio it has judged is read, so
            nobody else's words show even for a moment."""
            if matcher is None or state["ended"]:
                return len(buf)
            try:
                return placed[0] if placed else len(buf) - len(pending)
            except IndexError:  # decided meanwhile
                return len(buf) - len(pending)

        def audio_from(start):
            with cond:
                end = upto()
                data = bytes(buf[start:end])
            return np.frombuffer(data[: len(data) // 2 * 2], dtype="<i2").astype(np.float32) / 32768, end

        def live():
            done = 0
            told = 0  # how far the watch was last told the audio had been read
            while True:
                with cond:
                    cond.wait_for(lambda: state["ended"] or upto() - done >= int(0.2 * RATE) * 2, timeout=1)
                    if state["ended"]:
                        return
                    if upto() <= done:  # nothing new came in: nothing to read again
                        continue
                seg, end = audio_from(state["seg_start"] * 2)
                done = end
                at = end * 500 // RATE  # ms of audio this pass covers
                if not has_speech(seg):
                    if quiet_tail(seg) and len(seg) > 2 * RATE:
                        state["seg_start"] = end // 2
                    # Voice match silenced what was shown (it wasn't you): take it off the watch too.
                    # Otherwise only how far the audio has been read, now and then: the watch waits for
                    # that before it counts a quiet (a noise that isn't speech moves it on too).
                    if state["live"] or at - told >= 1000:
                        state["live"] = ""
                        state["at"] = told = at
                        try:
                            say(partial(at))
                        except OSError:
                            return
                    continue
                text = transcribe(seg, join(state["kept"]))
                if state["ended"]:
                    return
                # More quiet since the last pass must not take words off it (see keep_found).
                text = keep_found(state["live"], text, seg[state.get("seen", 0):]) if state["live"] else text
                state["seen"] = len(seg)
                if quiet_tail(seg, pause) or len(seg) > MAX_SEGMENT:
                    state["kept"].append(text)
                    reread(len(state["kept"]) - 1, seg)
                    state["live"] = ""
                    state["seg_start"] = end // 2
                else:
                    state["live"] = text
                state["at"] = told = at
                try:
                    say(partial(at))
                except OSError:
                    return

        def take(data: bytes, final: bool = False):
            """New audio in, to the buffer. With voice match, it also goes a block at a time through the
            matcher: what isn't you is silenced where it lies, and only what has been judged is read
            (see upto); the watch hears which blocks were you."""
            with cond:  # in the buffer and waiting for its decision in one step (see upto)
                buf.extend(data)
                if matcher is not None:
                    pending.extend(data)
                cond.notify()
            if matcher is None:
                return
            outs = []
            while len(pending) >= BLOCK * 2:
                block = np.frombuffer(bytes(pending[:BLOCK * 2]), dtype="<i2").astype(np.float32) / 32768
                with cond:
                    placed.append(len(buf) - len(pending))
                    del pending[:BLOCK * 2]
                outs += matcher.feed(block)
            if final:
                if len(pending) >= 2:
                    block = np.frombuffer(bytes(pending[: len(pending) // 2 * 2]), dtype="<i2").astype(np.float32) / 32768
                    placed.append(len(buf) - len(pending))
                    outs += matcher.feed(block)
                pending.clear()
                outs += matcher.finish()
            for o in outs:
                if o is None:
                    continue
                audio, mine = o
                data = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
                ends = None  # where this block ends in the audio, in ms
                with cond:  # decided and silenced in one step: the reader never sees it in between
                    if placed:
                        at = placed.popleft()
                        buf[at:at + len(data)] = data
                        ends = (at + len(data)) * 500 // RATE
                    cond.notify()
                try:
                    say({"voice": mine} if ends is None else {"voice": mine, "at": ends})
                except OSError:
                    pass

        worker = threading.Thread(target=live, daemon=True)
        worker.start()
        try:
            if matcher is not None:
                say({"match": True})
            say({"partial": "", "parts": [0], "at": 0, "settling": False})  # nothing read yet: tells the watch it will be told how far
            take(b"")
            # How the audio arrived, for stt.log: whether a message's lag was the upload (long waits for
            # data here) or this computer (long time handling it), told when it ends.
            began = time.monotonic()
            got = 0
            waited = 0.0
            handled = 0.0
            slowest = 0.0
            while True:
                t0 = time.monotonic()
                chunk = sock.recv(16384)
                t1 = time.monotonic()
                if not chunk:
                    break
                waited = max(waited, t1 - t0)
                if t1 - t0 > 1.0 and got:
                    log(f"audio stalled: {t1 - t0:.1f}s without data after {got / 32000:.1f}s of it")
                got += len(chunk)
                if got > MAX_AUDIO:
                    log("message ended: more audio than one message may carry")
                    raise ValueError(f"That is more audio than one message can hold ({MAX_AUDIO // (RATE * 120)} minutes)")
                take(chunk)
                took = time.monotonic() - t1
                handled += took
                slowest = max(slowest, took)
            log(f"audio in: {got / 32000:.1f}s over {time.monotonic() - began:.1f}s; longest wait for data {waited:.1f}s; "
                f"handling it took {handled:.1f}s (longest {slowest:.2f}s)")
            take(b"", final=True)
            with cond:
                state["ended"] = True
                cond.notify()
            worker.join(30)
            # Only the part still being spoken is left: read it carefully too, then wait for the
            # re-reads still queued. (Not one pass over the whole message: past 30 s Whisper reads it
            # in chunks and drops words where they meet.)
            state["live"] = ""
            rest, _ = audio_from(state["seg_start"] * 2)
            if has_speech(rest):
                state["kept"].append("")
                reread(len(state["kept"]) - 1, rest)
            careful.shutdown(wait=True)
            say({"text": shown(), "parts": counts()})
        except Exception as e:  # noqa: BLE001
            try:
                say({"error": str(e) or type(e).__name__})
            except OSError:
                pass
        finally:
            # However it ended (the connection reset, an error): the live reader stops and re-reads
            # still queued are dropped, so nothing of this message stays behind.
            with cond:
                state["ended"] = True
                cond.notify()
            careful.shutdown(wait=False, cancel_futures=True)
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


    def enroll(self, sock: socket.socket, data: bytearray, file: str):
        """A voice sample in, until the bridge half-closes: saves the voiceprint, answers with how
        many seconds of speech it had, or an error. stt.log notes each sample: its length and whether
        it was saved, or why not (in numbers and this program's own words, never what was said)."""
        # The speaker model loads (the first time, a ~29 MB download) while you read, not after: done
        # after the sample, the download alone could outlast the watch's wait for the answer.
        loaded = {}

        def load():
            try:
                speaker()
            except Exception as e:  # noqa: BLE001
                loaded["error"] = e

        loader = threading.Thread(target=load, daemon=True)
        loader.start()
        try:
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > MAX_SAMPLE:
                    raise ValueError("That voice sample is far longer than the 15 seconds or so it needs")
            audio =np.frombuffer(bytes(data[: len(data) // 2 * 2]), dtype="<i2").astype(np.float32) / 32768
            loader.join()
            if "error" in loaded:
                e = loaded["error"]
                raise RuntimeError(str(e) if "speaker model" in str(e) else f"the speaker model could not be downloaded ({e or type(e).__name__})")
            seconds = enroll(audio, file)
            reply = {"text": "saved", "seconds": round(seconds, 1)}
            log(f"voice sample saved: {len(data) / (RATE * 2):.1f}s in, {seconds:.1f}s of it speech")
        except Exception as e:  # noqa: BLE001
            reply = {"error": str(e) or type(e).__name__}
            log(f"voice sample not saved ({len(data) / (RATE * 2):.1f}s in): {reply['error']}")
        try:
            sock.sendall((json.dumps(reply) + "\n").encode())
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    transcribe(np.zeros(RATE, dtype=np.float32))  # warm up
    # Silence never reaches the model (the speech filter drops it): one real pass on noise too, so the
    # first words of the first message don't wait a couple of seconds for it to get going.
    with lock:
        first = card_model if card_model is not None else cpu_model
        list(first.transcribe(np.random.default_rng(0).normal(0, 0.05, 2 * RATE).astype(np.float32), language="en", beam_size=1, vad_filter=False, without_timestamps=True)[0])
    if FALLBACK:
        threading.Thread(target=load_cpu_model, daemon=True).start()
    with Server(("127.0.0.1", PORT), Message) as server:
        print(f"ready on 127.0.0.1:{PORT} ({MODEL}, {DEVICE}{' with the CPU to fall back on' if FALLBACK else ''})", flush=True)
        sys.stdout.flush()
        server.serve_forever()
