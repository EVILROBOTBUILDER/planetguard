#!/usr/bin/env python3
"""Capture title and gameplay proof through the dedicated local Chrome CDP port."""
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "shots"
BASE = "http://127.0.0.1:8935/planetguard/"


def main():
    SHOTS.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.connect_over_cdp("http://127.0.0.1:9337")
        context = browser.contexts[0] if browser.contexts else browser.new_context()
        page = context.new_page()
        page.set_viewport_size({"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        page.goto(BASE, wait_until="load")
        page.wait_for_function("window.__planetguard !== undefined")
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "title.png"))
        print("title:", json.dumps(page.evaluate("window.__planetguard.state()")))

        page.click("#btn-play")
        page.wait_for_function("window.__planetguard.state().mode === 'playing'")
        page.wait_for_function("document.getElementById('banner').classList.contains('hidden')")
        page.evaluate("window.__planetguard.spawnCarrier()")
        page.wait_for_function("window.__planetguard.state().carried >= 1")
        page.wait_for_timeout(120)
        page.screenshot(path=str(SHOTS / "gameplay-carrier.png"))
        print("gameplay:", json.dumps(page.evaluate("window.__planetguard.state()")))

        page.keyboard.down("Space")
        page.wait_for_timeout(180)
        page.keyboard.up("Space")
        page.screenshot(path=str(SHOTS / "gameplay-fire.png"))

        before = page.evaluate("window.__planetguard.state()")
        page.keyboard.press("KeyB")
        page.wait_for_timeout(120)
        after = page.evaluate("window.__planetguard.state()")
        print("bomb:", before["bombs"], "->", after["bombs"])

        page.keyboard.press("KeyP")
        page.wait_for_function("window.__planetguard.state().mode === 'paused'")
        print("pause-visible:", page.locator("#screen-pause").is_visible())
        page.keyboard.press("KeyP")
        page.wait_for_function("window.__planetguard.state().mode === 'playing'")
        page.keyboard.press("KeyM")
        page.keyboard.press("KeyM")
        print("pageerrors:", errors)
        page.close()
        browser.close()


if __name__ == "__main__":
    main()
