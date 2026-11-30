# Homebrew formula for the MemOS CLI (`memos`).
#
# Published through the tap Markgatcha/homebrew-memos as Formula/memos.rb:
#   brew install Markgatcha/memos/memos
#
# `url` and `sha256` are rewritten on every release by
# scripts/update-homebrew-formula.mjs (run from .github/workflows/publish.yml),
# which checks the npm tarball against the registry's published integrity
# before hashing it. See packaging/homebrew/README.md.
class Memos < Formula
  desc "Local-first persistent memory layer for AI agents"
  homepage "https://github.com/Markgatcha/memos"
  url "https://registry.npmjs.org/@mem-os/sdk/-/sdk-1.6.27.tgz"
  sha256 "91412977bf9d57f29a594b3a7c8dc6fe8892926abae5a6c323aa584aa5372439"
  license "MIT"

  livecheck do
    url "https://registry.npmjs.org/@mem-os/sdk/latest"
    regex(/["']version["']:\s*["']([^"']+)["']/i)
  end

  depends_on "node"
  # better-sqlite3 is compiled from source (std_npm_args builds natives).
  uses_from_macos "python" => :build

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match "Universal memory layer", shell_output("#{bin}/memos --help")
  end
end
