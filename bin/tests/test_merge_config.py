import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[1]))
from merge_config import MISSING, main, merge, strip_jsonc  # noqa: E402


class MergeTest(unittest.TestCase):
    def test_untouched_values_follow_the_repo(self):
        self.assertEqual(merge({"a": 1}, {"a": 1}, {"a": 2}), {"a": 2})

    def test_local_changes_win(self):
        self.assertEqual(merge({"a": 1, "b": 1}, {"a": 5, "b": 1}, {"a": 2, "b": 2}), {"a": 5, "b": 2})

    def test_keys_only_on_the_machine_are_kept(self):
        self.assertEqual(merge({"a": 1}, {"a": 1, "local": True}, {"a": 1}), {"a": 1, "local": True})

    def test_keys_removed_from_the_repo_are_removed(self):
        self.assertEqual(merge({"a": 1, "old": 1}, {"a": 1, "old": 1}, {"a": 1}), {"a": 1})

    def test_keys_deleted_on_the_machine_stay_deleted(self):
        self.assertEqual(merge({"a": 1, "b": 1}, {"a": 1}, {"a": 1, "b": 1}), {"a": 1})

    def test_nested_tables_merge_key_by_key(self):
        base = {"ui": {"font": 14, "zoom": 1}}
        local = {"ui": {"font": 16, "zoom": 1}}
        repo = {"ui": {"font": 14, "zoom": 2}}
        self.assertEqual(merge(base, local, repo), {"ui": {"font": 16, "zoom": 2}})

    def test_list_items_added_or_removed_on_both_sides(self):
        base = ["ls", "cat", "rm"]
        local = ["ls", "cat", "git"]
        repo = ["ls", "rm", "jq"]
        self.assertEqual(merge(base, local, repo), ["ls", "jq", "git"])

    def test_without_baseline_local_differences_win(self):
        self.assertEqual(merge(MISSING, {"a": 5, "b": 1}, {"a": 2, "c": 3}), {"a": 5, "b": 1, "c": 3})


class FilesTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())

    def run_merge(self, name, repo, installed, baseline=None):
        paths = {kind: self.folder / kind / name for kind in ("repo", "installed", "baseline", "out")}
        for path in paths.values():
            path.parent.mkdir(exist_ok=True)
        paths["repo"].write_text(repo)
        paths["installed"].write_text(installed)
        if baseline is not None:
            paths["baseline"].write_text(baseline)
        main(paths["repo"], paths["installed"], paths["baseline"], paths["out"])
        return paths["out"].read_text()

    def test_jsonc_comments_and_trailing_commas(self):
        text = '{\n  // note\n  "url": "http://x", /* block */\n  "list": [1, 2,],\n}'
        self.assertEqual(json.loads(strip_jsonc(text)), {"url": "http://x", "list": [1, 2]})

    def test_repo_text_is_kept_when_nothing_changed_locally(self):
        repo = '{\n  // comment\n  "a": 2\n}\n'
        self.assertEqual(self.run_merge("s.json", repo, '{"a": 1}', '{"a": 1}'), repo)

    def test_installed_text_is_kept_when_the_merge_changes_nothing(self):
        installed = '{"a":5}'
        self.assertEqual(self.run_merge("s.json", '{"a": 2}', installed, '{"a": 2}'), installed)

    def test_toml_edits_keep_the_installed_layout(self):
        installed = '# mine\n[app]\ntoken = "x"\n\n[ui]\nfont = 16 # size\nzoom = 1\ndark = true\n'
        repo, base = "[ui]\nzoom = 2\ndark = false\n", "[ui]\nzoom = 1\ndark = true\n"
        merged = self.run_merge("c.toml", repo, installed, base)
        self.assertEqual(merged, installed.replace("zoom = 1", "zoom = 2").replace("true", "false"))

    def test_json_keeps_the_installed_key_order(self):
        merged = self.run_merge("s.json", '{"a": 2, "b": 1}', '{"z": 0, "b": 1, "a": 1}', '{"a": 1, "b": 1}')
        self.assertEqual(list(json.loads(merged)), ["z", "b", "a"])


if __name__ == "__main__":
    unittest.main()
