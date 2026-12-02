"""Apply the dotfiles' footer settings with Codex's own config writer."""

import asyncio
from contextlib import suppress
import json
from pathlib import Path
import sys

SERVER = "godaddy_usage_statusline"


async def configure(provider):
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
        values = {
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
            raise RuntimeError("Another Codex config layer overrides the status line settings")

    try:
        await asyncio.wait_for(apply_settings(), timeout=20)
    finally:
        with suppress(ProcessLookupError):
            if process.returncode is None:
                process.terminate()
        await process.wait()


if __name__ == "__main__":
    try:
        asyncio.run(configure(Path(sys.argv[1]).resolve(strict=True)))
    except asyncio.TimeoutError:
        sys.exit("Could not install the Codex usage status line: app-server timed out")
    except (OSError, RuntimeError) as error:
        sys.exit(f"Could not install the Codex usage status line: {error}")
