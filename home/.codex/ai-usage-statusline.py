"""Render the Codex context and AI budgets as a local MCP status line."""

from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time

URI = "ui://ai-usage-statusline/footer"
STATE_KEY = "com.openai/codex-statusline-state"
TOOL = {
    "name": "statusline",
    "title": "AI usage",
    "description": "Show the current Codex context and GoCode and Grok Build budgets.",
    "inputSchema": {"type": "object", "properties": {}},
    "_meta": {
        "openai/ui": {"entrypoints": [{"type": "statusline", "resourceUri": URI}]}
    },
}
PROVIDERS = (
    ("GoCode", "gocode", ("-f",), 20),
    ("Grok Build", "cursor", (), 12),
)
QUERY = Path.home() / ".local/bin/ai-budget"
# The query's exit code for a provider without credentials, which is hidden.
NOT_SET_UP = 78
REFRESH_SECONDS = 60
NOT_SET_UP_REFRESH_SECONDS = 30 * 60
# Budget colors from Herdr's Graphite theme.
HERDR_COLORS = {
    "dim": "#696a6d",
    "foreground": "#eeeeef",
    "done": "#76a8ff",
    "working": "#e5c07b",
    "blocked": "#f0705f",
}


def query_budget(provider, shell_options, timeout):
    env = os.environ.copy()
    env["PATH"] = f"{env.get('PATH') or os.defpath}:/opt/homebrew/bin:/usr/local/bin"
    try:
        result = subprocess.run(
            ["/bin/zsh", *shell_options, str(QUERY), provider],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=timeout,
        )
        budget = json.loads(result.stdout)
        spend, limit = budget["spend"], budget["max_budget"]
        if not math.isfinite(spend) or (limit is not None and not math.isfinite(limit)):
            return None
        return spend, limit
    except subprocess.CalledProcessError as error:
        return NOT_SET_UP if error.returncode == NOT_SET_UP else None
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, KeyError):
        return None


class Budgets:
    def __init__(self, executor):
        self.executor = executor
        self.refresh_at = {}
        self.pending = {}
        self.values = {}

    def read(self):
        now = time.monotonic()
        for name, request in list(self.pending.items()):
            if request.done():
                value = self.values[name] = request.result()
                del self.pending[name]
                if value == NOT_SET_UP:
                    self.refresh_at[name] = now + NOT_SET_UP_REFRESH_SECONDS

        for name, provider, options, timeout in PROVIDERS:
            if name not in self.pending and now >= self.refresh_at.get(name, 0):
                self.refresh_at[name] = now + REFRESH_SECONDS
                self.pending[name] = self.executor.submit(
                    query_budget, provider, options, timeout
                )
        return self.values


