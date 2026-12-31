# Sparkle's own tools, for the scripts here that source this.

# Downloads Sparkle into a folder and extracts one tool from it, such as
# generate_keys, to <folder>/bin. Fails if the download isn't the expected one,
# because these tools read the key that signs updates.
sparkle_tool() {
  local tool=$1 folder=$2 version=2.10.0
  local sha256=c2bf58aa8387266ac179357b1415d6f2635f044da8be41042af32425dae6da0c
  curl -fsSL -o "$folder/sparkle.tar.xz" \
    "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz" || return 1
  print -- "$sha256  $folder/sparkle.tar.xz" | shasum -a 256 -c - >/dev/null || return 1
  tar -xf "$folder/sparkle.tar.xz" -C "$folder" "./bin/$tool"
}
