#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Bundle complete corresponding upstream and adaptation source for deployment."""
import argparse
from pathlib import Path
import subprocess
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
COMMIT = "6a3698f779072b7ee945fc19b1e21531db5517df"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--upstream", type=Path, required=True, help="Clean Epsilon checkout at epsilon-prism-v760")
    args = parser.parse_args()
    git = ["git", "-C", str(args.upstream)]
    head = subprocess.check_output(git + ["rev-parse", "HEAD"], text=True).strip()
    if head != COMMIT or subprocess.check_output(git + ["status", "--porcelain"]):
        raise ValueError("Expected a clean pinned Epsilon checkout")
    output = REPO / "public/ai/prism-v760/encoder-source.zip"
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        files = subprocess.check_output(git + ["ls-files", "-z"]).decode().split("\0")
        for name in filter(None, files):
            archive.write(args.upstream / name, "Epsilon/" + name)
        for file in HERE.rglob("*"):
            relative = file.relative_to(HERE)
            if file.is_file() and not any(part in {"target", ".cache", "__pycache__"} for part in relative.parts) and file.suffix != ".jar":
                archive.write(file, "playweft/build/prism/" + str(relative))
        for name in ["src/runtime/prism-inputs.js", "src/runtime/prism-webgpu.js", "src/runtime/prism-binary.js", "src/runtime/prism/gpu-network.js", "src/runtime/prism/gpu-kernels.js", "src/offline/prism-resource-cache.js", "THIRD_PARTY.md"]:
            archive.write(REPO / name, "playweft/" + name)
    print(output)


if __name__ == "__main__":
    main()
