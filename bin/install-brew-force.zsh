#!/bin/zsh
# alfred-title: Install Homebrew packages and remove unlisted ones
# alfred-subtitle: Install or upgrade Brewfile packages, then uninstall unlisted ones

exec "${0:A:h}/install-brew.zsh" --cleanup
