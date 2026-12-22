"""Check a desktop candidate without changing any tags or release assets."""

import argparse
import plistlib
import re
import tomllib
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "apps/desktop-gpui"


def version_tuple(value: str) -> tuple[int, ...]:
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", value):
        raise ValueError(f"Expected a canonical X.Y.Z version: {value!r}")
    result = tuple(map(int, value.split(".")))
    if any(part > limit for part, limit in zip(result, (255, 255, 65535), strict=True)):
        raise ValueError(f"Version exceeds Windows Installer limits: {value}")
    return result


def validate_version(crate: str, tag: str | None, highest: str | None) -> list[str]:
    errors = []
    try:
        version = version_tuple(crate)
        if tag and tag != f"desktop-v{crate}":
            errors.append(f"Tag must be desktop-v{crate}")
        if highest and version <= version_tuple(highest):
            errors.append(f"{crate} must be newer than the distributed version {highest}")
    except ValueError as exc:
        errors.append(str(exc))
    return errors


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag")
    parser.add_argument("--highest", help="Highest previously distributed desktop version")
    args = parser.parse_args()
    crate = tomllib.loads((APP / "Cargo.toml").read_text(encoding="utf-8"))["package"]["version"]
    errors = validate_version(crate, args.tag, args.highest)
    with (APP / "packaging/macos/Info.plist").open("rb") as source:
        if plistlib.load(source)["CFBundleShortVersionString"] != crate:
            errors.append("macOS short version differs from Cargo.toml")
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"Desktop {crate}: version checks passed ({args.tag or 'rehearsal'})")


if __name__ == "__main__":
    main()
