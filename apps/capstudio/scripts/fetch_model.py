"""Fetches the on-server speech model into ./models, inside the repo.

The model is large (hundreds of MB, far over GitHub's file limit), so it isn't committed; this
downloads it once, like fetch_fonts.py does for the fonts, and the server loads it from there —
never from the computer's own cache (~/.cache/huggingface).

    python scripts/fetch_model.py              # the model named by WHISPER_MODEL (default large-v3)
    python scripts/fetch_model.py large-v3-turbo

Not needed when captions run on Groq (a GROQ_API_KEY on the server, or a visitor's own key).
"""
from __future__ import annotations

import os
import pathlib
import sys

from huggingface_hub import snapshot_download

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILES = ["config.json", "model.bin", "preprocessor_config.json", "tokenizer.json", "vocabulary.*"]


def main() -> None:
    name = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("WHISPER_MODEL", "large-v3")
    dest = ROOT / "models" / f"faster-whisper-{name}"
    if (dest / "model.bin").is_file():
        print(f"model already in {dest.relative_to(ROOT)}")
        return
    print(f"downloading the {name} speech model into {dest.relative_to(ROOT)} (one time)…")
    snapshot_download(repo_id=f"Systran/faster-whisper-{name}", local_dir=str(dest), allow_patterns=FILES)
    print("done")


if __name__ == "__main__":
    main()
