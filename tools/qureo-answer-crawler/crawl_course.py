#!/usr/bin/env python3
"""Export text and answer hints already rendered in an authorized QUREO session.

This tool does not determine answers or work around access controls. It can fill exact
user-provided values and optionally advance through enabled lesson controls.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import deque
from pathlib import Path
from urllib.parse import urldefrag, urljoin, urlparse


DEFAULT_URL = "https://me-tp.qureo.education/course/javascript_en"
ANSWER_SELECTORS = (
    "[data-answer]",
    "[data-correct]",
    '[aria-label*="answer" i]',
    '[class*="answer" i]',
    '[class*="solution" i]',
    '[class*="correct" i]',
)


def normalize_url(url: str) -> str:
    return urldefrag(url)[0]


def in_scope(url: str, origin: str, prefix: str | None) -> bool:
    parsed = urlparse(url)
    if f"{parsed.scheme}://{parsed.netloc}" != origin or parsed.scheme not in ("http", "https"):
        return False
    return not prefix or parsed.path.startswith(prefix)


def inject_user_answer(page, answer: str) -> str:
    """Fill one visible text answer field or select an exact labeled radio choice.

    Progression is handled separately, only when explicitly requested.
    """
    fields = page.locator(
        'textarea:visible, input[type="text"]:visible, input[type="search"]:visible, '
        'input[type="number"]:visible, [contenteditable="true"]:visible, [role="textbox"]:visible'
    )
    visible_fields = []
    for index in range(fields.count()):
        field = fields.nth(index)
        try:
            if field.is_visible() and field.is_enabled():
                visible_fields.append(field)
        except Exception:
            continue
    if len(visible_fields) == 1:
        visible_fields[0].fill(answer)
        return "text field"
    if len(visible_fields) > 1:
        raise ValueError(f"Found {len(visible_fields)} visible text fields; refusing to guess which one to fill.")

    radio_options = page.locator('input[type="radio"]')
    labels = radio_options.evaluate_all(
        "els => els.map(e => e.labels ? Array.from(e.labels).map(l => l.innerText.trim()).join(' | ') : '')"
    )
    exact_choice = page.get_by_label(answer, exact=True)
    if exact_choice.count() == 1:
        label = page.locator("label").filter(has=exact_choice)
        if label.count() == 1:
            label.scroll_into_view_if_needed()
        was_checked = exact_choice.evaluate("el => el.checked")
        if was_checked:
            return "radio choice already selected"
        if not exact_choice.is_enabled():
            raise ValueError(f"The matching radio choice is disabled and is not selected: {answer}")
        exact_choice.check()
        return "radio choice"
    available = "; ".join(label for label in labels if label) or "none"
    raise ValueError(f"No unique text field or exact radio choice matched. Radio choices: {available}")


def has_answer_fields(page) -> bool:
    fields = page.locator(
        'textarea:visible, input[type="text"]:visible, input[type="search"]:visible, '
        'input[type="number"]:visible, [contenteditable="true"]:visible, [role="textbox"]:visible'
    )
    radios = page.locator('input[type="radio"]')
    return fields.count() > 0 or radios.count() > 0


def page_signature(page) -> tuple[str, str]:
    return page.url, page.locator("body").inner_text(timeout=10_000).strip()


def advance_one(page) -> str | None:
    for label in ("Next", "Got it"):
        button = page.get_by_role("button", name=label, exact=True)
        if button.count() == 1 and button.is_enabled():
            before = page_signature(page)
            button.click()
            page.wait_for_timeout(500)
            return label if page_signature(page) != before else None
    return None


def extract_page(
    page,
    url: str,
    origin: str,
    prefix: str | None,
    answers: list[str] | None = None,
    advance: bool = False,
) -> tuple[dict, list[str]]:
    page.goto(url, wait_until="domcontentloaded", timeout=45_000)
    try:
        page.wait_for_load_state("networkidle", timeout=5_000)
    except Exception:
        # Some learning apps keep background requests open. The rendered DOM is still usable.
        page.wait_for_timeout(1_000)

    title = page.title().strip()
    text = page.locator("body").inner_text(timeout=10_000).strip()
    if urlparse(page.url).hostname != "me-tp.qureo.education":
        raise RuntimeError("QUREO redirected to its portal/login page; sign in before crawling.")
    if "login id" in text.casefold() and "password" in text.casefold():
        raise RuntimeError("QUREO is still showing the login screen; sign in before crawling.")
    answer_steps: list[dict] = []
    for answer in answers or []:
        navigation_steps = 0
        while not has_answer_fields(page) and advance and navigation_steps < 20:
            moved_by = advance_one(page)
            if not moved_by:
                break
            answer_steps.append({"method": "navigation", "advanced_by": moved_by})
            navigation_steps += 1
        if not has_answer_fields(page):
            answer_steps.append({"error": "No visible answer field or radio choice is available."})
            break

        method = inject_user_answer(page, answer)
        step = {"method": method, "advanced_by": None}
        if advance:
            step["advanced_by"] = advance_one(page)
        answer_steps.append(step)
        if not advance or not step["advanced_by"]:
            break
    if answer_steps:
        text = page.locator("body").inner_text(timeout=10_000).strip()
    answers: list[str] = []
    seen: set[str] = set()
    for selector in ANSWER_SELECTORS:
        locator = page.locator(selector)
        for index in range(min(locator.count(), 150)):
            item = locator.nth(index)
            try:
                if not item.is_visible():
                    continue
                value = " ".join(item.inner_text(timeout=500).split())
                if value and value not in seen:
                    seen.add(value)
                    answers.append(value[:2_000])
            except Exception:
                continue

    links: list[str] = []
    for href in page.locator("a[href]").evaluate_all("els => els.map(a => a.href)"):
        link = normalize_url(urljoin(url, href))
        if in_scope(link, origin, prefix):
            links.append(link)

    return {
        "url": page.url,
        "title": title,
        "text": text,
        "answer_hints": answers,
        "answer_steps": answer_steps,
    }, links


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Crawl rendered QUREO course pages and export visible text/answer hints."
    )
    parser.add_argument("--url", default=DEFAULT_URL, help=f"starting course URL (default: {DEFAULT_URL})")
    parser.add_argument("--out", type=Path, default=Path("qureo-course-export.json"), help="output JSON file")
    parser.add_argument(
        "--profile-dir",
        type=Path,
        default=None,
        help="optional local Chrome profile to retain the signed-in session",
    )
    parser.add_argument("--max-pages", type=int, default=40, help="maximum pages to visit (default: 40)")
    parser.add_argument(
        "--path-prefix",
        default="/course/javascript_en",
        help="same-site path prefix to crawl; use an empty string to allow all paths on the same host",
    )
    parser.add_argument("--delay", type=float, default=1.0, help="seconds between pages (default: 1)")
    parser.add_argument(
        "--answer",
        action="append",
        help="exact user-provided value; repeat for successive answer steps",
    )
    parser.add_argument(
        "--advance",
        action="store_true",
        help="after each supplied answer, click an enabled Next or Got it control",
    )
    parser.add_argument("--no-login-pause", action="store_true", help="skip the manual sign-in pause")
    parser.add_argument(
        "--pause-in-browser",
        action="store_true",
        help="open Playwright Inspector so you can sign in, then resume the crawl there",
    )
    args = parser.parse_args()

    if args.max_pages < 1 or args.delay < 0:
        parser.error("--max-pages must be positive and --delay cannot be negative")
    start = normalize_url(args.url)
    parsed = urlparse(start)
    if parsed.scheme != "https" or parsed.hostname != "me-tp.qureo.education":
        parser.error("Only HTTPS pages on me-tp.qureo.education are allowed")
    origin = f"{parsed.scheme}://{parsed.netloc}"
    prefix = args.path_prefix or None
    if prefix and not prefix.startswith("/"):
        parser.error("--path-prefix must start with '/'")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print(
            "Playwright is required. Install it with: python -m pip install playwright && "
            "python -m playwright install chromium",
            file=sys.stderr,
        )
        return 2

    pages: list[dict] = []
    visited: set[str] = set()
    queue = deque([start])
    with sync_playwright() as playwright:
        if args.profile_dir:
            args.profile_dir.mkdir(parents=True, exist_ok=True)
            context = playwright.chromium.launch_persistent_context(
                str(args.profile_dir.resolve()), headless=False, channel="chrome"
            )
        else:
            browser = playwright.chromium.launch(headless=False, channel="chrome")
            context = browser.new_context()
        page = context.pages[0] if context.pages else context.new_page()
        page.goto(start, wait_until="domcontentloaded", timeout=45_000)
        if args.pause_in_browser:
            print("Sign in in the opened browser, then click Resume in Playwright Inspector.")
            page.pause()
        elif not args.no_login_pause:
            print("If needed, sign in using the opened browser. Then return here.")
            input("Press Enter to start the read-only crawl… ")

        while queue and len(pages) < args.max_pages:
            url = queue.popleft()
            if url in visited or not in_scope(url, origin, prefix):
                continue
            visited.add(url)
            try:
                record, links = extract_page(
                    page, url, origin, prefix, args.answer if not pages else None, args.advance
                )
            except Exception as exc:
                if "login" in str(exc).lower() or "portal" in str(exc).lower():
                    print(f"Stopped: {exc}", file=sys.stderr)
                    context.close()
                    return 1
                if args.answer and not pages:
                    pages.append({"url": url, "error": str(exc)[:500]})
                    print(f"Answer entry skipped: {exc}", file=sys.stderr)
                    break
                pages.append({"url": url, "error": str(exc)[:500]})
                continue
            pages.append(record)
            print(f"[{len(pages)}/{args.max_pages}] {record['title'] or record['url']}")
            for link in links:
                if link not in visited and link not in queue:
                    queue.append(link)
            if queue and args.delay:
                time.sleep(args.delay)
        context.close()

    export = {
        "source": start,
        "pages_crawled": len(pages),
        "scope": {"origin": origin, "path_prefix": prefix},
        "pages": pages,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(export, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(pages)} page records to {args.out.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
