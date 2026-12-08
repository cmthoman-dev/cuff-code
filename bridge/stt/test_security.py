"""Tests for the speech server's safeguards (server.py), without the models: the voice check that never
fails open, the per-start secret every connection must carry, the size limit on one message, and what
stt.log may hold.

    python -m unittest bridge/stt/test_security.py      (from the repository root; needs numpy)
"""
import hashlib
import hmac
import importlib.util
import json
import os
import socket
import socketserver
import sys
import tempfile
import threading
import time
import types
import unittest

import numpy as np

STATE = tempfile.mkdtemp()
os.environ["CUFF_STATE_DIR"] = STATE
# The telemetry switches: one the user has set themselves (even to "0") must survive; the others are set.
os.environ["DO_NOT_TRACK"] = "0"
os.environ.pop("ORT_DISABLE_TELEMETRY", None)
os.environ.pop("HF_HUB_DISABLE_TELEMETRY", None)

# Stand-ins for the heavy imports server.py makes at the top.
fw = types.ModuleType("faster_whisper")


class _Model:
    def __init__(self, *a, **k):
        pass

    def transcribe(self, *a, **k):
        return [], None


FETCHED = []  # (repo, file, revision) of every Hugging Face file the server asked for: nothing is downloaded
LOADED = []  # every Whisper model the server opened: (name, revision)


class _Whisper(_Model):
    def __init__(self, name, *a, revision=None, **k):
        LOADED.append((name, revision))


fw.WhisperModel = _Whisper


class _Punct:
    def __init__(self, cfg):
        self.cfg = cfg


pm = types.ModuleType("punctuators.models")
pm.PunctCapSegModelONNX = _Punct
pcs = types.ModuleType("punctuators.models.punc_cap_seg_model")
pcs.PunctCapSegConfigONNX = types.SimpleNamespace
hub = types.ModuleType("huggingface_hub")


def _hub_download(repo_id, filename, revision=None, local_files_only=False):
    FETCHED.append((repo_id, filename, revision))
    return os.path.join(STATE, "hf", revision, filename)


hub.hf_hub_download = _hub_download
sys.modules.update({"faster_whisper": fw, "punctuators": types.ModuleType("punctuators"), "punctuators.models": pm,
                    "punctuators.models.punc_cap_seg_model": pcs, "huggingface_hub": hub})
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("stt_server_security", os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
KEY = "0123456789abcdef0123456789abcdef"
server.SECRET = KEY


def sign(ts=None, key=None):
    """What the bridge adds to a first line: the time and the proof of the key for it."""
    ts = int(time.time() * 1000) if ts is None else ts
    mac = hmac.new((key or KEY).encode(), f"cuff-code-stt:{ts}".encode(), hashlib.sha256).hexdigest()
    return {"ts": ts, "auth": mac}


def write_state(name, text):
    with open(os.path.join(STATE, name), "w", encoding="utf-8") as f:
        f.write(text)


def remove_state(name):
    try:
        os.remove(os.path.join(STATE, name))
    except OSError:
        pass


class Serving:
    """The real connection handler on a free port, for the length of a test."""

    def __enter__(self):
        self.srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), server.Message)
        self.srv.daemon_threads = True
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.port = self.srv.server_address[1]
        return self

    def __exit__(self, *a):
        self.srv.shutdown()
        self.srv.server_close()

    def ask(self, first_line, audio=b"", signed=True):
        """Sends the first line (a dict, with the bridge's proof of the key unless [signed] is False)
        and the audio, half-closes, and returns the reply's lines."""
        if signed:
            first_line = {**first_line, **sign()}
        s = socket.create_connection(("127.0.0.1", self.port), timeout=10)
        try:
            s.sendall((json.dumps(first_line) + "\n").encode() + audio)
            s.shutdown(socket.SHUT_WR)
            data = b""
            while True:
                got = s.recv(65536)
                if not got:
                    break
                data += got
        except ConnectionError:
            pass
        finally:
            s.close()
        return [json.loads(l) for l in data.decode().splitlines() if l.strip()]


