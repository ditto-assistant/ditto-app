#!/usr/bin/env python3
"""Wait for cold-boot SystemUI before installing the app under test."""
import pathlib
import re
import subprocess
import time
import xml.etree.ElementTree as ET

EVIDENCE = pathlib.Path("artifacts/native-android")
EVIDENCE.mkdir(parents=True, exist_ok=True)
deadline = time.monotonic() + 150


def shell(*args):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("Android cold boot did not settle within 150 seconds")
    return subprocess.run(
        ["adb", "shell", *args], check=True, capture_output=True, text=True,
        timeout=min(20, remaining),
    ).stdout


shell("input", "keyevent", "KEYCODE_WAKEUP")
shell("wm", "dismiss-keyguard")
shell("input", "keyevent", "KEYCODE_HOME")
clear_since = None
while time.monotonic() < deadline:
    windows = shell("dumpsys", "window")
    (EVIDENCE / "boot-windows.txt").write_text(windows)
    focused = "\n".join(
        line for line in windows.splitlines()
        if "mCurrentFocus=" in line or "mFocusedApp=" in line
    )
    if "Application Not Responding: com.android.systemui" in focused:
        # A first-boot SystemUI ANR left a 60% dim layer over otherwise-correct
        # navigation pixels on hosted runners. Recover only that system dialog,
        # before Ditto is installed; application ANRs remain hard test failures.
        try:
            output = shell("uiautomator", "dump", "/sdcard/ditto-native-boot.xml")
            with (EVIDENCE / "boot-accessibility.log").open("a") as evidence:
                evidence.write(output + "\n")
            # uiautomator can return zero before accessibility is ready, without
            # writing its hierarchy. Retry within the existing overall deadline.
            xml = shell("cat", "/sdcard/ditto-native-boot.xml")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            print(f"Cold-boot accessibility is not ready: {error}", flush=True)
            clear_since = None
            time.sleep(min(2, max(0, deadline - time.monotonic())))
            continue
        (EVIDENCE / "boot-systemui-dialog.xml").write_text(xml)
        root = ET.fromstring(xml)
        wait_button = next((node for node in root.iter("node")
                            if node.get("resource-id") == "android:id/aerr_wait"
                            and node.get("package") == "android"), None)
        if wait_button is None:
            raise RuntimeError("SystemUI ANR has no explicit Wait button; refusing to tap blindly")
        bounds = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", wait_button.get("bounds", ""))
        if bounds is None:
            raise RuntimeError("SystemUI Wait button has invalid bounds")
        left, top, right, bottom = map(int, bounds.groups())
        print("Cold-boot SystemUI ANR: selecting its Wait button before app tests", flush=True)
        shell("input", "tap", str((left + right) // 2), str((top + bottom) // 2))
        clear_since = None
    elif "Application Not Responding:" in focused:
        raise RuntimeError(f"Unexpected system dialog before app tests: {focused}")
    else:
        activity = shell("dumpsys", "activity", "activities")
        resumed = "\n".join(line for line in activity.splitlines()
                            if "mResumedActivity" in line or "topResumedActivity" in line)
        launcher_focused = "launcher" in focused.lower() and "launcher" in resumed.lower()
        if launcher_focused and shell("getprop", "sys.boot_completed").strip() == "1":
            if clear_since is None:
                clear_since = time.monotonic()
            if time.monotonic() - clear_since >= 20:
                print("Android launcher remained focused and responsive for 20 seconds", flush=True)
                break
        else:
            clear_since = None
            shell("input", "keyevent", "KEYCODE_HOME")
    time.sleep(min(2, max(0, deadline - time.monotonic())))
else:
    raise TimeoutError("Android cold boot did not settle within 150 seconds")
