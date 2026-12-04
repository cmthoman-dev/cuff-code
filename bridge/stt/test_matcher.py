"""Tests for the voice match in server.py (the Matcher), without the models: the speech and punctuation
models are stubbed out and the voiceprint comparison is replaced by a table of scores.

    python -m unittest bridge/stt/test_matcher.py      (from the repository root; needs numpy)

Each half-second block of test audio carries a tag in its first sample; the stand-in for the speaker
model scores a stretch of audio as the average of the scores its blocks are given in SCORES.
"""
import importlib.util
import os
import sys
import tempfile
import types
import unittest

import numpy as np

os.environ["CUFF_STATE_DIR"] = tempfile.mkdtemp()

# Stand-ins for the heavy imports server.py makes at the top.
fw = types.ModuleType("faster_whisper")


class _Model:
    def __init__(self, *a, **k):
        pass

    def transcribe(self, *a, **k):
        return [], None


fw.WhisperModel = _Model
pm = types.ModuleType("punctuators.models")
pm.PunctCapSegModelONNX = lambda cfg: None
pcs = types.ModuleType("punctuators.models.punc_cap_seg_model")
pcs.PunctCapSegConfigONNX = types.SimpleNamespace
hub = types.ModuleType("huggingface_hub")
hub.hf_hub_download = lambda repo_id, filename, revision=None, local_files_only=False: os.path.join("hf", revision, filename)  # nothing is downloaded
sys.modules.update({"faster_whisper": fw, "punctuators": types.ModuleType("punctuators"), "punctuators.models": pm,
                    "punctuators.models.punc_cap_seg_model": pcs, "huggingface_hub": hub})
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("stt_server", os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

BLOCK = server.BLOCK
SCORES = {}
EMBEDDED = []  # what each comparison was given, as lists of tags


def tag_of(chunk):
    return int(round((float(chunk[0]) - 0.5) * 1000))


def fake_embed(audio):
    tags = [tag_of(c) for c in audio.reshape(-1, BLOCK)]
    EMBEDDED.append(tags)
    s = float(np.mean([SCORES[t] for t in tags]))
    return np.array([s, (1 - s * s) ** 0.5], dtype=np.float32)


server.embed = fake_embed
PRINT = np.array([1.0, 0.0], dtype=np.float32)


def loud(tag, score):
    SCORES[tag] = score
    a = (0.1 * np.sin(np.arange(BLOCK) * 0.05)).astype(np.float32)
    a[0] = 0.5 + tag / 1000
    return a


def quiet():
    return (0.0005 * np.sin(np.arange(BLOCK) * 0.3)).astype(np.float32)


class Run:
    """Feeds blocks and records, per feed, what came out; blocks are told apart by their tag."""

    def __init__(self, threshold=0.45):
        self.m = server.Matcher(PRINT, threshold)
        self.out = []  # every (audio, mine) handed on, in order
        self.per_feed = []
        self.fed = []

    def feed(self, *blocks):
        for b in blocks:
            self.fed.append(b)
            got = self.m.feed(b)
            self.per_feed.append(len(got))
            self.out += got
        return self

    def finish(self):
        self.out += self.m.finish()
        return self

    def kept(self, i):
        """Block [i] came out as heard (not silenced)."""
        return bool(np.array_equal(self.out[i][0], self.fed[i]))

    def silenced(self, i):
        return not np.any(self.out[i][0])


def start():
    r = Run()
    r.feed(*[quiet() for _ in range(4)])  # the room, so loud blocks are told from it
    return r


class Rescue(unittest.TestCase):
    def setUp(self):
        SCORES.clear()
        EMBEDDED.clear()

    def test_short_opening_is_kept_with_the_speech_after_it(self):
        # "Okay" alone scores 0.37 as an opening; what follows is clearly the speaker.
        r = start()
        r.feed(loud(1, 0.37), loud(2, 0.37), loud(3, 0.42), loud(4, 0.70), loud(5, 0.75), loud(6, 0.70)).feed(quiet(), quiet()).finish()
        self.assertEqual(len(r.out), len(r.fed))  # one answer per block, in order
        for i in range(4, 10):
            self.assertTrue(r.kept(i), f"block {i}")
            self.assertTrue(r.out[i][1])
        self.assertTrue(r.out[4][1] and r.out[5][1], "the rescued blocks are answered as you")

    def test_not_kept_when_the_stretch_fails_too(self):
        r = start()
        r.feed(loud(1, 0.32), loud(2, 0.32), loud(3, 0.60)).feed(quiet(), quiet(), quiet(), quiet()).finish()
        self.assertEqual(len(r.out), len(r.fed))
        # (The block right before a confident one is let through by the long-standing vouching, rescue or not.)
        self.assertTrue(r.silenced(4))
        self.assertFalse(r.out[4][1])
        self.assertTrue(r.kept(6))  # the confident block itself is kept as it always was

    def test_far_below_the_bar_is_never_rescued(self):
        # 0.20 is too far under 0.45: not even a perfect block after it would bring it back.
        r = start()
        r.feed(loud(1, 0.20), loud(2, 0.20), loud(3, 1.0), loud(4, 1.0)).feed(quiet(), quiet(), quiet()).finish()
        self.assertTrue(r.silenced(4))
        self.assertFalse(any(len(t) > 2 and 1 in t for t in EMBEDDED), "never even compared with what followed")

    def test_no_confident_neighbour_means_no_change(self):
        # A near miss with nothing but quiet (or another near miss) after it stays out, and is let go.
        r = start()
        r.feed(loud(1, 0.40), loud(2, 0.40)).feed(*[quiet() for _ in range(6)]).finish()
        self.assertTrue(r.silenced(4) and r.silenced(5))
        r = start()
        r.feed(loud(1, 0.40), loud(2, 0.40), loud(3, 0.44), loud(4, 0.44)).feed(*[quiet() for _ in range(6)]).finish()
        for i in range(4, 8):
            self.assertTrue(r.silenced(i) or r.out[i][1], f"block {i} kept only as before")
        self.assertTrue(r.silenced(4) and r.silenced(5))

    def test_a_barely_passing_block_is_not_confident(self):
        r = start()
        r.feed(loud(1, 0.37), loud(2, 0.37), loud(3, 0.50)).feed(quiet(), quiet(), quiet()).finish()
        self.assertTrue(r.silenced(4))
        self.assertFalse(any(len(t) > 2 and 1 in t for t in EMBEDDED), "no stretch was judged: 0.50 is not confident")

    def test_look_back_is_bounded(self):
        # The near miss ended more than 1.5 s before the confident block: not rescued.
        r = start()
        r.feed(loud(1, 0.38), quiet())  # judged at the pause: 0.38
        r.feed(quiet(), quiet(), quiet(), quiet())
        r.feed(loud(2, 0.80), loud(3, 0.80)).feed(quiet(), quiet()).finish()
        self.assertEqual(len(r.out), len(r.fed))
        self.assertTrue(r.silenced(4))

    def test_look_back_within_the_bound_is_rescued(self):
        r = start()
        r.feed(loud(1, 0.38), quiet())
        r.feed(loud(2, 0.80), loud(3, 0.80)).feed(quiet(), quiet()).finish()
        self.assertTrue(r.kept(4))
        self.assertTrue(r.out[4][1])

    def test_other_voice_in_between_stays_out(self):
        # A loud block that scored far too low sits between the near miss and the confident block: no stretch spans it.
        r = start()
        r.feed(loud(1, 0.40), loud(2, 0.40), loud(3, 0.15), loud(4, 0.90)).feed(quiet(), quiet(), quiet()).finish()
        self.assertTrue(r.silenced(4) and r.silenced(5))
        self.assertFalse(any(len(t) > 2 and 1 in t for t in EMBEDDED))

    def test_normal_speech_is_not_delayed(self):
        # Clear matches and clear non-matches go out one block late, as before: nothing is held.
        for score in (0.70, 0.10):
            r = start()
            r.feed(loud(1, score), loud(2, score), loud(3, score), loud(4, score))
            self.assertEqual(len(r.out), len(r.fed) - 1, f"score {score}")

    def test_every_block_answered_once_in_order(self):
        r = start()
        r.feed(loud(1, 0.37), loud(2, 0.37), loud(3, 0.42), loud(4, 0.70), quiet(), loud(5, 0.40), loud(6, 0.75), loud(7, 0.30), quiet(), quiet(), quiet(), quiet(), loud(8, 0.1)).finish()
        self.assertEqual(len(r.out), len(r.fed))
        for i, (audio, _) in enumerate(r.out):
            self.assertEqual(len(audio), BLOCK)
            if np.any(audio):  # what was kept is the block that went in at that place
                self.assertTrue(np.array_equal(audio, r.fed[i]), f"block {i} is not what was fed there")

    def test_held_blocks_are_handed_on_when_the_message_ends(self):
        r = start()
        r.feed(loud(1, 0.40), loud(2, 0.40))  # a near miss, then the recording ends
        self.assertLess(len(r.out), len(r.fed) - 1)  # waiting for what comes next
        r.finish()
        self.assertEqual(len(r.out), len(r.fed))
        self.assertTrue(r.silenced(4) and r.silenced(5))


if __name__ == "__main__":
    unittest.main()