class VoiceCheckNeverFailsOpen(unittest.TestCase):
    def setUp(self):
        self.saved = (server.STATE, server.VOICEPRINT)
        server.STATE = STATE
        server.VOICEPRINT = os.path.join(STATE, "voiceprint.npy")
        remove_state("voiceprint.npy")
        write_state("voicematch.json", json.dumps({"on": True, "level": 0.45}))

    def tearDown(self):
        server.STATE, server.VOICEPRINT = self.saved
        remove_state("voicematch.json")

    def test_required_when_on_even_without_a_voiceprint(self):
        self.assertTrue(server.match_required())

    def test_not_required_when_off(self):
        write_state("voicematch.json", json.dumps({"on": False}))
        self.assertFalse(server.match_required())

    def test_message_is_refused_without_a_voiceprint(self):
        with Serving() as s:
            # The connection itself asks for no check: the note that it is on is what counts.
            replies = s.ask({"match": False}, b"\0\0" * 1600)
        self.assertEqual(len(replies), 1)
        self.assertIn("record your voice again", replies[0]["error"])
        self.assertIn("Nothing was written down", replies[0]["error"])


class KeyRequired(unittest.TestCase):
    """Any program on this computer can connect to the port: only the bridge's key gets anything."""

    def setUp(self):
        self.saved = (server.STATE, server.VOICEPRINT)
        server.STATE = STATE
        server.VOICEPRINT = os.path.join(STATE, "voiceprint.npy")
        write_state("voicematch.json", json.dumps({"on": False}))
        with open(server.VOICEPRINT, "wb") as f:
            f.write(b"my voiceprint")

    def tearDown(self):
        server.STATE, server.VOICEPRINT = self.saved
        remove_state("voicematch.json")
        remove_state("voiceprint.npy")

    def refused(self, replies):
        self.assertEqual(len(replies), 1)
        self.assertIn("Not allowed", replies[0]["error"])

    def test_no_key_no_service(self):
        with Serving() as s:
            self.refused(s.ask({"pause": 2}, b"\0\0" * 1600, signed=False))
            self.refused(s.ask({"hello": True}, signed=False))

    def test_enrolling_without_the_key_leaves_the_voiceprint_alone(self):
        with Serving() as s:
            self.refused(s.ask({"enroll": True, "file": server.VOICEPRINT}, b"\1\1" * 100000, signed=False))
            self.refused(s.ask({"enroll": True, "auth": "x", "ts": int(time.time() * 1000)}, b"\1\1" * 100000, signed=False))
        with open(server.VOICEPRINT, "rb") as f:
            self.assertEqual(f.read(), b"my voiceprint")

    def test_wrong_key_or_an_old_proof_is_refused(self):
        with Serving() as s:
            self.refused(s.ask({"hello": True, **sign(key="not the key at all")}, signed=False))
            self.refused(s.ask({"hello": True, **sign(ts=int(time.time() * 1000) - 3600 * 1000)}, signed=False))
            self.refused(s.ask({"hello": True, "ts": "soon", "auth": "x"}, signed=False))
            self.refused(s.ask({"hello": True, "ts": None}, signed=False))

    def test_no_key_at_all_means_nobody_gets_in(self):
        saved, server.SECRET = server.SECRET, ""
        try:
            with Serving() as s:
                self.refused(s.ask({"hello": True, "ts": 1, "auth": ""}, signed=False))
        finally:
            server.SECRET = saved

    def test_the_bridge_gets_in_and_the_server_proves_it_knows_the_key_too(self):
        with Serving() as s:
            (hello,) = s.ask({"hello": True, "nonce": "abc123"})
            self.assertEqual(hello["pid"], os.getpid())
            want = hmac.new(KEY.encode(), b"server:abc123", hashlib.sha256).hexdigest()
            self.assertEqual(hello["proof"], want)
            (plain,) = s.ask({"hello": True})
            self.assertNotIn("proof", plain)

    def test_a_first_line_that_is_not_an_object_is_refused_quietly(self):
        with Serving() as s:
            conn = socket.create_connection(("127.0.0.1", s.port), timeout=10)
            conn.sendall(b"[1, 2]\n")
            conn.shutdown(socket.SHUT_WR)
            self.assertIn(b"Not allowed", conn.recv(4096))
            conn.close()


