# ContextCore layout and motion

**Goal:** Use the space on wide displays without stretching article lines or
making the site depend on motion to explain a feature.

**Architecture:** Share a fluid frame between the navigation, page sections
and footer. Keep long-form reading measures independent of the frame. Use
the two recorded Recall Lab states to drive a small SVG with CSS transitions.

**Tech stack:** Next.js static export, Tailwind, CSS, inline SVG, Playwright.

## Checks

- Measure at 390, 820, 1024, 1280, 1440 and 1920 pixels before changing widths.
  The original left inset at 1920 was 408 pixels. The homepage requested
  152,060 font bytes and 474,485 JS bytes on the local static server.
- Verify that both notes, the prompt count and the mute button agree when
  toggled repeatedly, with and without motion. Check focus and menu dismissal.
- Build and type-check. Check the static pages for overflow at standard and
  enlarged text sizes, failed requests and unexpected external resources.
- Compare heading and frame geometry, layout shifts and initial page resources
  using the same browser and local static server. Do not deploy.
