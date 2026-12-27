"""Exercise the local kit using only its declared source profile."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]


class KitProfileTests(unittest.TestCase):
    def test_declared_kit_inputs_build_with_complete_license(self):
        profile = json.loads((ROOT / 'scripts/release-inputs.json').read_text())['profiles']['docker-kit']
        with tempfile.TemporaryDirectory() as temporary:
            stage = Path(temporary) / 'source'
            stage.mkdir()
            for name in profile['include']:
                source = ROOT / name
                destination = stage / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                if source.is_dir():
                    shutil.copytree(source, destination)
                else:
                    shutil.copy2(source, destination)
            for name in profile['required']:
                self.assertTrue((stage / name).is_file(), name)
            output = Path(temporary) / 'output'
            result = subprocess.run(
                ['bash', str(stage / 'docker/build-kit.sh'), str(output)],
                env=dict(os.environ, VERSION='test'), capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            with zipfile.ZipFile(output / 'spockify-docker-test.zip') as archive:
                self.assertEqual(archive.read('spockify-docker/LICENSE'), (ROOT / 'LICENSE').read_bytes())
                self.assertIn(b'not a blanket grant', archive.read('spockify-docker/LICENSE-SCOPE.txt'))
                self.assertIn('spockify-docker/scripts/doctor.py', archive.namelist())


if __name__ == '__main__':
    unittest.main()
