#!/usr/bin/env python3
"""Runs a command in a pseudo terminal and drives it through steps, for the checklist's terminal-screen items.

Usage: pty-run.py <steps.json> <transcript-out> <raw-out> -- <command> [args...]

steps.json: a list of {"wait": "<regular expression>", "send": "<text>", "timeout": seconds}. Each step waits
until the screen text so far (escape sequences removed) matches `wait`, then types `send`.
The raw byte stream is written to <raw-out> (for replay in a terminal emulator) and the plain text to
<transcript-out>. Exit code: the command's own, 124 when a step timed out, 125 when it did not exit in time.
"""
import json
import os
import pty
import re
import select
import signal
import sys
import time

ESCAPES = re.compile(r"\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[@-Z\\-_]|[\x00-\x08\x0b-\x1f]")


def main() -> int:
    separator = sys.argv.index("--")
    steps_path, transcript_path, raw_path = sys.argv[1:separator]
    command = sys.argv[separator + 1 :]
    with open(steps_path, encoding="utf-8") as handle:
        steps = json.load(handle)

    pid, master = pty.fork()
    if pid == 0:
        os.execvp(command[0], command)

    # The size the screen is drawn for; the same for every run so transcripts compare.
    import fcntl
    import struct
    import termios

    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 100, 0, 0))

    raw = bytearray()

    def pump(seconds: float) -> None:
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            ready, _, _ = select.select([master], [], [], 0.05)
            if not ready:
                continue
            try:
                chunk = os.read(master, 65536)
            except OSError:
                return
            if not chunk:
                return
            raw.extend(chunk)

    def screen_text() -> str:
        return ESCAPES.sub("", raw.decode("utf-8", errors="replace"))

    status = None
    code = 0
    for step in steps:
        pattern = re.compile(step["wait"])
        deadline = time.monotonic() + float(step.get("timeout", 30))
        while not pattern.search(screen_text()):
            if time.monotonic() > deadline:
                code = 124
                break
            pump(0.1)
        if code != 0:
            break
        # Typed in two parts with a pause, as a person does: the text, then the key that submits it.
        text = step.get("send", "")
        if text.endswith("\r") and len(text) > 1:
            os.write(master, text[:-1].encode("utf-8"))
            pump(0.4)
            os.write(master, b"\r")
        elif text:
            os.write(master, text.encode("utf-8"))

    if code == 0:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            pump(0.1)
            done, status = os.waitpid(pid, os.WNOHANG)
            if done != 0:
                break
        else:
            code = 125
    if status is None or code != 0:
        try:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
        except OSError:
            pass
    else:
        pump(0.2)
        code = os.waitstatus_to_exitcode(status)

    with open(raw_path, "wb") as handle:
        handle.write(bytes(raw))
    with open(transcript_path, "w", encoding="utf-8") as handle:
        handle.write(screen_text())
    return code


if __name__ == "__main__":
    sys.exit(main())