class Limits(unittest.TestCase):
    def setUp(self):
        self.saved = (server.STATE, server.VOICEPRINT, server.MAX_AUDIO, server.MAX_SAMPLE)
        server.STATE = STATE
        server.VOICEPRINT = os.path.join(STATE, "voiceprint.npy")
        write_state("voicematch.json", json.dumps({"on": False}))

    def tearDown(self):
        server.STATE, server.VOICEPRINT, server.MAX_AUDIO, server.MAX_SAMPLE = self.saved
        remove_state("voicematch.json")

    def test_normal_dictation_is_far_under_the_limits(self):
        self.assertGreaterEqual(server.MAX_AUDIO, 10 * 60 * server.RATE * 2)
        self.assertGreaterEqual(server.MAX_SAMPLE, 60 * server.RATE * 2)

    def test_a_message_over_the_limit_is_ended_with_an_error(self):
        server.MAX_AUDIO = 64000  # two seconds
        with Serving() as s:
            replies = s.ask({"pause": 2}, b"\0\0" * 16000 * 6)
        self.assertIn("more audio than one message", replies[-1]["error"])
        self.assertFalse(any("text" in r for r in replies))

    def test_a_message_under_the_limit_is_read(self):
        server.MAX_AUDIO = 64000
        with Serving() as s:
            replies = s.ask({"pause": 2}, b"\0\0" * 16000)
        self.assertEqual(replies[-1].get("text"), "")

    def test_a_voice_sample_over_the_limit_is_refused_and_nothing_saved(self):
        server.MAX_SAMPLE = 10000
        remove_state("voiceprint.npy")
        with Serving() as s:
            replies = s.ask({"enroll": True}, b"\1\1" * 20000)
        self.assertIn("far longer", replies[-1]["error"])
        self.assertFalse(os.path.exists(server.VOICEPRINT))


class SettlingIsTold(unittest.TestCase):
    """Each partial says whether the text is still settling: the watch starts no countdown until it has."""

    def setUp(self):
        self.saved = (server.STATE, server.VOICEPRINT, server.transcribe, server.has_speech, server.quiet_tail, server.punctuate, server.keep_found)
        server.STATE = STATE
        server.VOICEPRINT = os.path.join(STATE, "voiceprint.npy")
        write_state("voicematch.json", json.dumps({"on": False}))
        # A part ends after a second of audio; its careful re-read takes a while and changes a word.
        server.transcribe = lambda audio, before="", careful=False: (time.sleep(0.6), "hello there")[1] if careful else "hello their"
        server.has_speech = lambda audio: True
        server.quiet_tail = lambda audio, pause=server.PAUSE: len(audio) >= server.RATE
        server.punctuate = lambda text: text
        server.keep_found = lambda before, text, added: text

    def tearDown(self):
        (server.STATE, server.VOICEPRINT, server.transcribe, server.has_speech, server.quiet_tail, server.punctuate, server.keep_found) = self.saved
        remove_state("voicematch.json")

    def test_settling_until_the_careful_reread_is_back(self):
        with Serving() as srv:
            conn = socket.create_connection(("127.0.0.1", srv.port), timeout=10)
            conn.sendall((json.dumps({"pause": 2, **sign()}) + "\n").encode())
            for _ in range(12):  # 1.2 s of audio, as the watch streams it
                conn.sendall(b"\1\1" * 1600)
                time.sleep(0.1)
            time.sleep(1.5)  # the re-read comes back meanwhile
            conn.shutdown(socket.SHUT_WR)
            data = b""
            while True:
                got = conn.recv(65536)
                if not got:
                    break
                data += got
            conn.close()
        partials = [r for r in (json.loads(l) for l in data.decode().splitlines() if l.strip()) if "partial" in r]
        self.assertTrue(all("settling" in p for p in partials))
        self.assertTrue(any(p["settling"] and p["partial"].lower() == "hello their" for p in partials), partials)
        last = partials[-1]
        self.assertTrue(last["partial"].lower().endswith("hello there"))
        self.assertFalse(last["settling"])
        # Settled only once the re-read was back: never while the first reading still showed.
        self.assertFalse(any(not p["settling"] and "their" in p["partial"].lower() for p in partials), partials)


