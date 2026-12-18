"""Apply the dotfiles' Codex settings with Codex's own config writer.

Each setting is written on its own, so keys the dotfiles don't set are kept.
"""

import asyncio
from contextlib import suppress
import json
from pathlib import Path
import sys
import tomllib

SERVER = "ai_usage_statusline"


def leaves(table, prefix=""):
    for key, value in table.items():
        if isinstance(value, dict):
            yield from leaves(value, f"{prefix}{key}.")
        else:
            yield f"{prefix}{key}", value


async def configure(settings, provider):
    process = await asyncio.create_subprocess_exec(
        "codex", "app-server", "--stdio",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
    )

    async def request(method, params=None, request_id=None):
        message = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            message["params"] = params
        if request_id is not None:
            message["id"] = request_id
        process.stdin.write((json.dumps(message) + "\n").encode())
        await process.stdin.drain()
        if request_id is None:
            return
        while line := await process.stdout.readline():
            reply = json.loads(line)
            if reply.get("id") == request_id:
                if "error" in reply:
                    raise RuntimeError(reply["error"]["message"])
                return reply["result"]
        raise RuntimeError("Codex app-server exited before replying")

    async def apply_settings():
        await request("initialize", {"clientInfo": {"name": "dotfiles", "version": "1.0"}}, 0)
        await request("initialized")
        values = dict(leaves(tomllib.loads(settings.read_text())))
        roots = "sandbox_workspace_write.writable_roots"
        if roots in values:
            values[roots] = [str(Path(root).expanduser()) for root in values[roots]]
        values |= {
            f"mcp_servers.{SERVER}": {
                "command": "python3",
                "args": ["-u", str(provider)],
                "env_vars": ["GOCODE_API_KEY", "GOCODE_BASE_URL", "CURSOR_TEAM_ID", "CURSOR_SESSION"],
            },
            "features.tui_extensions_statusline": True,
            "tui.status_line_provider": {"server": SERVER, "tool": "statusline"},
        }
        edits = [
            {"keyPath": key, "value": value, "mergeStrategy": "replace"}
            for key, value in values.items()
        ]
        result = await request("config/batchWrite", {"edits": edits}, 1)
        if result.get("overriddenMetadata"):
            raise RuntimeError("Another Codex config layer overrides these settings")

    try:
        await asyncio.wait_for(apply_settings(), timeout=20)
    finally:
        with suppress(ProcessLookupError):
            if process.returncode is None:
                process.terminate()
        await process.wait()


if __name__ == "__main__":
    try:
        settings, provider = (Path(arg).resolve(strict=True) for arg in sys.argv[1:3])
        asyncio.run(configure(settings, provider))
    except asyncio.TimeoutError:
        sys.exit("Could not apply the Codex settings: app-server timed out")
    except (OSError, RuntimeError, tomllib.TOMLDecodeError) as error:
        sys.exit(f"Could not apply the Codex settings: {error}")
