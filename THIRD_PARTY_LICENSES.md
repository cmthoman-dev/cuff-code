# Third-party licences and credits

Cuff Code builds on other people's work. This file lists it, who made it, under what licence, and
how it reaches your machine.

Cuff Code's own code is under the [Apache License 2.0](LICENSE). [NOTICE](NOTICE) carries the
notices that licence asks to be kept, including the Gradle wrapper's.

## What this project does and does not redistribute

- **The repository holds** the project's source code and documentation, and, as the third-party
  items listed here, the Gradle wrapper files and one source file derived from Project Nayuki's QR
  code library ([below](#in-this-repository)). It holds no model, no Python package, no Node.js, no JDK,
  no Android SDK and no copy of Claude Code.
- **The Android apps** (the watch app and the phone app) are built from the source. A build contains
  the libraries listed under [In the APKs](#in-the-apks). The "Build watch APK" GitHub Actions
  workflow produces such a build. Anything built from this repository, whoever publishes it, carries
  those libraries and the terms that come with them.
- **Everything else is fetched by you, from its publisher, onto your own machine**, when you follow
  [docs/SETUP.md](docs/SETUP.md): Python packages from PyPI, speech and voice models from Hugging
  Face and GitHub, the voice server from its GitHub repository, packages inside your WSL distro from
  Ubuntu. You get each one under the publisher's own terms. Cuff Code does not pass any of it on
  to anyone, and it does not change those terms. Models and their restrictions are explained in
  [docs/MODELS.md](docs/MODELS.md).
- **Licence texts are not copied here** (the one MIT notice that has to travel with a source file is
  in that file's header). Each licence cell links to the publisher's text. Package
  versions are not repeated here, so this file does not go stale: they are in the files named in
  each section.

This is a good-faith list, not legal advice. Where a row says "not verified", the licence could not
be confirmed from the publisher's own files when this list was written; read the publisher's terms
before relying on it. Licences can change between versions, so check the version you install.

Contents:

- [In the APKs](#in-the-apks)
- [In this repository](#in-this-repository)
- [Installed by you from its publisher, not redistributed](#installed-by-you-from-its-publisher-not-redistributed)
  - [Speech to text server (Python)](#speech-to-text-server-python)
  - [Other Python packages the installer pulls in](#other-python-packages-the-installer-pulls-in)
  - [NVIDIA libraries](#nvidia-libraries)
  - [Computer voice server (in WSL)](#computer-voice-server-in-wsl)
  - [Building the apps](#building-the-apps)
- [Models downloaded by you under their own terms](#models-downloaded-by-you-under-their-own-terms)
- [Prerequisites you install yourself](#prerequisites-you-install-yourself)
- [Not included](#not-included)

## In the APKs

The complete list for a given build, with every library it pulls in, is generated when the apps are
built: it is inside each app (watch: Settings, About, Licences; phone: the licences button) and is
attached to each release as `licences-watch-app.txt` and `licences-phone-app.txt` (the file inside
each APK is `open_source_licences.txt`). Two entries there are not Apache-2.0 and
are not named in the table below: the protobuf copy inside ProtoLayout (`protolayout-external-protobuf`,
BSD-3-Clause, watch app) and `com.google.android.odml:image` (Android Software Development Kit
License, phone app, pulled in by the code scanner).

These are compiled into the watch app (`app/`) and the phone app (`mobile/`). Their exact versions
are in `app/build.gradle.kts`, `mobile/build.gradle.kts` and the root `build.gradle.kts`. Licences
below are the ones each library's published POM names. Libraries these pull in (more AndroidX and
Compose parts, the Kotlin standard library) carry the same kind of terms; Gradle's dependency report
(`./gradlew :app:dependencies`, `./gradlew :mobile:dependencies`) lists them all.

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| AndroidX: Activity Compose, Wear, Wear Input, Wear Ongoing, Concurrent Futures, ProfileInstaller | Google, [developer.android.com/jetpack/androidx](https://developer.android.com/jetpack/androidx) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Compiled into the APK; Gradle downloads it from Google's Maven repository when you build |
| Wear Compose (Material, Foundation) and the Compose libraries they use | Google, [developer.android.com/jetpack/androidx/releases/wear-compose](https://developer.android.com/jetpack/androidx/releases/wear-compose) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same |
| Wear Tiles and ProtoLayout (with ProtoLayout Material), watch app only | Google, [developer.android.com/jetpack/androidx/releases/wear-tiles](https://developer.android.com/jetpack/androidx/releases/wear-tiles) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same |
| Kotlin standard library | JetBrains, [kotlinlang.org](https://kotlinlang.org) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same, from Maven Central |
| kotlinx.coroutines (Android), watch app only | JetBrains, [github.com/Kotlin/kotlinx.coroutines](https://github.com/Kotlin/kotlinx.coroutines) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same |
| `play-services-wearable` (Wear OS Data Layer), both apps, with `play-services-base`, `-basement` and `-tasks` | Google, [developers.google.com/android/guides/overview](https://developers.google.com/android/guides/overview) | Android Software Development Kit License, as its POM names it ([terms](https://developer.android.com/studio/terms)). Not an open-source licence | Same |
| `play-services-code-scanner` (scans the pairing code), phone app only, with ML Kit common code and the Firebase and datatransport parts it needs | Google, [developers.google.com/ml-kit/vision/barcode-scanning/code-scanner](https://developers.google.com/ml-kit/vision/barcode-scanning/code-scanner) | ML Kit Terms of Service for the ML Kit parts ([terms](https://developers.google.com/ml-kit/terms)); Apache-2.0 for the datatransport and Firebase component libraries (POMs). Not an open-source licence for the ML Kit parts | Same. The scanner itself runs inside Google Play services on the phone, not in the app |

The ML Kit terms say the ML Kit APIs send metrics about the performance and use of the APIs to
Google. What that means for you is in [docs/PRIVACY.md](docs/PRIVACY.md#what-leaves-your-computer-and-your-phone).

Test-only libraries (used to run the tests and draw the guide's pictures; not in the APKs):

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| JUnit 4 | JUnit team, [junit.org/junit4](https://junit.org/junit4/) | [EPL-1.0](https://www.eclipse.org/legal/epl-v10.html) | Gradle, only when you run the tests |
| Robolectric | [robolectric.org](https://robolectric.org) | [MIT](https://opensource.org/licenses/MIT) | Same |
| Roborazzi (library and Gradle plugin) | takahirom, [github.com/takahirom/roborazzi](https://github.com/takahirom/roborazzi) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same |
| Mockito | [mockito.org](https://site.mockito.org) | [MIT](https://opensource.org/licenses/MIT) | Same |
| Compose UI test (`ui-test-junit4`, `ui-test-manifest`) | Google, [developer.android.com/jetpack/androidx/releases/compose-ui](https://developer.android.com/jetpack/androidx/releases/compose-ui) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Same |

## In this repository

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| Gradle wrapper (`gradlew`, `gradlew.bat`, `gradle/wrapper/`) | Gradle, Inc., [gradle.org](https://gradle.org) | [Apache-2.0](https://github.com/gradle/gradle/blob/master/LICENSE) | In the clone. The wrapper then downloads the Gradle distribution named in `gradle/wrapper/gradle-wrapper.properties` from `services.gradle.org` |
| QR Code generator library, which `bridge/qr.js` (the setup page's pairing code) is derived from | Project Nayuki, [nayuki.io/page/qr-code-generator-library](https://www.nayuki.io/page/qr-code-generator-library) | [MIT](https://github.com/nayuki/QR-Code-generator/blob/master/Readme.markdown#license); the notice is repeated in the header of `bridge/qr.js` | In the clone, as part of `bridge/qr.js` |

**On `bridge/qr.js`.** Its origin was not written down when it was first added. Compared with Project
Nayuki's TypeScript source it follows that library's structure and shares many expressions and
tables (the function pattern drawing, the format and version bits, the block table values, the
raw-module and alignment-position formulas, the interleaving and the zigzag placement), while the
bit stream assembly, Reed-Solomon arithmetic, penalty scoring and SVG output are written
differently. It is therefore treated as derived from that library, and keeps its MIT notice.

The guide's pictures in `docs/guide/` are drawn by this project's own tests from its own screens.
No fonts, sounds or third-party images are bundled in the repository. If you find third-party
material in the repository that is not listed here, please open an issue.

## Installed by you from its publisher, not redistributed

### Speech to text server (Python)

Step 6 of [docs/SETUP.md](docs/SETUP.md#6-optional-dictation-on-your-computer) runs
`pip install -r bridge/stt/requirements.txt`, which downloads these from PyPI into
`bridge/stt/.venv`. The direct packages and their pinned versions are in
`bridge/stt/requirements.txt`. Licences are as declared in each package's own metadata and licence
files at the time of writing.

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| faster-whisper | SYSTRAN, [github.com/SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper) | [MIT](https://github.com/SYSTRAN/faster-whisper/blob/master/LICENSE) | `pip` (direct). Its package also carries the Silero VAD model, see below |
| CTranslate2 | OpenNMT / SYSTRAN, [github.com/OpenNMT/CTranslate2](https://github.com/OpenNMT/CTranslate2) | [MIT](https://github.com/OpenNMT/CTranslate2/blob/master/LICENSE) | `pip`, needed by faster-whisper. Its Windows package also contains OpenMP and cuDNN runtime DLLs: their terms are not verified (see [NVIDIA libraries](#nvidia-libraries)) |
| PyAV (`av`) | PyAV contributors, [github.com/PyAV-Org/PyAV](https://github.com/PyAV-Org/PyAV) | PyAV's own code: [BSD-3-Clause](https://github.com/PyAV-Org/PyAV/blob/main/LICENSE.txt). The wheel also bundles FFmpeg libraries and other codec libraries, see the note below | `pip`, needed by faster-whisper |
| punctuators | 1-800-BAD-CODE, [github.com/1-800-BAD-CODE/punctuators](https://github.com/1-800-BAD-CODE/punctuators) | [Apache-2.0](https://github.com/1-800-BAD-CODE/punctuators/blob/main/LICENSE) (the PyPI package states no licence; this is the repository's) | `pip` (direct) |
| PyTorch (`torch`) | PyTorch Foundation, [pytorch.org](https://pytorch.org) | [BSD-3-Clause](https://github.com/pytorch/pytorch/blob/main/LICENSE); the wheel also lists other bundled third-party licences in its metadata | `pip`, pulled in by punctuators |
| sherpa-onnx and sherpa-onnx-core | k2-fsa, [github.com/k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | [Apache-2.0](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE) | `pip` (direct) |
| ONNX Runtime (`onnxruntime`) | Microsoft, [onnxruntime.ai](https://onnxruntime.ai) | MIT, from the `LICENSE` file inside the installed package. The source repository named on PyPI could not be opened when this was checked, so the upstream copy is not verified. Its `Privacy.md` describes telemetry, see [docs/PRIVACY.md](docs/PRIVACY.md#what-leaves-your-computer-and-your-phone) | `pip`, needed by faster-whisper, punctuators and sherpa-onnx |
| NumPy | NumPy developers, [numpy.org](https://numpy.org) | A combination, as the package declares it: BSD-3-Clause, 0BSD, MIT, Zlib, CC0-1.0 ([licence file](https://github.com/numpy/numpy/blob/main/LICENSE.txt)) | `pip` |
| huggingface_hub (and hf-xet) | Hugging Face, [github.com/huggingface/huggingface_hub](https://github.com/huggingface/huggingface_hub) | [Apache-2.0](https://github.com/huggingface/huggingface_hub/blob/main/LICENSE) (hf-xet: [Apache-2.0](https://github.com/huggingface/xet-core/blob/main/LICENSE)) | `pip`; it downloads the models below |
| tokenizers | Hugging Face, [github.com/huggingface/tokenizers](https://github.com/huggingface/tokenizers) | [Apache-2.0](https://github.com/huggingface/tokenizers/blob/main/LICENSE) | `pip` |
| SentencePiece | Google, [github.com/google/sentencepiece](https://github.com/google/sentencepiece) | [Apache-2.0](https://github.com/google/sentencepiece/blob/master/LICENSE) | `pip` |
| OmegaConf | Omry Yadan and contributors, [github.com/omry/omegaconf](https://github.com/omry/omegaconf) | [BSD-3-Clause](https://github.com/omry/omegaconf/blob/master/LICENSE) (with a bundled ANTLR notice in the package) | `pip` |
| protobuf | Google, [github.com/protocolbuffers/protobuf](https://github.com/protocolbuffers/protobuf) | [BSD-3-Clause](https://github.com/protocolbuffers/protobuf/blob/main/LICENSE) | `pip` |

**A note on PyAV and FFmpeg.** The PyAV wheel for Windows ships FFmpeg's shared libraries and a set
of codec libraries beside them (in the package's `av.libs` folder), including x264 and x265. The
FFmpeg libraries in the wheel report themselves as "LGPL version 3 or later" and were configured
with `--enable-version3`. x264 and x265 are released by their authors under the GNU GPL
([x264](https://www.videolan.org/developers/x264.html),
[x265](https://www.videolan.org/developers/x265.html)). Cuff Code uses PyAV only to let
faster-whisper read audio, and does not encode video. The wheel is yours, downloaded by `pip`; this
project does not pass it on. If you plan to redistribute an environment that contains it, read the
licences of these libraries first. Their combined terms are not verified here.

**Silero VAD** (the voice activity detector) is a model file, `silero_vad_v6.onnx`, inside the
faster-whisper package, from [Silero](https://github.com/snakers4/silero-vad), licence
[MIT](https://github.com/snakers4/silero-vad/blob/master/LICENSE). Nothing separate is downloaded.

### Other Python packages the installer pulls in

`pip` also installs whatever those packages need. These were in the speech server's environment
when this list was written. Which versions you get depends on the day you run `pip`; list yours with
`bridge\stt\.venv\Scripts\python.exe -m pip list`. Licences are as each package declares them in its
metadata.

| Package | Licence (SPDX) | Package | Licence (SPDX) |
| --- | --- | --- | --- |
| [anyio](https://pypi.org/project/anyio/) | [MIT](https://spdx.org/licenses/MIT.html) | [markupsafe](https://pypi.org/project/MarkupSafe/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) |
| [click](https://pypi.org/project/click/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) | [mpmath](https://pypi.org/project/mpmath/) | BSD (a BSD licence; the package gives no SPDX id) |
| [colorama](https://pypi.org/project/colorama/) | BSD (a BSD licence; the package gives no SPDX id) | [networkx](https://pypi.org/project/networkx/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) |
| [filelock](https://pypi.org/project/filelock/) | [MIT](https://spdx.org/licenses/MIT.html) | [packaging](https://pypi.org/project/packaging/) | [Apache-2.0](https://spdx.org/licenses/Apache-2.0.html) OR [BSD-2-Clause](https://spdx.org/licenses/BSD-2-Clause.html) |
| [flatbuffers](https://pypi.org/project/flatbuffers/) | [Apache-2.0](https://spdx.org/licenses/Apache-2.0.html) | [pip](https://pypi.org/project/pip/) | [MIT](https://spdx.org/licenses/MIT.html) |
| [fsspec](https://pypi.org/project/fsspec/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) | [PyYAML](https://pypi.org/project/PyYAML/) | [MIT](https://spdx.org/licenses/MIT.html) |
| [h11](https://pypi.org/project/h11/) | [MIT](https://spdx.org/licenses/MIT.html) | [setuptools](https://pypi.org/project/setuptools/) | [MIT](https://spdx.org/licenses/MIT.html) |
| [httpcore2](https://pypi.org/project/httpcore2/) and [httpx2](https://pypi.org/project/httpx2/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) | [sympy](https://pypi.org/project/sympy/) | BSD (a BSD licence; the package gives no SPDX id) |
| [idna](https://pypi.org/project/idna/) | [BSD-3-Clause](https://spdx.org/licenses/BSD-3-Clause.html) | [tqdm](https://pypi.org/project/tqdm/) | [MPL-2.0](https://spdx.org/licenses/MPL-2.0.html) AND [MIT](https://spdx.org/licenses/MIT.html) |
| [Jinja2](https://pypi.org/project/Jinja2/) | BSD (Pallets; a BSD licence, no SPDX id in the metadata) | [truststore](https://pypi.org/project/truststore/) | [MIT](https://spdx.org/licenses/MIT.html) |
| [typing_extensions](https://pypi.org/project/typing-extensions/) | [PSF-2.0](https://spdx.org/licenses/PSF-2.0.html) | | |

### NVIDIA libraries

`bridge/stt/requirements.txt` asks `pip` for `nvidia-cublas-cu12` and `nvidia-cudnn-cu12`; the
second brings `nvidia-cuda-nvrtc-cu12`. They let dictation use an NVIDIA graphics card, and are not
needed without one.

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| cuBLAS, cuDNN, NVRTC (the `nvidia-*-cu12` packages) | NVIDIA, [developer.nvidia.com/cuda-zone](https://developer.nvidia.com/cuda-zone) | NVIDIA proprietary licences, shipped inside each package: the CUDA end user licence agreement for cuBLAS and NVRTC ([text](https://docs.nvidia.com/cuda/eula/index.html)) and the "License Agreement for NVIDIA Software Development Kits" for cuDNN. Not open source | `pip`, from PyPI, onto your machine only. This project never redistributes them |

You accept NVIDIA's terms by installing them. Your graphics driver is a separate NVIDIA product with
its own terms.

### Computer voice server (in WSL)

Step 7 of [docs/SETUP.md](docs/SETUP.md#7-optional-a-natural-voice-from-your-computer) runs
`bridge/tts/setup.sh` as root inside your own WSL distro. It fetches:

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| Tontaube inference server (source code), pinned to a release commit in `bridge/tts/setup.sh` | Cremer & Cremer Technologies UG, [github.com/craitech/tontaube](https://github.com/craitech/tontaube) | [Apache-2.0](https://github.com/craitech/tontaube/blob/v1.2.0/LICENSE). Not covering model weights, which are separate ([docs/MODELS.md](docs/MODELS.md#computer-voice-tontaube)) | `git fetch` of one commit, inside the distro |
| Third-party code vendored in Tontaube: Microsoft VibeVoice acoustic tokenizer, Alibaba ClearerVoice MossFormer2 super-resolution | Microsoft; Alibaba | [MIT](https://github.com/microsoft/VibeVoice/blob/main/LICENSE) and [Apache-2.0](https://github.com/modelscope/ClearerVoice-Studio/blob/main/LICENSE), per Tontaube's notices | With the Tontaube source |
| Tontaube's Python packages (vLLM, PyTorch, TorchAudio, Transformers, Hugging Face Hub, DualCodec, FastAPI, Pydantic, Uvicorn, NumPy, SciPy, librosa, rotary-embedding-torch, SoundFile, pydub, opuslib, lameenc, and what those need) | Their authors; the list and licences are in Tontaube's [THIRD_PARTY_NOTICES](https://github.com/craitech/tontaube/blob/v1.2.0/THIRD_PARTY_NOTICES) | Mostly Apache-2.0, BSD, MIT and ISC; **lameenc is LGPL-3.0-only**, per that file. Others pulled in transitively are not listed here and are not verified | `uv sync --frozen` from the project's lock file, from PyPI and PyTorch's package index, inside the distro |
| uv (Python package manager) | Astral, [github.com/astral-sh/uv](https://github.com/astral-sh/uv) | [Apache-2.0](https://github.com/astral-sh/uv/blob/main/LICENSE-APACHE) OR [MIT](https://github.com/astral-sh/uv/blob/main/LICENSE-MIT) | Installer script from `astral.sh`, pinned to a version and the SHA-256 of the script in `bridge/tts/setup.sh` (downloaded to a file, run only if it matches), inside the distro |
| Ubuntu packages: `ffmpeg`, `libopus0`, `git`, `curl`, `ca-certificates`, `build-essential`, `python3-dev`, `ninja-build` and their dependencies | Canonical and the Debian and upstream authors, [ubuntu.com](https://www.ubuntu.com) | Each package's own licence, in its copyright file inside the distro (`/usr/share/doc/<package>/copyright`). Not verified here: the licence mix of Ubuntu's FFmpeg build depends on how the package is built | `apt-get`, from Ubuntu's archive, inside the distro |

### Building the apps

You download, when you build: the Gradle distribution (Apache-2.0, from `services.gradle.org`), the
Android Gradle Plugin, the Kotlin Gradle plugins and the libraries in
[In the APKs](#in-the-apks) from Google's Maven repository and Maven Central, and the Android SDK
(see [Prerequisites](#prerequisites-you-install-yourself)). The `docs/guide/annotate.py` script
(only for redrawing the guide) uses [Pillow](https://python-pillow.org), which you install
yourself, licence [MIT-CMU](https://spdx.org/licenses/MIT-CMU.html) as its PyPI metadata gives it,
and a font that is already on your computer.

## Models downloaded by you under their own terms

None of these is in the repository. Each is downloaded to your computer the first time its feature
is used. What each does, when it is fetched, the credit lines its authors ask for, and any use
restrictions in plain words: **[docs/MODELS.md](docs/MODELS.md)**.

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| Whisper distil-small.en (CTranslate2 conversion), dictation | SYSTRAN, [huggingface.co/Systran/faster-distil-whisper-small.en](https://huggingface.co/Systran/faster-distil-whisper-small.en); from Hugging Face's [distil-whisper](https://huggingface.co/distil-whisper/distil-small.en), from OpenAI's Whisper | [MIT](https://spdx.org/licenses/MIT.html), per the model cards. The distil-whisper card lists the licences of its training datasets, some of them not fully permissive | `faster-whisper` downloads it from Hugging Face on first dictation |
| Whisper large-v3-turbo (CTranslate2 conversion), dictation, **optional** (only when `CUFF_STT_MODEL` asks for it) | Mobius Labs, [huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo) (Hugging Face now lists it as `dropbox-dash/faster-whisper-large-v3-turbo`; the old name forwards); from OpenAI's [whisper-large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | [MIT](https://spdx.org/licenses/MIT.html), per the model cards | `faster-whisper` downloads it from Hugging Face, about 1.6 GB, the first time dictation starts with it |
| punct_cap_seg_en, punctuation | 1-800-BAD-CODE, [huggingface.co/1-800-BAD-CODE/punct_cap_seg_en](https://huggingface.co/1-800-BAD-CODE/punct_cap_seg_en) (Hugging Face now lists it as `1-800-BAD-CODE/punctuation_fullstop_truecase_english`; the old name forwards) | [Apache-2.0](https://spdx.org/licenses/Apache-2.0.html), per the model card | `bridge/stt/server.py` downloads it from Hugging Face on first dictation, at the commit in `bridge/stt/models.json` |
| Silero VAD | Silero, [github.com/snakers4/silero-vad](https://github.com/snakers4/silero-vad) | [MIT](https://github.com/snakers4/silero-vad/blob/master/LICENSE) | Inside the faster-whisper package, see above |
| `wespeaker_en_voxceleb_CAM++.onnx`, Voice match | sherpa-onnx's ONNX export ([huggingface.co/csukuangfj/speaker-embedding-models](https://huggingface.co/csukuangfj/speaker-embedding-models), also in its ["speaker-recongition-models" release](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)) of the [WeSpeaker](https://github.com/wenet-e2e/wespeaker) VoxCeleb [CAM++](https://arxiv.org/abs/2303.00332) model | The release says each model has its own licence. WeSpeaker says its VoxCeleb models follow the VoxCeleb dataset's licence, [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/), and the dataset is offered "for research purposes". WeSpeaker's code is [Apache-2.0](https://github.com/wenet-e2e/wespeaker/blob/master/LICENSE) | `bridge/stt/server.py` downloads it from Hugging Face, at the commit in `bridge/stt/models.json`, on first use of Voice match, and checks its SHA-256 |
| TontaubeV1.1-int4 (default) and TontaubeV1.1, computer voice | Cremer & Cremer Technologies UG, [huggingface.co/TontaubeAI/TontaubeV1.1-int4](https://huggingface.co/TontaubeAI/TontaubeV1.1-int4) | **Tontaube Community Model License 1.0**, [text](https://huggingface.co/TontaubeAI/TontaubeV1.1/blob/v1.1.0/LICENSE). Not open source. Free for research and noncommercial use; commercial use free under a revenue limit; limits on offering speech generation to others and on imitating a person's voice. See [docs/MODELS.md](docs/MODELS.md#computer-voice-tontaube) | The Tontaube server downloads it from Hugging Face on its first start, at the commit in `bridge/tts/models.json` (the bridge passes it) |
| TontaubeV1.1 Flash | Same, [huggingface.co/TontaubeAI/TontaubeV1.1-Flash](https://huggingface.co/TontaubeAI/TontaubeV1.1-Flash) | [Apache-2.0](https://spdx.org/licenses/Apache-2.0.html) (keep its `NOTICE` file if you redistribute; the card asks that synthetic speech not be used to impersonate people or mislead) | Same, when the Flash voice is used, at the tag the server names (`v1.1.0`; it takes no commit) |
| Models Tontaube loads beside its own: DualCodec, W2V-BERT 2.0, VibeVoice-1.5B (a reduced copy is made), the Qwen3 models its weights are based on, MossFormer2_SR_48K (optional), the Tontaube verbalizer (optional) | Amphion, Meta, Microsoft, Alibaba (Qwen and ClearerVoice), Tontaube | W2V-BERT 2.0: MIT. VibeVoice-1.5B: MIT. Qwen3: Apache-2.0. MossFormer2_SR_48K: Apache-2.0. Verbalizer: Apache-2.0 (all as declared on their model cards). **DualCodec weights: the model card declares no licence; not verified** | Downloaded by the Tontaube server as needed |

## Prerequisites you install yourself

Cuff Code needs these, never ships them, and has no say in their terms. Install each from its
publisher.

| Component | Publisher and link | Licence | How it reaches your machine |
| --- | --- | --- | --- |
| Claude Code (the `claude` command) | Anthropic, [claude.com/claude-code](https://claude.com/claude-code) | Proprietary: "© Anthropic PBC. All rights reserved. Use is subject to Anthropic's [Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms)" ([LICENSE.md](https://github.com/anthropics/claude-code/blob/main/LICENSE.md)). Your account may also be under the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), depending on your plan | You install it; you sign in with your own account |
| Node.js | OpenJS Foundation, [nodejs.org](https://nodejs.org) | [MIT](https://github.com/nodejs/node/blob/main/LICENSE) (Node's own licence file also lists the licences of its bundled components) | You install it. The bridge has no npm dependencies |
| git (the installer checks for it; on Windows, Git for Windows also provides the `sh` the plugin's hooks run with) | The Git project and Git for Windows, [git-scm.com](https://git-scm.com/downloads) | [GPL-2.0](https://github.com/git/git/blob/master/COPYING). Git for Windows also carries other programs (including a shell) under their own licences | You install it |
| Python 3.12 (dictation only) | Python Software Foundation, [python.org/downloads](https://www.python.org/downloads/) | [PSF-2.0](https://docs.python.org/3/license.html) | You install it |
| JDK 25 (building the apps only; the CI workflow uses Eclipse Temurin) | Eclipse Adoptium, [adoptium.net](https://adoptium.net) | GPL-2.0 with the Classpath Exception, as OpenJDK's [LICENSE](https://github.com/openjdk/jdk25u/blob/master/LICENSE) states; Adoptium's own build scripts are [Apache-2.0](https://github.com/adoptium/temurin-build/blob/master/LICENSE) | You install it |
| Android SDK and platform-tools (`adb`) | Google, [developer.android.com/tools/releases/platform-tools](https://developer.android.com/tools/releases/platform-tools) | [Android Software Development Kit License Agreement](https://developer.android.com/studio/terms). It does not allow you to redistribute the SDK | You install it (Android Studio includes both) |
| Windows, and WSL 2 with Ubuntu (computer voice only) | Microsoft; Canonical, [learn.microsoft.com/windows/wsl](https://learn.microsoft.com/windows/wsl/) | Proprietary (Windows, WSL); Ubuntu's packages under their own licences | Part of your Windows install; `wsl --install` fetches the Ubuntu image |
| NVIDIA graphics driver (optional, for the GPU) | NVIDIA, [nvidia.com/drivers](https://www.nvidia.com/drivers) | NVIDIA proprietary | You install it |
| Wear OS and Google Play services on your watch and phone | Google | Proprietary | Already on your devices |

## Not included

- The word "Claude" is a trademark of Anthropic. Cuff Code is not affiliated with Anthropic
  ([README](README.md)).
- Hugging Face, GitHub, PyPI, Maven Central and Google's Maven repository are services you connect to
  under their own terms when you download the above.
