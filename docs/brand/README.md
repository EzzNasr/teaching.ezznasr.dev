# Handasa · هندسة brand

Chosen by the owner on 2026-11-24 (Telegram). The sheets here are the record of that choice:

| File | What |
|---|---|
| `1-logo-concepts.png` | the three first ideas: A compass, B construction H, **C Arabic «هـ» (chosen)** |
| `2-colour-themes.png` | three palettes, light and dark: **1 Blueprint (chosen)**, 2 Drafting, 3 Teal ink |
| `3-logo-refinements.png` | hand-drawn redraws of C; the owner kept the real letter instead |
| `4-final-logo.png` | the final logo at every size, light and dark, plus the Android round icon |

## Where the files live

| Path | What |
|---|---|
| `assets/brand/handasa-mark.svg` | the logo (navy tile, white «هـ», amber arc) — source of truth |
| `assets/brand/handasa-mark-dark.svg` | dark mode: white tile, navy letter, amber arc (owner's pick D2; brand.css swaps it in) |
| `assets/brand/handasa-maskable.svg` | full-bleed square for Android |
| `assets/brand/handasa-glyph.svg` | the bare letter + arc in currentColor |
| `assets/brand.css` | header lockup, footer credit, WhatsApp float, logo redraw, `--brand-*` / `--logo-*` tokens |
| `assets/brand.js` | swaps the logo `<img>` for inline SVG so it redraws on hover (stamped on every page) |
| `icons/` | favicon .ico/.svg, 16/32/180/192/512 PNGs, maskable, `og-handasa.png` share card, `site.webmanifest` |
| `tools/brand/build_brand.py` | redraws everything in `icons/` from the SVGs |
| `tools/brand/apply_brand.py` | the one-off page swap (idempotent) |
| `tools/brand/source/` | how the «هـ» outline was taken from the Cairo font, and the script that draws the SVGs |
| `tools/seo/seo_config.json` | name, short name, aliases, author «Eng. EzzNasr», theme colour, share image |

Colours: navy `#0e2240`, blue `#2563eb` (the site accent family), sky `#5fb6ff`, amber `#f2a93b`.
Fonts: Manrope (Latin) and Cairo (Arabic), both already loaded by the pages.

## English first (owner's rule, Dec 2026)

On every subject and grade page, a heading is **English first and big, Arabic second and small**:
«Chapter 2» then «الفصل الثاني», «Introduction» then «مقدمة», «Baccalaureate» then «البكالوريا».
The Quiz Maker writes chapter headings this way (`_chapter_heading` in `tools/quiz-maker-v2/modules/common.py`);
`assets/grade.css` styles `.chapter-head > span` big and `i[lang="ar"]` as a small pill. New pages follow the same order.
