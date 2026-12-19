"""Merge a repo config into the installed copy, keeping this machine's changes.

Usage: merge_config.py <repo> <installed> <baseline> <output>

<baseline> is the repo version from the last install. A value the installed
copy still has as it was then follows the repo; a value changed on the machine
is kept, even if the repo changed it too. In lists, items added or removed on
the machine stay added or removed. Without a baseline, every value that
differs from the repo counts as a local change. JSON (comments allowed) and
TOML; TOML needs tomlkit.

The repo file may hold only some keys, so apps can keep their own in the same
file. Changes go into the installed file, keeping its key order (and its
comments in TOML). A result equal to the repo or installed file is that file as is.
"""

import json
from pathlib import Path
import sys

MISSING = object()


def merge(base, local, repo):
    if local == base:
        return repo
    if repo == base:
        return local
    if isinstance(local, dict) and isinstance(repo, dict):
        base = base if isinstance(base, dict) else {}
        merged = {}
        for key in [*local, *(key for key in repo if key not in local)]:
            value = merge(base.get(key, MISSING), local.get(key, MISSING), repo.get(key, MISSING))
            if value is not MISSING:
                merged[key] = value
        return merged
    if isinstance(local, list) and isinstance(repo, list):
        base = base if isinstance(base, list) else []
        removed = [item for item in base if item not in local]
        added = [item for item in local if item not in base and item not in repo]
        return [item for item in repo if item not in removed] + added
    return local


def strip_jsonc(text):
    """Drops comments and trailing commas, so json can read VS Code style files."""
    out, i = [], 0
    while i < len(text):
        char = text[i]
        if char == '"':
            end = i + 1
            while text[end] != '"':
                end += 2 if text[end] == "\\" else 1
            out.append(text[i : end + 1])
            i = end + 1
        elif text.startswith("//", i):
            end = text.find("\n", i)
            i = len(text) if end < 0 else end
        elif text.startswith("/*", i):
            i = text.index("*/", i) + 2
        elif char == "," and text[i + 1 :].lstrip()[:1] in ("}", "]"):
            i += 1
        else:
            out.append(char)
            i += 1
    return "".join(out)


def parse(path, text):
    if path.suffix == ".toml":
        import tomlkit

        return tomlkit.parse(text).unwrap()
    return json.loads(strip_jsonc(text)) if text.strip() else {}


def apply_toml(table, values):
    """Edits a TOML document in place, so its comments and layout stay."""
    for key in [key for key in table if key not in values]:
        del table[key]
    for key, value in values.items():
        # tomlkit hands booleans back as plain bools, without unwrap.
        current = table[key].unwrap() if hasattr(table.get(key), "unwrap") else table.get(key, MISSING)
        if isinstance(value, dict) and isinstance(current, dict):
            apply_toml(table[key], value)
        elif current != value:
            table[key] = value


def render(path, installed_text, merged):
    if path.suffix == ".toml":
        import tomlkit

        document = tomlkit.parse(installed_text)
        apply_toml(document, merged)
        return tomlkit.dumps(document)
    return json.dumps(merged, indent=2, ensure_ascii=False) + "\n"


def main(repo_path, installed_path, baseline_path, output_path):
    repo_text = repo_path.read_text()
    output = repo_text
    if installed_path.exists():
        installed_text = installed_path.read_text()
        repo, installed = parse(repo_path, repo_text), parse(installed_path, installed_text)
        base = parse(baseline_path, baseline_path.read_text()) if baseline_path.exists() else MISSING
        merged = merge(base, installed, repo)
        if merged == installed:
            output = installed_text
        elif merged != repo:
            output = render(repo_path, installed_text, merged)
    output_path.write_text(output)


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__.strip().splitlines()[2])
    paths = [Path(arg).expanduser() for arg in sys.argv[1:]]
    try:
        main(*paths)
    except (ValueError, IndexError) as error:
        sys.exit(f"Could not merge {paths[1]}: {error}")