class SpeakerModelIsChecked(unittest.TestCase):
    """The speaker model is downloaded and then run on every message: only the known file is used."""

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.saved = (server.SPK_MODEL, server.SPK_SHA256, server.spk)
        server.SPK_MODEL = os.path.join(self.dir, "models", "speaker.onnx")
        server.spk = None
        self.built = []
        so = types.ModuleType("sherpa_onnx")
        so.SpeakerEmbeddingExtractorConfig = lambda **k: k
        so.SpeakerEmbeddingExtractor = lambda cfg: self.built.append(cfg) or "extractor"
        self.saved_so = sys.modules.get("sherpa_onnx")
        sys.modules["sherpa_onnx"] = so

    def tearDown(self):
        server.SPK_MODEL, server.SPK_SHA256, server.spk = self.saved
        if self.saved_so is None:
            sys.modules.pop("sherpa_onnx", None)
        else:
            sys.modules["sherpa_onnx"] = self.saved_so

    def download_gives(self, data):
        import urllib.request
        real = urllib.request.urlopen

        class Got:
            def __init__(self):
                self.data = data

            def __enter__(self):
                import io
                return io.BytesIO(self.data)

            def __exit__(self, *a):
                return False

        urllib.request.urlopen = lambda url, timeout=0: Got()
        self.addCleanup(setattr, urllib.request, "urlopen", real)

    def test_the_pinned_checksum_is_a_sha256(self):
        self.assertRegex(server.SPK_SHA256, r"^[0-9a-f]{64}$")

    def test_it_is_downloaded_at_a_commit_not_a_branch_or_a_release_asset(self):
        # The release asset it came from was replaced upstream; a commit can't be.
        pin = server.PINS["speaker"]
        self.assertRegex(pin["revision"], r"^[0-9a-f]{40}$")
        self.assertEqual(server.SPK_URL, f"https://huggingface.co/{pin['repo']}/resolve/{pin['revision']}/{pin['name']}")
        self.assertRegex(server.SPK_URL, r"^https://huggingface\.co/[^/]+/[^/]+/resolve/[0-9a-f]{40}/[^/]+\.onnx$")
        self.assertNotIn("/releases/", server.SPK_URL)

    def test_a_download_that_is_not_the_model_is_refused_and_not_kept(self):
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        self.download_gives(b"something else")
        with self.assertRaisesRegex(RuntimeError, "not the expected file"):
            server.speaker()
        self.assertFalse(os.path.exists(server.SPK_MODEL))
        self.assertFalse(os.path.exists(server.SPK_MODEL + ".part"))
        self.assertEqual(self.built, [])

    def test_a_refused_download_is_noted_with_its_size(self):
        saved_log = server.LOG
        server.LOG = os.path.join(self.dir, "stt.log")
        self.addCleanup(setattr, server, "LOG", saved_log)
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        self.download_gives(b"a changed file")
        with self.assertRaises(RuntimeError):
            server.speaker()
        with open(server.LOG, encoding="utf-8") as f:
            lines = f.read().splitlines()
        # One line, at error level, saying what happened, what came against what was expected, which file and what to do.
        self.assertEqual(len(lines), 1, lines)
        got = hashlib.sha256(b"a changed file").hexdigest()
        self.assertIn(f"ERROR voice match: the speaker model download was refused and not used: {server.SPK_URL} gave 14 bytes with SHA-256 {got}, "
                      f"expected {server.PINS['speaker']['size']} bytes with SHA-256 {server.SPK_SHA256} (pinned in bridge/stt/models.json). "
                      f"Voice match cannot record a voice sample or check a voice until the expected file is at {server.SPK_MODEL}: see docs/SETUP.md, Voice match.", lines[0])
        # And a note beside the model for the doctor, which the expected file in place removes.
        with open(server.SPK_MODEL + ".refused.json", encoding="utf-8") as f:
            note = json.load(f)
        self.assertEqual((note["got_size"], note["got_sha256"], note["expected_sha256"]), (14, got, server.SPK_SHA256))
        self.assertIn("refused and not used", note["reason"])
        self.download_gives(b"the real model")
        self.assertEqual(server.speaker(), "extractor")
        self.assertFalse(os.path.exists(server.SPK_MODEL + ".refused.json"))

    def test_a_download_that_fails_is_said_at_error_level_too(self):
        saved_log = server.LOG
        server.LOG = os.path.join(self.dir, "stt.log")
        self.addCleanup(setattr, server, "LOG", saved_log)
        import urllib.request
        real = urllib.request.urlopen

        def offline(url, timeout=0):
            raise OSError("no route to host")
        urllib.request.urlopen = offline
        self.addCleanup(setattr, urllib.request, "urlopen", real)
        with self.assertRaises(OSError):
            server.speaker()
        with open(server.LOG, encoding="utf-8") as f:
            self.assertIn("ERROR voice match: the speaker model could not be downloaded from", f.read())
        with open(server.SPK_MODEL + ".refused.json", encoding="utf-8") as f:
            self.assertIn("no route to host", json.load(f)["reason"])

    def test_a_file_in_place_that_is_not_the_model_is_said_at_error_level(self):
        saved_log = server.LOG
        server.LOG = os.path.join(self.dir, "stt.log")
        self.addCleanup(setattr, server, "LOG", saved_log)
        os.makedirs(os.path.dirname(server.SPK_MODEL))
        with open(server.SPK_MODEL, "wb") as f:
            f.write(b"swapped")
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        with self.assertRaises(RuntimeError):
            server.speaker()
        with open(server.LOG, encoding="utf-8") as f:
            self.assertIn("ERROR voice match: the speaker model in place is not used: it is 7 bytes", f.read())

    def test_the_right_download_is_kept_and_used(self):
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        self.download_gives(b"the real model")
        self.assertEqual(server.speaker(), "extractor")
        with open(server.SPK_MODEL, "rb") as f:
            self.assertEqual(f.read(), b"the real model")

    def test_a_file_already_there_that_is_not_the_model_is_refused(self):
        os.makedirs(os.path.dirname(server.SPK_MODEL))
        with open(server.SPK_MODEL, "wb") as f:
            f.write(b"swapped")
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        with self.assertRaisesRegex(RuntimeError, "not the expected speaker model"):
            server.speaker()
        self.assertEqual(self.built, [])

    def test_a_file_already_there_that_matches_is_used(self):
        os.makedirs(os.path.dirname(server.SPK_MODEL))
        with open(server.SPK_MODEL, "wb") as f:
            f.write(b"the real model")
        server.SPK_SHA256 = hashlib.sha256(b"the real model").hexdigest()
        self.assertEqual(server.speaker(), "extractor")


