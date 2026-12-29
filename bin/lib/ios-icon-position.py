#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pymobiledevice3==11.84.0"]
# [tool.uv]
# exclude-newer = "2026-12-27T00:00:00Z"
# ///
"""Keeps an app's place on the iPhone's Home Screen when another app replaces it.

usage: ios-icon-position.py save <device udid> <bundle id> <file>
       ios-icon-position.py restore <device udid> <bundle id> <file>

`save` writes the Home Screen layout to the file, before the app is removed. If
the app isn't on the Home Screen, a file from an earlier run stays, so the place
survives a failed install. `restore` moves the new app next to the icon that was
beside the saved one, and leaves every other icon where it is now. It uses the
file once and renames it to <file>.last.

iOS has no call to move one icon, only to read and write the whole layout. The
layout doesn't include the blank gaps left between icons, so a write may close
them. It doesn't include the apps that are only in the App Library either, and
iOS puts those on the Home Screen unless the write says to ignore them.
"""

import asyncio
import os
import plistlib
import sys

RETRY_DELAY = float(os.environ.get("ICON_POSITION_RETRY_DELAY", "2"))


class CantPlace(Exception):
    pass


def icon_id(icon):
    """An app's bundle ID, a widget's ID, or a folder's name and contents."""
    if not isinstance(icon, dict):
        return icon
    if icon.get("listType") == "folder":
        apps = [icon_id(app) for page in icon["iconLists"] for app in page]
        return f"folder {icon.get('displayName')}: {apps}"
    return icon.get("displayIdentifier")


def icon_lists(layout):
    """The Dock, each page, and each page of the folders in them."""
    for page in layout:
        yield page
        for icon in page:
            if isinstance(icon, dict) and icon.get("listType") == "folder":
                yield from icon["iconLists"]


def find(layout, app):
    for icons in icon_lists(layout):
        for index, icon in enumerate(icons):
            if icon_id(icon) == app:
                return icons, index
    return None


def outline(layout):
    """The layout as IDs only, to compare two of them. iOS drops empty pages."""
    return [[icon_id(icon) for icon in icons] for icons in icon_lists(layout) if icons]


def place(layout, app, saved_layout, saved_app):
    """Moves app, in layout, to where saved_app is in saved_layout."""
    icons, index = find(saved_layout, saved_app)
    before = icon_id(icons[index - 1]) if index > 0 else None
    after = icon_id(icons[index + 1]) if index + 1 < len(icons) else None

    icons, index = find(layout, app)
    icon = icons.pop(index)
    for neighbor, offset in ((before, 1), (after, 0)):
        found = neighbor and find(layout, neighbor)
        if found:
            icons, index = found
            icons.insert(index + offset, icon)
            return
    raise CantPlace("the icons that were next to it aren't on the Home Screen")


def to_write(layout, installed):
    """The layout in the form that iOS keeps on disk, the one with a list of the
    apps that stay in the App Library."""
    shown = {icon_id(icon) for icons in icon_lists(layout) for icon in icons}
    return {
        "buttonBar": layout[0],
        "iconLists": layout[1:],
        "ignored": sorted(set(installed) - shown),
    }


async def until(check, attempts=5):
    """The result of check once it's truthy, or None."""
    for attempt in range(attempts):
        if attempt:
            await asyncio.sleep(RETRY_DELAY)
        if result := await check():
            return result
    return None


async def save(springboard, _, app, file):
    layout = await springboard.get_icon_state()
    if not find(layout, app):
        print(f"{app} isn't on the Home Screen: no place to save.")
        return
    with open(f"{file}.new", "wb") as out:
        plistlib.dump({"app": app, "layout": layout}, out)
    os.replace(f"{file}.new", file)
    print(f"Saved the place of {app}.")


async def restore(springboard, installation, app, saved):
    async def layout_with_app():
        layout = await springboard.get_icon_state()
        return layout if find(layout, app) else None

    # A new app takes a moment to show up.
    layout = await until(layout_with_app)
    if not layout:
        raise CantPlace(f"{app} isn't on the Home Screen")
    current = outline(layout)
    place(layout, app, saved["layout"], saved["app"])
    wanted = outline(layout)
    if wanted == current:
        print(f"{app} is already in its place.")
        return
    installed = await installation.get_apps()
    await springboard.set_icon_state(to_write(layout, installed))

    async def applied():
        return outline(await springboard.get_icon_state()) == wanted

    if not await until(applied):
        raise CantPlace("the iPhone didn't apply the new layout as sent")
    print(f"Moved {app} to the place of {saved['app']}.")


async def with_springboard(udid, action, attempts=3):
    from pymobiledevice3.remote.native_tunnel import NativeRemotedTunnel
    from pymobiledevice3.services.installation_proxy import InstallationProxyService
    from pymobiledevice3.services.springboard import SpringBoardServicesService

    # Uses the connection macOS already has with the iPhone, by cable or Wi-Fi.
    # It sometimes fails, so it's tried again.
    for attempt in range(1, attempts + 1):
        try:
            async with NativeRemotedTunnel(serial=udid) as rsd:
                async with (
                    SpringBoardServicesService(lockdown=rsd) as springboard,
                    InstallationProxyService(lockdown=rsd) as installation,
                ):
                    return await action(springboard, installation)
        except CantPlace:
            raise
        except Exception as error:
            print(f"Attempt {attempt}: {error!r}", file=sys.stderr)
            if attempt == attempts:
                raise CantPlace("the connection with the iPhone failed") from error
            await asyncio.sleep(RETRY_DELAY)


def main(args):
    if len(args) != 4 or args[0] not in ("save", "restore"):
        print(__doc__, file=sys.stderr)
        return 2
    command, udid, app, file = args
    try:
        if command == "save":
            asyncio.run(with_springboard(udid, lambda *phone: save(*phone, app, file)))
            return 0
        if not os.path.exists(file):
            print("No saved place.")
            return 0
        os.replace(file, f"{file}.last")
        with open(f"{file}.last", "rb") as source:
            saved = plistlib.load(source)
        asyncio.run(with_springboard(udid, lambda *phone: restore(*phone, app, saved)))
        return 0
    except CantPlace as error:
        print(f"Couldn't {command} the place of {app}: {error}.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
