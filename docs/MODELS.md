# The speech models

Dictation, Voice match and the computer voice each use a machine-learning model. **None of them is
in this repository.** You download each one onto your own computer when you set up the feature
([SETUP.md](SETUP.md) steps 6 and 7), straight from the publisher, and you use it under the
publisher's own terms, not under the project's. Cuff Code does not pass the models on, and it
does not change their terms. What each model does is in
[ARCHITECTURE.md](ARCHITECTURE.md#the-models); the packages and programs around them are listed in
[THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md).

This page puts the terms in plain words. It is not legal advice and it does not replace the
licences: where it matters to you, read the linked text.

## At a glance

| Model | Used for | Downloaded from | When | Licence | Restrictions worth knowing |
| --- | --- | --- | --- | --- | --- |
| Whisper distil-small.en (`Systran/faster-distil-whisper-small.en`) | Dictation: speech to words | Hugging Face | The first time dictation starts | MIT | None in the licence; the training-data note [below](#speech-to-text-whisper-distil-smallen) |
| Whisper large-v3-turbo (`mobiuslabsgmbh/faster-whisper-large-v3-turbo`), **optional** | Dictation: speech to words, in place of distil-small.en | Hugging Face | Only if you set `CUFF_STT_MODEL` to `large-v3-turbo`, the first time dictation starts | MIT | About 1.6 GB; [see below](#optional-speech-to-text-whisper-large-v3-turbo) |
| punct_cap_seg_en (`1-800-BAD-CODE/punct_cap_seg_en`) | Dictation: punctuation and capitals | Hugging Face | The first time dictation starts | Apache-2.0 | Trained on news text; may do worse on casual speech |
| Silero VAD | Dictation: finds where speech is | Comes inside the faster-whisper package | Nothing to download | MIT | None |
| `wespeaker_en_voxceleb_CAM++.onnx` | Voice match: your voiceprint | Hugging Face (`csukuangfj/speaker-embedding-models`, sherpa-onnx's export) | The first time Voice match is used | Follows the VoxCeleb dataset's licence, CC BY 4.0; the dataset is offered for research | A research-data origin: [read this section](#voice-match-wespeaker-cam) |
| TontaubeV1.1-int4 (default) or TontaubeV1.1 | Computer voice: the *Natural* model | Hugging Face, by the Tontaube server | The first time the voice server starts | Tontaube Community Model License 1.0 (not open source) | Commercial and service limits and a ban on imitating a person's voice: [read this section](#computer-voice-tontaube) |
| TontaubeV1.1 Flash | Computer voice: the *Flash* model | Hugging Face, by the Tontaube server | The first time Flash is used | Apache-2.0 | Do not use it to impersonate people or mislead |

The models run on your computer and do not send your audio or text anywhere. The libraries that
fetch them use the network to download them, and only then: the speech server loads the dictation
models from the cache, without contacting Hugging Face, when every file of the pinned version is
already there, and downloads only what is missing (the first start, or after a download was
interrupted). The computer voice's server (Tontaube) downloads its models itself, at the commits
the bridge gives it ([below](#computer-voice-tontaube)). More in [PRIVACY.md](PRIVACY.md#what-leaves-your-computer-and-your-phone).

## Speech to text: Whisper distil-small.en

- **What:** the English "distil-small" version of OpenAI's Whisper, made by Hugging Face's
  Distil-Whisper project and converted for the CTranslate2 engine by SYSTRAN.
  [Model card](https://huggingface.co/Systran/faster-distil-whisper-small.en); original
  [distil-whisper/distil-small.en](https://huggingface.co/distil-whisper/distil-small.en).
- **Downloaded:** by faster-whisper, from Hugging Face, into the Hugging Face cache
  (`%USERPROFILE%\.cache\huggingface`), about 500 MB together with the punctuation model, the first
  time the speech server starts. It is not downloaded again.
- **Licence:** MIT. The Distil-Whisper card says it "inherits the MIT license from OpenAI's Whisper
  model".
- **Use restrictions:** none in the licence.
- **Training data:** the card says the model was trained on about 22,000 hours of audio from nine
  speech datasets, with text produced by Whisper large-v2. Its table gives each dataset's licence,
  and some are not fully permissive (for example TED-LIUM is CC-BY-NC-ND 3.0, and Fisher and
  SwitchBoard are under LDC licences). The model's own licence is MIT; the table is there if you need
  to know where the training data came from.
- **Credit asked for:** the card asks you to cite the Distil-Whisper paper, [below](#credit-lines-and-citations).

## Optional speech to text: Whisper large-v3-turbo

Not used unless you ask for it: set `CUFF_STT_MODEL` to `large-v3-turbo` (or `turbo`) in
`config.json` or on the setup page ([BRIDGE.md](BRIDGE.md#settings)), and restart the bridge.

- **What:** OpenAI's multilingual Whisper large-v3-turbo, converted for the CTranslate2 engine.
  Better than distil-small.en on hard audio, slower, and it needs more memory.
  [Model card](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) (Hugging
  Face now serves it under the name `dropbox-dash/faster-whisper-large-v3-turbo`; the old name
  forwards there, to the same commit and files. `bridge\stt\models.json` keeps the old name, notes
  the new one as `renamed_to`, because faster-whisper asks for the old name and an existing
  install's cache folder is called by it); original
  [openai/whisper-large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo).
- **Downloaded:** by faster-whisper, from Hugging Face, into the same cache, at the exact commit
  named in `bridge\stt\models.json`, the first time dictation starts with this model: about 1.6 GB.
  The doctor checks it like the other models once it is set.
- **Licence:** MIT, as the model card declares it (OpenAI's model is MIT too).
- **Use restrictions:** none in the licence. **Credit asked for:** none.

## Punctuation: punct_cap_seg_en

- **What:** a small model that adds punctuation and capital letters to your words.
  [Model card](https://huggingface.co/1-800-BAD-CODE/punct_cap_seg_en), used through the
  [punctuators](https://github.com/1-800-BAD-CODE/punctuators) package. Hugging Face now serves it
  under the name `1-800-BAD-CODE/punctuation_fullstop_truecase_english`; the old name forwards
  there, to the same commit and files. `bridge\stt\models.json` keeps the old name and notes the
  new one as `renamed_to`: an existing install's cache folder is called by the old name, and the
  speech server, the doctor check and `uninstall.ps1` look for that folder.
- **Downloaded:** by the speech server, from Hugging Face, into the same cache, at the exact commit
  named in `bridge\stt\models.json`, the first time the speech server starts.
- **Licence:** Apache-2.0.
- **Use restrictions:** none in the licence. The card says it was trained on news text from the WMT
  News Crawl and "may not perform well on conversational or informal data"; its training data was
  noisy.
- **Credit asked for:** none.

## Voice activity: Silero VAD

- **What:** a small model that tells speech from silence, so quiet stretches are not sent to
  Whisper.
- **Where it comes from:** it is a file inside the faster-whisper Python package
  (`silero_vad_v6.onnx`), from [Silero](https://github.com/snakers4/silero-vad). Nothing is
  downloaded separately.
- **Licence:** MIT. **Use restrictions and credit:** none asked for beyond the licence's copyright
  notice, which comes with the package.

## Voice match: WeSpeaker CAM++

- **What:** a speaker model. It turns a short stretch of speech into a list of numbers (a
  voiceprint) so Voice match can tell your voice from others. It is the WeSpeaker project's CAM++
  model trained on VoxCeleb, in ONNX form, run through
  [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). WeSpeaker's CAM++ code is adapted from
  Alibaba's 3D-Speaker project (Apache-2.0).
- **Downloaded:** by `bridge/stt/server.py`, the first time Voice match is used, from the sherpa-onnx
  author's Hugging Face repository
  [csukuangfj/speaker-embedding-models](https://huggingface.co/csukuangfj/speaker-embedding-models), at
  the exact commit named in `bridge\stt\models.json` (the file is about 29 MB), into `bridge\stt\models\`
  (a release install: `%LOCALAPPDATA%\cuff-code\stt\models\`, kept across updates). The server checks
  the file's SHA-256 before it uses it, and refuses a file that differs. It used to come from
  sherpa-onnx's ["speaker-recongition-models" release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)
  on GitHub, the same file; a release asset can be replaced (this one was, in December 2026), a commit
  cannot. The ONNX file was made by the sherpa-onnx project from WeSpeaker's model; this page has not
  checked that conversion beyond the file name, its SHA-256 and the release notes.
- **Licence, in the publishers' words:** the sherpa-onnx release says "Each model has its own
  license. Please see the corresponding repository for the specific license of a given model."
  WeSpeaker's [pretrained models page](https://github.com/wenet-e2e/wespeaker/blob/master/docs/pretrained.md)
  says its pretrained models "follow the license of its corresponding dataset", and that a model
  trained on VoxCeleb follows the Creative Commons Attribution 4.0 International License, "since it
  is used as license of the VoxCeleb dataset". WeSpeaker's code is
  [Apache-2.0](https://github.com/wenet-e2e/wespeaker/blob/master/LICENSE).
- **The dataset's framing:** the [VoxCeleb page](https://mm.kaist.ac.kr/datasets/voxceleb/) says the
  dataset is "available to download for research purposes" under CC BY 4.0, that "the copyright
  remains with the original owners of the video", and asks you to cite its papers.
- **What that means for you:** CC BY 4.0 allows use with credit. The dataset is described as
  released for research, and the model was trained on it. These texts do not say, one way or the
  other, whether a personal tool like Voice match, or any commercial use, is inside that framing.
  If you are using Cuff Code only for yourself, read the linked terms and decide; if you plan
  anything beyond personal use, treat this as an open question and ask the publishers.
- **Your voiceprint** is not part of the model: it is made from your own recording and kept on your
  computer ([PRIVACY.md](PRIVACY.md#where-things-are-kept)).
- **Credit asked for:** citations to WeSpeaker, CAM++ and VoxCeleb, [below](#credit-lines-and-citations).

## Computer voice: Tontaube

The *Natural* and *Flash* voices come from [Tontaube](https://github.com/craitech/tontaube), a
speech server made by Cremer & Cremer Technologies UG. `bridge/tts/setup.sh` installs the server's
source code (Apache-2.0) in your own WSL distro. The server downloads the model weights from
Hugging Face when it first starts. The weights have their own, different licences.

| Weights | Hugging Face | Licence |
| --- | --- | --- |
| TontaubeV1.1-int4, the 4-bit version the server uses by default, and TontaubeV1.1 | [TontaubeAI/TontaubeV1.1-int4](https://huggingface.co/TontaubeAI/TontaubeV1.1-int4), [TontaubeAI/TontaubeV1.1](https://huggingface.co/TontaubeAI/TontaubeV1.1) | Tontaube Community Model License 1.0 |
| TontaubeV1.1 Flash | [TontaubeAI/TontaubeV1.1-Flash](https://huggingface.co/TontaubeAI/TontaubeV1.1-Flash) | Apache-2.0 |

**Versions.** By default the server downloads the TontaubeV1.1 weights and the verbalizer at tags
(`v1.1.1`, `v1.1.0`), and the owner of a repository can move a tag. So the bridge starts the server
with the repository and the exact commit of each, from `bridge/tts/models.json`: the int4 model
for the server's `lite` backend, the one the bridge starts (the full TontaubeV1.1 is listed for the
`vllm` backend, which setup does not install). That file says how to move to a newer version. The
models made by others below are pinned to commits in the server's code. The *Flash* weights cannot
be pinned this way: the server names their repository and tag (`v1.1.0`) in its code and reads no
setting for them, so they come at whatever that tag points to when Flash is first used.

The server also loads models made by others (DualCodec, W2V-BERT 2.0, VibeVoice, and the Qwen3
models the Tontaube weights are built on) and, when switched on, an optional verbalizer and speech
enhancer. They are listed with their licences in
[THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md#models-downloaded-by-you-under-their-own-terms).
One of them, the DualCodec weights, has no licence on its model card; that is noted there as not
verified.

### The Tontaube Community Model License 1.0

The [full text](https://huggingface.co/TontaubeAI/TontaubeV1.1/blob/v1.1.0/LICENSE) is the
authority. The model card calls it "not an open-source license". In plain words, as of that text:

- **Research and noncommercial use is free**, with no revenue limit. That means personal,
  educational, evaluation, academic or scientific use that is not primarily meant for commercial
  advantage, business benefit or money.
- **Testing is free at any size**, as long as it is not production use.
- **Commercial use is free while your revenue is below EUR 200,000** a year (counting you and the
  companies you control or share control with, from all sources). "Commercial use" is defined
  broadly: it includes use in a product or service and use in a business's internal operations. When
  revenue reaches the limit you have until 30 days after the end of that month; after that you need
  a separate written licence from the publisher (see [tontaube.ai/licensing](https://tontaube.ai/licensing/)).
- **Commercial users under the free tier must credit it:** say "Powered by TontaubeV1" somewhere a
  user or reader would reasonably find it, such as a credits page or the documentation.
- **Offering speech generation to other people as a service needs a separate written commercial
  licence**, whatever your revenue and whether or not you charge. This covers giving third parties
  hosted or remote access to speech generation, where generating speech is the product or a
  separately offered feature. A free, limited public demonstration is allowed. Running it on your own
  computer, or on infrastructure run only for you, for your own use is not such a service.
- **You may not knowingly use the model, or offer a service built to let others use it, to commit
  fraud, or to imitate an identifiable real person's voice without that person's authorisation in a
  way likely to make a listener believe it is that person speaking.** Authorised performances, and
  parody, satire, commentary, journalism or public-interest research that is not likely to deceive,
  are not covered by that ban. A breach of this one can end your licence at once; other breaches get
  a 30-day chance to put things right.
- **Training other speech models on its output** is limited: you may not knowingly supply the output
  as training data for a speech-generation, voice-conversion or dubbing model unless the recipient
  accepts the licence for that use.
- **You may build on it** (fine-tune, quantize, distil). If you distribute the resulting speech
  weights, they carry this licence.
- **The output is yours to be responsible for.** The publisher claims no ownership of generated
  audio only because of the model; you are responsible for what you generate and use, and for the
  rights of the people whose voices are involved.
- The model is provided as is. German law applies.

**What this means for Cuff Code.** The bridge uses the voice server on your own computer for your
own use, and this project does not offer speech generation to anyone. The bridge can speak in a voice
taken from a recording you put in the server's voices folder
([SETUP.md](SETUP.md#7-optional-a-natural-voice-from-your-computer)). Use your own voice, or one you
have the person's permission to use: the licence's ban on imitating a person without authorisation
applies to you as the user, and the model card asks the same ("Obtain permission for reference
voices"). If you use Cuff Code for work, that is likely "commercial use" under this licence: check
the revenue limit and the credit line. If you run the bridge for other people, read the section on
speech generation services.

**TontaubeV1.1 Flash** is Apache-2.0. Its card adds: "Generated speech must not be used to
impersonate people or to mislead", and "Disclose synthetic speech where listeners could take it for a
recording of a person". If you redistribute it, keep its `NOTICE` file. It asks, without requiring,
for a mention and a link to [tontaube.ai](https://tontaube.ai).

## Credit lines and citations

These are what the publishers ask for or require. Cuff Code does not distribute the models, so
the duty to credit them falls on whoever uses or redistributes them.

- **Distil-Whisper** asks you to cite:
  Sanchit Gandhi, Patrick von Platen, Alexander M. Rush. "Distil-Whisper: Robust Knowledge
  Distillation via Large-Scale Pseudo Labelling." 2023.
  [arXiv:2311.00430](https://arxiv.org/abs/2311.00430). It also credits OpenAI's Whisper.
- **punct_cap_seg_en:** no citation or credit asked for.
- **WeSpeaker** asks you to cite: Hongji Wang, Chengdong Liang, Shuai Wang, Zhengyang Chen,
  Binbin Zhang, Xu Xiang, Yanlei Deng, Yanmin Qian. "Wespeaker: A research and production oriented
  speaker embedding learning toolkit." ICASSP 2023; and Shuai Wang et al. "Advancing speaker
  embedding learning: Wespeaker toolkit for research and production." Speech Communication 162,
  103104, 2024 ([WeSpeaker README](https://github.com/wenet-e2e/wespeaker#citations)).
- **CAM++**, which WeSpeaker's code cites: Hui Wang, Siqi Zheng, Yafeng Chen, Luyao Cheng, Qian
  Chen. "CAM++: A Fast and Efficient Network for Speaker Verification Using Context-Aware Masking."
  [arXiv:2303.00332](https://arxiv.org/abs/2303.00332).
- **VoxCeleb** asks you to cite: A. Nagrani, J. S. Chung, A. Zisserman, "VoxCeleb: a large-scale
  speaker identification dataset", Interspeech 2017; J. S. Chung, A. Nagrani, A. Zisserman,
  "VoxCeleb2: Deep Speaker Recognition", Interspeech 2018; A. Nagrani, J. S. Chung, W. Xie,
  A. Zisserman, "VoxCeleb: Large-scale speaker verification in the wild", Computer Speech and
  Language, 2019 ([VoxCeleb page](https://mm.kaist.ac.kr/datasets/voxceleb/)).
- **Tontaube Community Model License:** "Powered by TontaubeV1" for commercial use under its free
  tier (above). If you redistribute the weights you must keep this notice with them: "TontaubeV1
  Model Materials. Copyright (c) 2026 Cremer & Cremer Technologies UG (haftungsbeschränkt). Licensed
  under the Tontaube Community Model License 1.0."
- **TontaubeV1.1 Flash:** a mention and link to [tontaube.ai](https://tontaube.ai) is appreciated,
  not required.
- **Third-party parts of Tontaube** (Qwen3, DualCodec, VibeVoice and others) keep their own credit
  requirements. Tontaube's own list is its
  [THIRD_PARTY_NOTICES](https://github.com/craitech/tontaube/blob/v1.2.0/THIRD_PARTY_NOTICES).

## Where the files are, and removing them

| Model | Where it is | To remove |
| --- | --- | --- |
| Whisper, punct_cap_seg_en | `%USERPROFILE%\.cache\huggingface` (the Hugging Face cache; other programs may share it) | Delete the models' folders in `hub\` (`models--Systran--faster-distil-whisper-small.en`, `models--1-800-BAD-CODE--punct_cap_seg_en`, and `models--mobiuslabsgmbh--faster-whisper-large-v3-turbo` if you used it) |
| CAM++ | `bridge\stt\models\` | Delete the folder (it is downloaded again on next use) |
| Tontaube weights | Inside the `tontaube` WSL distro, in its Hugging Face cache and `~/.cache/tontaube` | `wsl --unregister tontaube` removes the whole distro |

Everything else the project keeps, and how to delete it:
[PRIVACY.md](PRIVACY.md#deleting-everything).