def git_branch(cwd):
    try:
        result = subprocess.run(
            ["git", "-C", cwd, "symbolic-ref", "--quiet", "--short", "HEAD"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            encoding="utf-8",
            errors="replace",
            check=True,
            timeout=0.2,
        )
        return result.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def text(value, color):
    return {"type": "text", "props": {"color": color}, "children": [value]}


def percent_color(percent):
    if percent >= 90:
        return HERDR_COLORS["blocked"]
    if percent >= 70:
        return HERDR_COLORS["working"]
    return HERDR_COLORS["done"]


def time_left(resets_at):
    seconds = int(resets_at - time.time())
    if seconds <= 0:
        return None
    days, hours, minutes = seconds // 86400, seconds % 86400 // 3600, seconds % 3600 // 60
    if days:
        return f"{days}d{hours}h"
    return f"{hours}h{minutes}m" if hours else f"{minutes}m"


# Plan limits, e.g. "5h:34% (2h10m) · wk:12% (3d4h)", like the Claude Code status line.
def limit_labels(account):
    snapshots = account.get("rate_limits") or []
    snapshot = next((s for s in snapshots if s.get("limit_id") == "codex"), None)
    snapshot = snapshot or (snapshots[0] if snapshots else {})
    labels = []
    for window in (snapshot.get("primary_limit"), snapshot.get("secondary_limit")):
        if not window:
            continue
        minutes = window.get("window_minutes")
        name = {300: "5h", 10080: "wk"}.get(minutes) or f"{round((minutes or 0) / 60)}h"
        percent = math.floor(window["used_percent"] + 0.5)
        value = f":{percent}%"
        if window.get("resets_at") and (left := time_left(window["resets_at"])):
            value += f" ({left})"
        labels.append({
            "type": "text",
            "children": [text(name, HERDR_COLORS["foreground"]), text(value, percent_color(percent))],
        })
    return labels


def budget_label(name, values):
    dim = HERDR_COLORS["dim"]
    if name not in values:
        return text(f"{name} checking…", dim)
    if values[name] is None:
        return text(f"{name} unavailable", dim)

    spend, limit = values[name]
    amount = f"{spend:.2f}".rstrip("0").rstrip(".")
    percent = math.floor(spend / limit * 100 + 0.5) if limit and limit > 0 else None
    if percent is None:
        percentage, color = "—", dim
    else:
        percentage, color = f"{percent}%", percent_color(percent)
    return {
        "type": "text",
        "children": [
            text(f"{name} ", dim),
            {
                "type": "bold",
                "children": [
                    text(f"${amount}", HERDR_COLORS["foreground"]),
                    text(":", dim),
                    text(percentage, color),
                ],
            },
        ],
    }


def context_window(size):
    for scale, suffix in ((1_000_000, "M"), (1_000, "K")):
        if size >= scale:
            compact = f"{size / scale:.1f}".removesuffix(".0")
            return f"{compact}{suffix} window"
    return f"{size} window"


def footer(state, budgets):
    thread = state.get("thread", {})
    model = thread.get("model", {})
    cwd = thread.get("workspace", {}).get("cwd")
    context = thread.get("usage", {}).get("context", {})
    model_label = model.get("display_name") or "Codex"
    if effort := model.get("reasoning_level"):
        model_label += f" {effort}"

    first = [text(model_label, "status-model")]
    if cwd:
        home = str(Path.home())
        display_path = cwd
        if cwd == home or cwd.startswith(home + "/"):
            display_path = "~" + cwd[len(home):]
        first.append(text(display_path, "status-path"))
        if branch := git_branch(cwd):
            first.append(text(branch, "status-branch"))
    if (used := context.get("used_percentage")) is not None:
        first.append(text(f"Context {used}% used", "status-usage"))
    if (size := context.get("context_window_size")) is not None:
        first.append(text(context_window(size), "status-usage"))

    limits = limit_labels(state.get("account", {}))
    budget_row = [
        budget_label(name, budgets)
        for name, *_ in PROVIDERS
        if budgets.get(name) != NOT_SET_UP
    ]
    children = []
    rows = ((first, " · "), (limits, " · "), (budget_row, text(" • ", HERDR_COLORS["dim"])))
    for row, separator in rows:
        if not row:
            continue
        if children:
            children.append("\n")
        for index, item in enumerate(row):
            if index:
                children.append(separator)
            children.append(item)
    return {"type": "text", "children": children}


def respond(method, params, budgets):
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "ai-usage-statusline", "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call" and params.get("name") == TOOL["name"]:
        return {"content": [{"type": "text", "text": f"The status line resource is {URI}."}]}
    if method == "resources/list":
        return {"resources": [{"name": "footer", "uri": URI, "mimeType": "application/json"}]}
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read" and params.get("uri") == URI:
        state = params.get("_meta", {}).get(STATE_KEY, {})
        return {
            "contents": [{
                "uri": URI,
                "mimeType": "application/json",
                "text": json.dumps(footer(state, budgets.read()), ensure_ascii=False),
            }]
        }
    raise KeyError(method)


def main():
    with ThreadPoolExecutor(max_workers=len(PROVIDERS)) as executor:
        budgets = Budgets(executor)
        for line in sys.stdin.buffer:
            reply = {"jsonrpc": "2.0", "id": None}
            try:
                request = json.loads(line)
                if not isinstance(request, dict) or not isinstance(request.get("method"), str):
                    reply["error"] = {"code": -32600, "message": "Invalid request"}
                elif "id" not in request:
                    continue
                else:
                    reply["id"] = request["id"]
                    reply["result"] = respond(request["method"], request.get("params", {}), budgets)
            except json.JSONDecodeError:
                reply["error"] = {"code": -32700, "message": "Parse error"}
            except KeyError:
                reply["error"] = {"code": -32601, "message": "Method not found"}
            except (TypeError, ValueError, AttributeError):
                reply["error"] = {"code": -32602, "message": "Invalid parameters"}
            print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