class VoiceSample(unittest.TestCase):
    """Recording the sample a voiceprint is made from (the bridge's {"enroll": true})."""

    def setUp(self):
        self.saved = (server.STATE, server.VOICEPRINT, server.speaker, server.enroll, server.LOG)
        server.STATE = STATE
        server.VOICEPRINT = os.path.join(STATE, "voiceprint.npy")
        server.LOG = os.path.join(STATE, "stt-sample.log")
        remove_state("voiceprint.npy")
        remove_state("stt-sample.log")
        self.loaded_at = []
        server.speaker = lambda: self.loaded_at.append(time.monotonic()) or "extractor"
        server.enroll = lambda audio, file: (np.save(file, np.ones(4, dtype=np.float32)), 12.5)[1]

    def tearDown(self):
        server.STATE, server.VOICEPRINT, server.speaker, server.enroll, server.LOG = self.saved
        remove_state("voiceprint.npy")
        remove_state("stt-sample.log")

    def logged(self):
        with open(server.LOG, encoding="utf-8") as f:
            return f.read()

    def record(self, seconds_before_audio=0.0, audio=b"\1\1" * 32000):
        """A sample as the watch sends it: the first line at once, the audio after [seconds_before_audio]."""
        with Serving() as srv:
            conn = socket.create_connection(("127.0.0.1", srv.port), timeout=10)
            conn.sendall((json.dumps({"enroll": True, **sign()}) + "\n").encode())
            time.sleep(seconds_before_audio)
            self.audio_ended = time.monotonic()
            conn.sendall(audio)
            conn.shutdown(socket.SHUT_WR)
            data = b""
            while True:
                got = conn.recv(65536)
                if not got:
                    break
                data += got
            conn.close()
        return [json.loads(l) for l in data.decode().splitlines() if l.strip()]

    def test_the_speaker_model_loads_while_the_sample_is_read(self):
        # The bug: the model (a download the first time) was only fetched once the whole sample was in,
        # so a first sample could outlast the watch's wait and never be saved.
        replies = self.record(seconds_before_audio=0.5)
        self.assertEqual(replies, [{"text": "saved", "seconds": 12.5}])
        self.assertTrue(self.loaded_at, "the speaker model was never loaded")
        self.assertLess(self.loaded_at[0], self.audio_ended)
        self.assertTrue(os.path.exists(server.VOICEPRINT))
        self.assertIn("voice sample saved: 2.0s in, 12.5s of it speech", self.logged())

    def test_a_speaker_model_that_fails_its_check_saves_nothing_and_says_so(self):
        def refused():
            raise RuntimeError("the downloaded speaker model is not the expected file (checksum differs)")
        server.speaker = refused
        replies = self.record()
        self.assertEqual(len(replies), 1)
        self.assertIn("speaker model", replies[0]["error"])
        self.assertIn("checksum differs", replies[0]["error"])
        self.assertFalse(os.path.exists(server.VOICEPRINT))
        self.assertIn("voice sample not saved (2.0s in): the downloaded speaker model is not the expected file", self.logged())

    def test_a_download_that_cannot_be_made_names_the_speaker_model(self):
        def offline():
            raise OSError("timed out")
        server.speaker = offline
        replies = self.record()
        self.assertEqual(replies[0]["error"], "the speaker model could not be downloaded (timed out)")
        self.assertFalse(os.path.exists(server.VOICEPRINT))

    def test_a_sample_without_enough_speech_is_still_refused_and_logged(self):
        # The real check (server.enroll), unchanged: a sample that is not speech is never a voiceprint.
        server.enroll = self.saved[3]
        server.speaker = lambda: "extractor"
        replies = self.record(audio=b"\0\0" * 16000 * 15)
        self.assertIn("Not enough speech", replies[0]["error"])
        self.assertFalse(os.path.exists(server.VOICEPRINT))
        self.assertIn("voice sample not saved (15.0s in): Not enough speech", self.logged())


