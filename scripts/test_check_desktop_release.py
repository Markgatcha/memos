import unittest

from check_desktop_release import validate_version


class DesktopVersionTest(unittest.TestCase):
    def test_refuses_reuse_and_downgrades(self):
        self.assertTrue(validate_version("0.0.1", "desktop-v0.0.1", "0.1.0"))
        self.assertTrue(validate_version("0.1.0", "desktop-v0.1.0", "0.1.0"))

    def test_only_exact_desktop_tags(self):
        for tag in ("v0.1.1", "desktop-v0.1.0", "desktop-v0.1.1-rc"):
            self.assertTrue(validate_version("0.1.1", tag, None))

    def test_numeric_order_and_no_tag_rehearsal(self):
        self.assertEqual(validate_version("0.1.10", "desktop-v0.1.10", "0.1.9"), [])
        self.assertEqual(validate_version("0.0.1", None, None), [])

    def test_msi_limits(self):
        for version in ("01.0.0", "1.256.0", "2.0.65536", "1.0", "1.0.x"):
            self.assertTrue(validate_version(version, None, None))
