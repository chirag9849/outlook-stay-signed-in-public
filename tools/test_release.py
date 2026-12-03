"""Release checks: the extension folder loads, the versions people see agree, and the
README's links work. Needs only Python. Runs in CI and on any computer."""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.m = json.loads(read("extension", "manifest.json"))

    def test_every_file_the_manifest_names_exists(self):
        m = self.m
        names = [m["background"]["service_worker"], m["options_ui"]["page"], *m["icons"].values()]
        for cs in m["content_scripts"]:
            names += cs["js"]
        for name in names:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, "extension", name)), name)

    def test_version_is_in_the_newest_changelog_entry(self):
        newest = read("CHANGELOG.md").split("\n## ")[1]
        self.assertRegex(newest, r"\b%s\b" % re.escape(self.m["version"]),
                         "bump CHANGELOG.md when the extension version changes")

    def test_runs_only_on_microsoft_sign_in_and_outlook(self):
        allowed = re.compile(r"^https://(login\.(microsoftonline|microsoft|live)\.com|"
                             r"outlook\.(cloud\.microsoft|office\.com|office365\.com|live\.com))/\*$")
        hosts = list(self.m["host_permissions"])
        for cs in self.m["content_scripts"]:
            hosts += cs["matches"]
        for h in hosts:
            self.assertRegex(h, allowed)
        self.assertEqual(sorted(self.m["permissions"]), ["storage", "tabs"])


class LinkTests(unittest.TestCase):
    def test_relative_links_in_the_readmes_exist(self):
        for doc in ("README.md", os.path.join("extension", "README.md"), os.path.join("tests", "e2e", "README.md")):
            path = os.path.join(ROOT, doc)
            if not os.path.isfile(path):
                continue
            for target in re.findall(r"\]\(([^)#\s]+)", read(doc)):
                if re.match(r"^[a-z]+:", target):
                    continue  # a web address
                full = os.path.normpath(os.path.join(os.path.dirname(path), target))
                self.assertTrue(os.path.exists(full), "%s links to missing %s" % (doc, target))

    def test_extension_readme_works_inside_the_release_zip(self):
        # The release zip holds only the extension folder, so links out of it must be web links.
        for target in re.findall(r"\]\(([^)\s]+)", read("extension", "README.md")):
            self.assertTrue(target.startswith("https://"), target)


class WorkflowTests(unittest.TestCase):
    def test_every_job_skips_the_private_repo(self):
        # The private repo's Actions minutes are almost used up: no job may run there.
        wf_dir = os.path.join(ROOT, ".github", "workflows")
        if not os.path.isdir(wf_dir):
            return
        for name in os.listdir(wf_dir):
            text = read(".github", "workflows", name)
            jobs = re.split(r"\n  (?=[A-Za-z0-9_-]+:\n)", text.split("\njobs:\n", 1)[1])
            self.assertTrue(jobs, name)
            for job in jobs:
                self.assertIn("if: ${{ github.event.repository.private == false }}", job,
                              "%s: job %s may run in the private repo" % (name, job.split(":")[0].strip()))


if __name__ == "__main__":
    unittest.main()
