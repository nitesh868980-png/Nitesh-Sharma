# Nitesh Sharma — Portfolio

Scroll-driven portfolio website built with vanilla HTML, CSS, and JavaScript.

## Features

- **Scroll-Driven Hero Animation**: 100 optimized `1920x1080` portrait frames rendered on a DPR-aware `<canvas>` using a critically damped spring and velocity-gated sub-frame blending.
- **Responsive Layout**: Floating navigation pill, scroll-spy active links, mobile drawer, and smooth anchor scrolling.
- **Portfolio Showcase**: Staggered 2-column grid of 6 reference projects with interactive case-study modals.
- **Contact & Footer**: Clickable email (`nitesh868980@gmail.com`), phone (`9372036411`), inquiry modal, and full editorial footer with back-to-top button.

## Local Preview

Open `index.html` directly in a browser, or run a local server:

```bash
python -m http.server 4173 --bind 127.0.0.1
```

Then visit `http://localhost:4173/`.

## Notes

`scroll-cinematic-frames-4k-24fps.zip` (`33.77 MiB`) contains the 100 unique `3840x2160` (4K) frames as optimized JPEG (quality 88) plus `sequence.json` with the full 120-frame timeline map (**92.8% smaller** than the original `470.35 MiB` lossless PNG archive). Web-ready `1920x1080` frames live in `frames/` alongside `scroll-cinematic-frames-optimized.zip` (`17.16 MiB`).
