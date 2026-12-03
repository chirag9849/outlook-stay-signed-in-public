"""The release zip: extension folder, LICENSE and README, LF line endings, never from the private repo."""
import os
import shutil
import tempfile
import unittest
import zipfile

import build_release_zip as brz


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.src = os.path.join(self.dir, "copy")
        os.makedirs(os.path.join(self.src, "extension"))
        for rel, data in {"LICENSE": b"MIT\r\nProject contributors\r\n",
                          "README.md": b"# Readme\r\n",
                          "CHANGELOG.md": b"# Changelog\n\n## v1.2.3 - 2026-01-01\n- x\n\n## v1.2.2\n",
                          "extension/manifest.json": b"{\r\n}\r\n",
                          "extension/icon16.png": b"\x89PNG\r\n\x1a\n\r\n"}.items():
            with open(os.path.join(self.src, rel), "wb") as f:
                f.write(data)

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_contents_and_line_endings(self):
        path = brz.build(self.src, os.path.join(self.dir, "out"))
        self.assertTrue(path.endswith("outlook-stay-signed-in-extension-v1.2.3.zip"))
        with zipfile.ZipFile(path) as zf:
            self.assertEqual(sorted(zf.namelist()), ["LICENSE", "README.md", "extension/icon16.png",
                                                     "extension/manifest.json"])
            self.assertEqual(zf.read("LICENSE"), b"MIT\nProject contributors\n")
            self.assertEqual(zf.read("extension/manifest.json"), b"{\n}\n")
            self.assertEqual(zf.read("extension/icon16.png"), b"\x89PNG\r\n\x1a\n\r\n")  # binary untouched

    def test_refuses_the_private_repo(self):
        open(os.path.join(self.src, ".publiccheck"), "w").close()
        with self.assertRaises(SystemExit):
            brz.build(self.src, self.dir)

    def test_the_real_extension_folder_packs(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        names = brz.files_to_pack(root)
        self.assertIn("extension/manifest.json", names)
        self.assertIn("LICENSE", names)


if __name__ == "__main__":
    unittest.main()