class LogHoldsNoWordsByDefault(unittest.TestCase):
    def setUp(self):
        self.saved = (server.LOG, server.LOG_TEXT)
        server.LOG = os.path.join(STATE, "stt-test.log")
        remove_state("stt-test.log")

    def tearDown(self):
        server.LOG, server.LOG_TEXT = self.saved
        remove_state("stt-test.log")

    def line(self):
        return server.pass_line(True, 48000, 123, "earlier words", "Please delete the production database.", ["Uh."])

    def test_off_by_default(self):
        self.assertFalse(server.LOG_TEXT)

    def test_without_the_setting_there_are_timings_and_counts_but_no_words(self):
        server.LOG_TEXT = False
        line = self.line()
        self.assertIn("careful 3.0s 123ms", line)
        self.assertIn("5 words", line)
        for word in ("production", "database", "earlier", "Uh"):
            self.assertNotIn(word, line)
        server.log(line)
        with open(server.LOG, encoding="utf-8") as f:
            self.assertNotIn("production", f.read())

    def test_with_the_setting_the_words_are_in_it(self):
        server.LOG_TEXT = True
        line = self.line()
        self.assertIn("production database", line)
        self.assertIn("earlier words", line)


class ModelsArePinned(unittest.TestCase):
    """The Hugging Face models load at the commit in models.json, never at a branch."""

    def test_whisper_loads_at_its_pinned_commit(self):
        # The server has already opened its Whisper model while it was imported.
        name, revision = LOADED[-1]
        self.assertEqual(name, server.MODEL)
        self.assertRegex(revision, r"^[0-9a-f]{40}$")
        self.assertEqual(revision, server.whisper_revision(server.MODEL))

    def test_aliases_share_a_commit_and_unknown_names_have_none(self):
        self.assertEqual(server.whisper_revision("turbo"), server.whisper_revision("large-v3-turbo"))
        self.assertNotEqual(server.whisper_revision("turbo"), server.whisper_revision("distil-small.en"))
        self.assertIsNone(server.whisper_revision("small"))

    def test_punctuation_files_are_fetched_at_the_pinned_commit(self):
        pin = next(m for m in server.PINS["huggingface"] if m["role"] == "punctuation")
        mine = [(r, f, v) for r, f, v in FETCHED if r == pin["repo"]]  # the Whisper cache check looks files up too
        self.assertEqual({f for _, f, _ in mine}, {f["name"] for f in pin["files"]})
        self.assertEqual({(r, v) for r, _, v in mine}, {(pin["repo"], pin["revision"])})
        self.assertRegex(pin["revision"], r"^[0-9a-f]{40}$")
        cfg = server.punct_model.cfg
        self.assertEqual((cfg.spe_filename, cfg.model_filename, cfg.config_filename), ("spe_32k_lc_en.model", "punct_cap_seg_en.onnx", "config.yaml"))
        self.assertTrue(cfg.directory.endswith(pin["revision"]))

    def test_every_pin_is_a_full_commit_with_checksums(self):
        for m in server.PINS["huggingface"]:
            self.assertRegex(m["revision"], r"^[0-9a-f]{40}$", m["name"])
            self.assertTrue(m["files"], m["name"])
            for f in m["files"]:
                self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$", f["name"])
                self.assertGreater(f["size"], 0)

    def test_the_speaker_checksum_is_the_same_in_both_places(self):
        self.assertEqual(server.PINS["speaker"]["sha256"], server.SPK_SHA256)

    def test_the_telemetry_switches_are_set_before_the_libraries_load_but_yours_win(self):
        self.assertEqual(os.environ["ORT_DISABLE_TELEMETRY"], "1")
        self.assertEqual(os.environ["HF_HUB_DISABLE_TELEMETRY"], "1")
        self.assertEqual(os.environ["DO_NOT_TRACK"], "0")  # set to "0" by the test before the server loaded

    def test_whisper_comes_from_the_cache_without_the_network_when_it_is_there(self):
        calls = []

        class Cached:
            def __init__(self, name, **kw):
                calls.append(kw)

        old = server.WhisperModel
        server.WhisperModel = Cached
        try:
            server.open_whisper("cpu", compute_type="int8")
        finally:
            server.WhisperModel = old
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0]["local_files_only"])
        self.assertEqual(calls[0]["revision"], server.whisper_revision(server.MODEL))

    def test_whisper_not_in_the_cache_yet_is_fetched_as_before(self):
        calls = []

        class Empty:
            def __init__(self, name, **kw):
                calls.append(kw)
                if kw.get("local_files_only"):
                    raise FileNotFoundError("not in the cache")

        old = server.WhisperModel
        server.WhisperModel = Empty
        try:
            server.open_whisper("cpu", compute_type="int8")
        finally:
            server.WhisperModel = old
        self.assertEqual([bool(c.get("local_files_only")) for c in calls], [True, False])
        self.assertEqual(calls[0]["revision"], calls[1]["revision"])

    def test_a_half_finished_download_is_not_taken_for_a_cached_model(self):
        calls = []

        class Plain:
            def __init__(self, name, **kw):
                calls.append(kw)

        def half(repo_id, filename, revision=None, local_files_only=False):
            if local_files_only and filename == "model.bin":
                raise FileNotFoundError(filename)
            return os.path.join(STATE, "hf", revision, filename)

        live = sys.modules["huggingface_hub"]  # whichever stand-in is current
        old, old_dl = server.WhisperModel, live.hf_hub_download
        server.WhisperModel, live.hf_hub_download = Plain, half
        try:
            server.open_whisper("cpu", compute_type="int8")
        finally:
            server.WhisperModel, live.hf_hub_download = old, old_dl
        self.assertEqual(len(calls), 1)  # straight to the normal load, which completes the download
        self.assertFalse(calls[0].get("local_files_only"))

    def test_a_model_that_cannot_open_is_not_retried_online(self):
        calls = []

        class Broken:
            def __init__(self, name, **kw):
                calls.append(kw)
                raise RuntimeError("no graphics card")

        old = server.WhisperModel
        server.WhisperModel = Broken
        try:
            with self.assertRaises(RuntimeError):
                server.open_whisper("cuda")
        finally:
            server.WhisperModel = old
        self.assertEqual(len(calls), 1)

    def test_a_pinned_file_is_taken_from_the_cache_or_else_downloaded(self):
        seen = []

        def fetch(repo_id, filename, revision, local_files_only=False):
            seen.append(local_files_only)
            if local_files_only and filename == "missing":
                raise FileNotFoundError(filename)
            return "/cache/" + filename

        self.assertEqual(server.fetch_pinned(fetch, "r", "have", "v"), "/cache/have")
        self.assertEqual(seen, [True])
        seen.clear()
        self.assertEqual(server.fetch_pinned(fetch, "r", "missing", "v"), "/cache/missing")
        self.assertEqual(seen, [True, False])

    def test_no_models_json_stops_the_server(self):
        real = server.os.path.join
        try:
            server.os.path.join = lambda *a: real(*a[:-1], "no-such-file.json") if a[-1] == "models.json" else real(*a)
            with self.assertRaises(RuntimeError):
                server.load_pins()
        finally:
            server.os.path.join = real


