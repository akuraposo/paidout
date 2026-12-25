#!/usr/bin/env python3
"""Generate screens in a Google Stitch Canvas project (@google/stitch 0.14 or later).

Progress is kept in <out>/stitch-state.json, so running it again continues
with the screens that are not done yet.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


class StitchError(RuntimeError):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


def find_cli():
    """Call node directly. Going through stitch.cmd on Windows breaks long prompts."""
    override = os.environ.get("STITCH_JS")
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node:
        sys.exit("Node.js was not found. Install it, then run this again.")
    if override:
        return [node, override]
    if npm:
        root = subprocess.run([npm, "root", "-g"], capture_output=True, encoding="utf-8", errors="replace").stdout.strip()
        script = Path(root) / "@google" / "stitch" / "dist" / "stitch.js"
        if root and script.is_file():
            return [node, str(script)]
    sys.exit("Stitch CLI was not found. Run: npm install -g @google/stitch@latest")


def call(cli, *args, timeout=360):
    try:
        res = subprocess.run([*cli, *args, "--json"], capture_output=True, encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise StitchError("TIMEOUT", "Stitch CLI did not answer in time") from None
    out = (res.stdout or "").strip()
    start, end = out.find("{"), out.rfind("}")
    try:
        data = json.loads(out[start:end + 1])
    except ValueError:
        raise StitchError("BAD_OUTPUT", ((res.stderr or out) or f"exit code {res.returncode}")[-500:]) from None
    if data.get("success") is False:
        err = data.get("error") or {}
        raise StitchError(err.get("code", "UNKNOWN"), err.get("message", "no details"))
    return data


def signed_in(cli):
    s = call(cli, "status")
    s = s.get("data", s)
    return bool(s.get("authenticated")) or bool((s.get("canvas") or {}).get("present"))


def list_screens(cli, project):
    data = call(cli, "find", "screens", "--project", project).get("data")
    if isinstance(data, dict):
        data = next((v for v in data.values() if isinstance(v, list)), [])
    return {s["id"]: s for s in data or [] if s.get("id")}


def wait_idle(cli, project, conversation, minutes=8):
    deadline = time.time() + minutes * 60
    while time.time() < deadline:
        time.sleep(float(os.environ.get("STITCH_POLL_SECONDS", "15")))
        try:
            state = (call(cli, "get", "conversation", conversation, "--project", project).get("data") or {}).get("state")
        except StitchError as exc:
            print(f"    still waiting ({exc.code})")
            continue
        if state in ("IDLE", "ARCHIVED"):
            return
    raise StitchError("TIMEOUT", "Stitch is still working. Run this again later.")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--title", default="PaidOut v2")
    ap.add_argument("--design", type=Path, default=HERE / "DESIGN.md")
    ap.add_argument("--prompts", type=Path, default=HERE / "prompts-screens.json")
    ap.add_argument("--out", type=Path, default=HERE / "stitch-export-v2")
    ap.add_argument("--ref", type=Path, default=HERE / "references" / "1-selected-digital-banking.jpg", help="Reference image to put on the canvas once")
    ap.add_argument("--limit", type=int, default=0, help="How many new screens to make in this run (0 = all)")
    a = ap.parse_args()

    screens = json.loads(a.prompts.read_text(encoding="utf-8"))
    a.out.mkdir(parents=True, exist_ok=True)
    state_file = a.out / "stitch-state.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {"done": {}}

    def save():
        state_file.write_text(json.dumps(state, indent=2), encoding="utf-8")

    cli = find_cli()
    if not signed_in(cli):
        print("You are not signed in to Stitch. A Google sign-in page will open in your browser.")
        subprocess.run([*cli, "login"])
        if not signed_in(cli):
            sys.exit("Sign-in did not finish. Run this again.")

    if not state.get("project"):
        state["project"] = call(cli, "create", "project", "--title", a.title)["data"]["id"]
        save()
    project = state["project"]
    print(f"Project: https://stitch.google.com/projects/{project}")

    digest = hashlib.sha256(a.design.read_bytes()).hexdigest()
    if state.get("design") != digest:
        extra = []
        try:
            etag = (call(cli, "get", "file", "DESIGN.md", "--out", str(a.out / "DESIGN.previous.md"), "--project", project).get("data") or {}).get("etag")
            extra = ["--etag", etag] if etag else []
        except StitchError as exc:
            if "NOT_FOUND" not in exc.code:
                raise
        call(cli, "save", "file", "DESIGN.md", "--file", str(a.design), "--project", project, *extra)
        state["design"] = digest
        save()
        print("Design system saved.")

    if a.ref.is_file() and not state.get("reference"):
        call(cli, "upload", "screen", str(a.ref), "--project", project, "--title", "Reference UI")
        state["reference"] = a.ref.name
        save()
        print("Reference image uploaded.")

    if not state.get("conversation"):
        state["conversation"] = call(cli, "create", "conversation", "--title", a.title, "--project", project)["data"]["id"]
        save()
    conversation = state["conversation"]

    todo = [s for s in screens if s["screen"] not in state["done"]]
    todo = todo[:a.limit] if a.limit else todo
    failed = []
    for i, item in enumerate(todo, 1):
        name = item["screen"]
        print(f"[{i}/{len(todo)}] {name} ...", flush=True)
        try:
            # A run that stopped midway may have finished on the server: do not send it twice.
            if state.get("pending") == name:
                before = set(state["before"])
                wait_idle(cli, project, conversation)
            else:
                before = set(list_screens(cli, project))
                state.update(pending=name, before=sorted(before))
                save()
                text = f'Screen title: "{name}". Device: {item["device"].lower()}. {item["prompt"]}'
                try:
                    call(cli, "create", "message", "--content", text, "--project", project,
                         "--conversation", conversation, "--wait", "--wait-timeout", "300")
                except StitchError as exc:
                    if exc.code not in ("TIMEOUT", "NETWORK_ERROR"):
                        state.pop("pending", None)
                        raise
                    print("    taking longer than usual, still waiting")
                    wait_idle(cli, project, conversation)
            new = [s for s in list_screens(cli, project) if s not in before]
            state.pop("pending", None)
            if not new:
                raise StitchError("NO_SCREEN", "Stitch replied without making a screen")
            folder = a.out / re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
            folder.mkdir(exist_ok=True)
            state["done"][name] = new
            save()
            for sid in new:
                # Stitch often has no screenshot, and asking for both then loses the HTML too.
                for kind in ("--html", "--image"):
                    try:
                        call(cli, "download", "screen", sid, "--project", project, kind, "--output", str(folder))
                    except StitchError as exc:
                        print(f"    made, but {kind[2:]} was not downloaded: {exc}")
            print(f"    done: {folder}")
        except StitchError as exc:
            save()
            failed.append(name)
            print(f"    failed: {exc}")
            if exc.code in ("RATE_LIMITED", "CANVAS_AUTH_REJECTED", "AUTH_FAILED", "MISSING_CANVAS_CREDENTIALS", "TIMEOUT"):
                break

    left = [s["screen"] for s in screens if s["screen"] not in state["done"]]
    print(f"\nFinished {len(state['done'])} of {len(screens)}." + (f" Left: {', '.join(left)}" if left else ""))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    try:
        main()
    except StitchError as exc:
        sys.exit(f"Stitch error: {exc}")
