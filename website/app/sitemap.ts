import type { MetadataRoute } from "next";
import { docs } from "@/lib/docs";
import { posts } from "@/lib/posts";

// Required for `output: "export"` — metadata routes are dynamic by default.
export const dynamic = "force-static";

const BASE = "https://context-core.dev";

const pages = [
  "",
  "memos",
  "desktop",
  "umt",
  "guardian",
  "playground",
  "playground/memory",
  "docs",
  "docs/architecture",
  "docs/install",
  "benchmarks",
  "blogs",
  ...posts
    .filter((post) => post.internal && post.href.startsWith("/blogs/"))
    .map((post) => post.href.slice(1)),
  "changelog",
  "privacy",
  "terms",
  "security",
  "support",
  "compare/memos-vs-mem0",
  "compare/umt-vs-mcp-get-supergateway",
  ...docs.filter((doc) => doc.slug).map((doc) => `docs/${doc.slug}`),
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [...new Set(pages)].map((slug) => ({
    url: slug ? `${BASE}/${slug}/` : `${BASE}/`,
    lastModified,
    changeFrequency: "weekly",
    priority: slug === "" ? 1 : 0.7,
  }));
}