class Device(unittest.TestCase):
    """Where dictation runs: the graphics card while it is quick, the processor while it is not."""

    def test_setting(self):
        for value in (None, "", "auto", "0", "yes"):
            self.assertEqual(server.device_mode(value), "auto", value)
        for value in ("cpu", " CPU "):
            self.assertEqual(server.device_mode(value), "cpu", value)
        for value in ("cuda", "CUDA", " gpu "):
            self.assertEqual(server.device_mode(value), "cuda", value)

    def test_one_slow_pass_moves_it_off_the_card_once(self):
        w = server.CardWatch()
        self.assertTrue(w.on_card)
        self.assertTrue(w.card_was_slow(100.0))
        self.assertFalse(w.on_card)
        self.assertFalse(w.card_was_slow(101.0))  # already moved: said once

    def test_the_card_is_looked_at_now_and_then_not_at_once(self):
        w = server.CardWatch(every=20.0)
        self.assertFalse(w.should_probe(5.0))  # on the card: nothing to look for
        w.card_was_slow(100.0)
        self.assertFalse(w.should_probe(110.0))
        self.assertTrue(w.should_probe(120.0))
        w.probe_started(120.0)
        self.assertFalse(w.should_probe(200.0))  # one look at a time
        w.probe_done(5.0)
        self.assertFalse(w.should_probe(130.0))
        self.assertTrue(w.should_probe(140.0))

    def test_back_on_the_card_after_quick_looks_in_a_row(self):
        w = server.CardWatch(good=0.6, needed=2)
        w.card_was_slow(0.0)
        self.assertFalse(w.probe_done(0.2))
        self.assertFalse(w.probe_done(3.0))  # busy again: the count starts over
        self.assertFalse(w.probe_done(0.2))
        self.assertTrue(w.probe_done(0.3))
        self.assertTrue(w.on_card)

    def test_a_pass_stuck_on_the_card_is_read_on_the_processor(self):
        release = threading.Event()

        class Stuck:
            def transcribe(self, *a, **k):
                release.wait(5)
                return [], None

        class Quick:
            def transcribe(self, *a, **k):
                return [types.SimpleNamespace(text=" from the processor", no_speech_prob=0.0, avg_logprob=0.0)], None

        saved = (server.card_model, server.cpu_model, server.FALLBACK, server.watch)
        server.card_model, server.cpu_model, server.FALLBACK = Stuck(), Quick(), True
        server.watch = server.CardWatch(slow=0.05)
        server.cpu_ready.set()
        try:
            text, _ = server.read_somewhere(np.zeros(16000, dtype=np.float32), "", False)
            self.assertEqual(text, "from the processor")
            self.assertFalse(server.watch.on_card)
            # The next pass does not go near the card.
            text, _ = server.read_somewhere(np.zeros(16000, dtype=np.float32), "", False)
            self.assertEqual(text, "from the processor")
        finally:
            release.set()
            server.card_model, server.cpu_model, server.FALLBACK, server.watch = saved

    def test_card_only_and_processor_only_never_switch(self):
        class Named:
            def __init__(self, name):
                self.name = name

            def transcribe(self, *a, **k):
                return [types.SimpleNamespace(text=self.name, no_speech_prob=0.0, avg_logprob=0.0)], None

        saved = (server.card_model, server.cpu_model, server.FALLBACK)
        try:
            server.card_model, server.cpu_model, server.FALLBACK = Named("card"), Named("processor"), False
            self.assertEqual(server.read_somewhere(np.zeros(16000, dtype=np.float32), "", False)[0], "card")
            server.card_model = None
            self.assertEqual(server.read_somewhere(np.zeros(16000, dtype=np.float32), "", False)[0], "processor")
        finally:
            server.card_model, server.cpu_model, server.FALLBACK = saved


if __name__ == "__main__":
    unittest.main()
