"""Offline browser regression check. Run after npm run build (Python Playwright + Chromium)."""
import argparse
import json
import math
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

GAME = Path(__file__).resolve().parents[1] / "dist" / "SlowArmada.html"


def check(browser, full, output):
    page = browser.new_page(offline=True, viewport={"width": 1440, "height": 900})
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("requestfailed", lambda req: errors.append(req.url[:150]))
    page.goto(GAME.as_uri())

    def button(action):
        return page.locator(f'[data-do="{action}"]:visible').last

    def act(action):
        button(action).click()

    def star(i):
        page.locator(f'[data-system="{i}"]').click()

    def capture(name):
        if output:
            output.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=output / f"{name}.png", animations="disabled")

    def clock(value):
        expect(page.locator(".time")).to_have_text(value)

    def pose():
        return page.locator(".vessel-hit:visible").evaluate_all(
            "(xs) => xs.map(x => [x.dataset.vessel, x.style.transform, x.dataset.aim])"
        )

    def settled():
        # Camera eases for at most 520ms and still runs while paused.
        page.wait_for_function("!document.body.classList.contains('camera-moving')")

    def check_zoomed_combat():
        expect(page.locator(".vessel-hit:visible")).to_have_count(10)
        settled()
        before = pose()
        names = {x[0] for x in before}
        assert all(x[2] in names and x[2] != x[0] for x in before), before
        assert len({x[1] for x in before}) == len(names) == 10
        page.wait_for_timeout(180)
        assert before == pose(), "paused maneuvers must remain still"
        page.locator('.vessel-hit[data-vessel="0-1"]').hover()
        expect(page.locator("#tip")).to_contain_text("2番艦")
        expect(page.locator("#tip")).to_contain_text("→")
        page.mouse.move(40, 410)
        capture("tactical" if full else "tactical-canvas")
        page.locator('.vessel-hit[data-vessel="0-1"]').click()
        page.mouse.move(40, 410)
        expect(page.locator("#watch")).to_contain_text("第1艦隊 2番艦")
        expect(page.locator("#watch")).to_contain_text("敵第1艦隊")
        expect(page.locator(".vessel-hit.targeted:visible")).to_have_count(1)
        capture("target-lock" if full else "target-lock-canvas")
        act("unwatch")
        expect(page.locator("#watch")).to_be_hidden()
        act("speed-1")
        act("pause")
        page.wait_for_function(
            """prev => [...document.querySelectorAll('.vessel-hit:not([hidden])')]
              .filter((b,i) => b.style.transform !== prev[i]?.[1]).length >= 8""", arg=before)
        page.wait_for_timeout(630)
        act("pause")
        after = pose()
        assert [x[0] for x in after] == [x[0] for x in before]
        assert all(x[1] != y[1] for x, y in zip(before, after))
        capture("maneuvers" if full else "maneuvers-canvas")

    def fleet_action():
        act("practice-battle")
        hulls = page.locator(".vessel-hit:visible")
        expect(hulls).to_have_count(20)
        settled()
        page.mouse.move(10, 510)
        first = pose()
        names = {name for name, _, _ in first}
        assert len(names) == 20 and len({position for _, position, _ in first}) == 20
        for name, _, aim in first:
            assert aim in names and (int(name[0]) < 2) != (int(aim[0]) < 2)
        assert hulls.evaluate_all(
            """ships => {
                const area = document.querySelector('#chart').getBoundingClientRect()
                return ships.every(ship => {
                    const r = ship.getBoundingClientRect()
                    return r.top >= area.top && r.bottom <= area.bottom
                        && r.left >= area.left && r.right <= area.right
                })
            }"""
        )
        expect(page.locator(".vessel-hit.multiple:visible")).to_have_count(20)
        capture("mira-battle" if full else "mira-battle-canvas")
        act("tactic-shield")
        act("fleet-1")
        act("tactic-shield")
        act("speed-1")
        act("pause")
        page.wait_for_timeout(1500)
        act("pause")
        assert all(a[1] != b[1] for a, b in zip(first, pose()))
        capture("mira-shields" if full else "mira-shields-canvas")
        act("speed-8")
        act("pause")
        expect(page.locator("dialog[open] h3")).to_contain_text("演習達成", timeout=25000)
        expect(page.locator(".debrief tbody tr")).to_have_count(4)
        attempt = page.locator(".debrief .attempt strong")
        expect(attempt).to_contain_text("7隻")
        expect(attempt).to_contain_text("防御")
        defended = attempt.inner_text()
        capture("mira-cleared" if full else "mira-cleared-canvas")
        if not full:
            return
        # Replay with offensive tactics. The first result stays on screen for comparison.
        act("practice-battle")
        act("tactic-salvo")
        act("fleet-1")
        act("tactic-salvo")
        act("speed-8")
        act("pause")
        expect(page.locator("dialog[open] h3")).to_contain_text("演習達成", timeout=25000)
        expect(attempt).to_contain_text("4隻")
        expect(attempt).to_contain_text("一斉射撃")
        expect(page.locator(".debrief .prior")).to_contain_text(defended)
        capture("mira-comparison")

    def inspect_rigel():
        star(1)
        for mode, eta in [("lane", "00:07"), ("jump", "00:16"), ("normal", "00:23")]:
            expect(button("mode-" + mode)).to_contain_text(eta)
        expect(button("inspect-1")).to_contain_text("居住可能 3")
        expect(button("inspect-1")).to_contain_text("資源 2")
        act("inspect-1")
        expect(page.locator("#detail-view")).to_contain_text("リゲル星系")
        settled()
        expect(page.locator(".satellite.habitable:visible")).to_have_count(3)
        expect(page.locator(".satellite.resource:visible")).to_have_count(2)
        planet = page.locator('[data-planet="1-1"]')
        planet.hover()
        expect(page.locator("#tip")).to_contain_text("居住可能惑星")
        page.mouse.move(240, 510)
        capture("orbits" if full else "orbits-canvas")
        if not full:
            page.set_viewport_size({"width": 390, "height": 844})
            expect(page.locator(".satellite:visible")).to_have_count(5)
            expect(page.locator('[data-system="1"]')).to_be_in_viewport()
            expect(button("inspect-1")).to_contain_text("星図へ")
            capture("system-390")
            page.set_viewport_size({"width": 1440, "height": 900})
            expect(page.locator('[data-system="1"]')).to_be_in_viewport()
        page.keyboard.press("f")
        expect(page.locator("#zoom-value")).to_have_text("100%")
        expect(page.locator(".satellite:visible")).to_have_count(0)
        clock("00:00")

    expect(page.locator(".system")).to_have_count(10)
    expect(button("mode-lane")).to_have_attribute("aria-pressed", "true")
    clock("00:00")
    expect(page.locator("#ships canvas")).to_have_count(1 if full else 0)
    capture("command")
    inspect_rigel()
    if not full:
        for w, h in [(1280, 720), (1024, 768), (390, 844), (360, 740), (844, 390)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_function("document.querySelector('#chart').offsetHeight > 100")
            assert page.locator("header").evaluate("(h) => h.scrollWidth <= h.clientWidth"), w
            expect(button("dispatch")).to_be_in_viewport()
            capture(f"chart-{w}")
        page.set_viewport_size({"width": 1440, "height": 900})
        for action in ["reserve", "select", "reserve", "select", "build", "start"]:
            expect(button("suggest")).to_have_attribute("data-action", action)
            act("suggest")
        act("speed-8")
        expect(page.locator("#totals b.ally")).to_have_text("3", timeout=12000)
        act("pause")
        # Preview a replacement without spending. Follow the in-game guidance after the first captures.
        act("civil")
        act("colony-0")
        act("build-lab")
        expect(page.locator("#modal")).to_contain_text("資金 -10")
        expect(page.locator("#modal")).to_contain_text("技術 +4")
        capture("replacement")
        page.locator(".choices [data-do=close]").click()
        expect(button("advise")).to_have_attribute("data-action", "trade")
        act("advise")
        expect(button("build-trade")).to_contain_text("推奨")
        expect(button("build-trade")).to_contain_text("交易 +4")
        expect(button("build-industry")).to_contain_text("資金 +7")
        expect(button("build-lab")).to_contain_text("技術 +5")
        capture("development")
        act("build-trade")
        for name in ["アルタイル", "ミラ"]:
            expect(button("advise")).to_contain_text(name)
            act("advise")
            expect(page.locator(".destination")).to_contain_text(name)
            act("dispatch")
        act("pause")
        expect(button("advise")).to_have_attribute("data-action", "lab", timeout=10000)
        act("advise")
        expect(button("pause")).to_have_text("再開")
        expect(button("build-lab")).to_contain_text("推奨")
        act("build-lab")
        expect(button("advise")).to_have_attribute("data-action", "research")
        act("advise")
        act("research-commerce")
        expect(button("research-commerce")).to_have_attribute("aria-pressed", "true")
        # Win through the economy with manual orders. Any battle would also trigger auto-pause.
        act("civil")
        act("pause")
        expect(page.locator("#totals b.ally")).to_have_text("5", timeout=12000)
        for colony in [4, 3]:
            act(f"colony-{colony}")
            expect(button("build-lab")).to_be_enabled(timeout=12000)
            act("pause")
            act("build-lab")
            act("pause")
        expect(page.locator("#modal-title")).to_have_text("勝利", timeout=40000)
        expect(page.locator("#modal")).to_contain_text("目標点に到達")
        ships = page.locator("#modal .results > div > div").filter(has_text="残存艦艇")
        expect(ships.locator("b")).to_have_text(["10", "10"])
        capture("peaceful")
        act("log")
        expect(page.locator("#modal")).not_to_contain_text("交戦")
        act("close")
        act("menu")
        act("new")
        page.select_option("[name=chart]", "14")
        page.fill("[name=seed]", "75")
        page.select_option("[name=victory]", "annihilation")
        page.locator("#setup button[type=submit]").click()
        expect(page.locator(".system")).to_have_count(14)
        clock("00:00")
        capture("generated")
        # Go straight to each decision, play it to completion and preserve the regular autosave.
        autosave = "slow-armada.autosave.v1"
        regular = page.evaluate("key => localStorage.getItem(key)", autosave)
        assert regular and not json.loads(regular).get("drill")
        act("drills")
        capture("exercises")
        fleet_action()
        act("drills")
        act("practice-blockade")
        expect(button("mode-normal")).to_have_attribute("aria-pressed", "true")
        capture("blockade")
        page.locator("#drill-target").click()
        expect(button("mode-normal")).to_have_attribute("aria-pressed", "true")
        for name in ["blockade", "raid", "escape"]:
            if name != "blockade":
                act("drills")
                act("practice-" + name)
                capture(name)
            if name == "escape":
                check_zoomed_combat()
                page.keyboard.press("b")
                expect(page.locator("#zoom-value")).to_have_text("100%")
                act("battle")
                expect(page.locator(".vessel-hit:visible")).to_have_count(10)
                settled()
                act("tactic-shield")
                act("retreat")
            else:
                if name == "raid":
                    expect(button("mode-jump")).to_have_attribute("aria-pressed", "true")
                    expect(button("mode-lane")).to_contain_text("入口")
                act("dispatch")
            act("speed-8")
            act("pause")
            expect(page.locator("dialog[open] h3")).to_contain_text("演習達成", timeout=18000)
            capture(name + "-cleared")
        act("drills")
        act("practice-refit")
        expect(button("build-dock")).to_have_class("mode suggested")
        expect(page.locator(".satellite:visible")).to_have_count(5)
        settled()
        capture("refit")
        act("build-dock")
        act("speed-8")
        act("pause")
        expect(page.locator(".service").first).to_contain_text("補充 2隻", timeout=8000)
        act("pause")
        expect(page.locator(".service").first).to_contain_text("修理")
        expect(page.locator(".service .hulls i.lost")).to_have_count(2)
        capture("shipyard")
        act("fleet")
        expect(button("fleet-0")).to_contain_text("3隻")
        expect(page.locator(".condition + .service")).to_contain_text("整備完了まで")
        act("pause")
        expect(button("fleet-0")).to_contain_text("4隻", timeout=5000)
        expect(page.get_by_role("heading", name="演習達成")).to_be_visible(timeout=8000)
        expect(button("fleet-0")).to_contain_text("5隻")
        expect(page.locator(".condition")).to_contain_text("1,500")
        capture("refit-cleared")
        act("drills")
        act("practice-escape")
        act("speed-8")
        act("pause")
        expect(page.get_by_role("heading", name="演習未達")).to_be_visible(timeout=18000)
        expect(page.locator("dialog[open]")).to_contain_text("4隻を下回りました")
        capture("escape-missed")
        act("close")
        act("menu")
        act("load")
        expect(button("confirm-auto")).to_be_enabled()
        assert page.evaluate("key => localStorage.getItem(key)", autosave) == regular
        act("confirm-auto")
        expect(page.locator(".system")).to_have_count(10)
        expect(page.locator("#totals b.ally")).to_have_text("5")
    else:
        # Plot a course, compare another fleet's ETA, and restore both plans.
        page.mouse.click(205, 615)
        act("pin")
        page.mouse.click(288, 560)
        page.locator('[data-system="3"]').click(modifiers=["Shift"])
        expect(button("undo")).to_contain_text("経由 2")
        expect(button("mode-normal")).to_have_attribute("aria-pressed", "true")
        expect(button("mode-jump")).to_be_disabled()
        capture("waypoints")
        act("reserve")
        act("fleet-1")
        star(2)
        act("mode-jump")
        act("reserve")
        act("civil")
        act("build-lab")
        act("tech")
        act("research-drive")
        capture("research")
        act("menu")
        act("save")
        act("speed-8")
        act("pause")
        expect(page.locator("#totals b.ally")).to_have_text("3", timeout=12000)
        act("pause")
        act("menu")
        act("load")
        expect(button("confirm-auto")).to_be_enabled()
        act("confirm-load")
        clock("00:00")
        expect(button("research-drive")).to_have_attribute("aria-pressed", "true")
        act("menu")
        act("load")
        act("confirm-auto")
        clock("00:30")
        expect(button("pause")).to_have_text("再開")
        # Move the paused game between launches. Reject invalid data before leaving the current world.
        act("menu")
        with page.expect_download() as downloads:
            act("export")
        download = downloads.value
        encoded = download.path().read_bytes()
        saved = json.loads(encoded)
        # Autosave happens at the end of the first rendered frame crossing 30 s.
        assert 300 <= saved["world"]["tick"] < 310 and "commanders" not in saved, saved["world"]["tick"]
        page.reload()
        clock("00:00")
        page.locator("#resume").click()
        expect(button("confirm-load")).to_be_enabled()
        act("close")
        act("menu")
        capture("menu")
        page.set_input_files("#game-file", {"name": "broken.json", "mimeType": "application/json", "buffer": b"{}"})
        expect(page.locator("#error")).to_contain_text("開けません")
        clock("00:00")
        with page.expect_file_chooser() as picker:
            act("import")
        picker.value.set_files({"name": download.suggested_filename, "mimeType": "application/json", "buffer": encoded})
        expect(page.locator("#modal-title")).to_have_text("作戦ファイルを開く")
        clock("00:00")
        capture("import")
        act("confirm-import")
        expect(button("pause")).to_have_text("再開")
        clock("00:30")
        expect(button("research-drive")).to_have_attribute("aria-pressed", "true")
        act("menu")
        with page.expect_download() as restored:
            act("export")
        assert json.loads(restored.value.path().read_bytes())["world"] == saved["world"]
        # Start a fresh match, delegate both fleets and domestic policy, and verify victory.
        act("menu")
        act("new")
        page.locator("#setup button[type=submit]").click()
        clock("00:00")
        for action in ["auto", "fleet-1", "auto", "civil", "governor", "fleet", "speed-8", "pause"]:
            act(action)
        expect(page.locator("#modal-title")).to_have_text("勝利", timeout=70000)
        capture("victory")
        act("close")
        expect(page.locator("#objective")).to_contain_text("作戦終了")
        expect(page.locator("#controls")).to_contain_text("目標を達成")
        act("retry")
        clock("00:00")
        # Engage at Capella, use a shield while retreating, then leave the initiative to the enemy.
        act("speed-8")
        act("pause")
        page.wait_for_function("Number(document.querySelector('.time').textContent.slice(3)) >= 12")
        act("pause")
        star(6)
        act("mode-jump")
        act("dispatch")
        act("pause")
        expect(button("tactic-shield")).to_be_enabled(timeout=10000)
        expect(button("pause")).to_have_text("再開")
        capture("combat")
        page.keyboard.press("b")
        check_zoomed_combat()
        # Zooming the same map must not advance time or reset any maneuver.
        previous = pose()
        page.mouse.move(547, 480)
        page.mouse.wheel(0, -120)
        page.wait_for_function("document.body.classList.contains('camera-moving') || document.querySelector('.vessel-hit:not([hidden])').style.transform !== " + json.dumps(previous[0][1]))
        settled()
        current = pose()
        assert len(current) == len(previous)
        assert current[0][1] != previous[0][1]
        assert [x[2] for x in current] == [x[2] for x in previous]
        act("speed-8")
        # A retreat cancels a pending salvo. A shield can be held or cleared independently.
        act("tactic-salvo")
        act("retreat")
        expect(button("tactic-salvo")).to_be_disabled()
        expect(button("tactic-salvo")).to_have_attribute("aria-pressed", "false")
        act("tactic-shield")
        act("cancel-retreat")
        expect(button("tactic-shield")).to_have_attribute("aria-pressed", "true")
        act("retreat")
        act("cancel-tactic")
        expect(button("cancel-retreat")).to_be_enabled()
        act("tactic-shield")
        capture("evacuate")
        act("pause")
        expect(page.locator("#feed")).to_contain_text("退避", timeout=8000)
        act("menu")
        act("autopause")
        act("close")
        expect(page.locator("#modal-title")).to_have_text("敗北", timeout=70000)
        capture("defeat")
        act("retry")
        clock("00:00")
        expect(page.locator("#totals b.ally")).to_have_text("1")
        act("drills")
        fleet_action()
    assert not errors, errors
    print("PASS", "offline combat, score, save, file transfer, retry" if full else "fallback, responsive, opening, development, peaceful victory, new sector, exercises")
    page.close()


def touch_chart(browser, output):
    page = browser.new_page(offline=True, viewport={"width": 390, "height": 844}, has_touch=True)
    page.set_default_timeout(5500)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(GAME.as_uri())

    def act(action):
        page.locator(f'[data-do="{action}"]:visible').last.tap()

    def center(loc):
        bounds = loc.bounding_box()
        return bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2

    def settled():
        page.wait_for_function("!document.body.classList.contains('camera-moving')")

    rigel = page.locator('[data-system="1"]')
    expect(rigel).to_be_visible()
    x, y = center(rigel)
    session = page.context.new_cdp_session(page)

    def spread(action, radius, dx=0, dy=0):
        points = []
        if radius:
            for i, sign in enumerate((-1, 1)):
                points.append({"x": x + dx + sign * radius, "y": y + dy, "id": i})
        session.send("Input.dispatchTouchEvent", {"type": action, "touchPoints": points})

    # Triple magnification and translate the midpoint. Rigel should stay between the fingers.
    spread("touchStart", 17)
    for i in range(1, 11):
        spread("touchMove", 17 + i * 3.4, i * 2, i)
    spread("touchEnd", 0)
    expect(page.locator("#zoom-value")).to_have_text("300%")
    expect(page.locator(".destination")).to_contain_text("リゲル")
    a, b = center(rigel)
    assert math.hypot(a - x - 20, b - y - 10) < 2
    act("fit")
    expect(page.locator("#zoom-value")).to_have_text("100%")
    act("inspect-1")
    expect(page.locator(".satellite:visible")).to_have_count(5)
    settled()
    expect(page.locator(".satellite.habitable:visible")).to_have_count(3)
    act("drills")
    act("practice-escape")
    expect(page.locator(".vessel-hit:visible")).to_have_count(10)
    settled()
    page.locator('[data-vessel="0-1"]').tap()
    expect(page.locator("#watch")).to_contain_text("2番艦")
    for action in ["plus", "minus"]:
        act(action)
        settled()
        expect(page.locator("#watch")).to_contain_text("2番艦")
    expect(page.locator(".vessel-hit.targeted:visible")).to_have_count(1)
    if output:
        page.screenshot(path=output / "mobile-touch.png")
    act("unwatch")
    act("battle")
    settled()
    act("fleet-1")
    expect(page.locator('.roster [data-do="fleet-1"]')).to_have_attribute("aria-pressed", "true")
    settled()
    expect(page.locator('[data-fleet="1"]')).to_be_in_viewport()
    assert not errors, errors
    print("PASS touch zoom, target, camera and selection")
    page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    with sync_playwright() as p:
        for full in (False, True):
            flags = ["--enable-unsafe-swiftshader"] if full else ["--disable-webgl"]
            browser = p.chromium.launch(args=flags)
            try:
                check(browser, full, args.screenshots)
                if not full:
                    touch_chart(browser, args.screenshots)
            finally:
                browser.close()


if __name__ == "__main__":
    main()
