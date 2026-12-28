# Copies a staged folder into destination. Files the previous sync with the
# same manifest copied but the folder no longer has are removed, except the
# ones with a baseline: those are merged configs, where apps keep their own
# settings too.
sync_files() {
  local source=$1 destination=$2 manifest=$3 baselines=$4 file entry folder
  local -a files previous
  files=("${(@f)$(cd "$source" && find . -type f -o -type l | sed 's#^\./##' | sort)}")
  [[ -f "$manifest" ]] && previous=("${(@f)$(<"$manifest")}")

  # Goes before the copy: Mac disks ignore case, so removing the old name of a
  # file renamed from Tool to tool afterwards would remove the new file.
  for file in ${previous:|files}; do
    [[ -n "$file" && ( -e "$destination/$file" || -L "$destination/$file" ) ]] || continue
    if [[ -f "$baselines/$file" ]]; then
      print -r -- "  ⚠️  Kept $destination/$file: apps save settings in it too. Delete it if you don't need it"
      continue
    fi
    rm -f "$destination/$file"
    print -r -- "  🗑️  $destination/$file"
    folder="$destination/${file:h}"
    while [[ "$folder" != "$destination" ]] && rmdir "$folder" 2>/dev/null; do
      folder=${folder:h}
    done
  done

  # Lists the files and leaves out their folders, because rsync would also copy
  # folder permissions and open up private ones, such as the home folder.
  print -rl -- "${files[@]}" \
    | rsync -a --no-implied-dirs --files-from=- "$source/" "$destination/" || return 1
  for entry in "$source"/*(DN); do
    print -r -- "  ✅ $destination/${entry:t}"
  done

  mkdir -p "${manifest:h}"
  print -rl -- "${files[@]}" >"$manifest"
}
