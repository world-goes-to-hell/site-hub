"""Run the screen tests one spec file at a time; stop at the first new NVIDIA driver event.

Usage: python -I scripts/safe-e2e.py [spec names]
"""
import pathlib
import subprocess
import sys
import tempfile
import time

sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
ROOT = pathlib.Path(__file__).resolve().parent.parent
LOG = pathlib.Path(tempfile.gettempdir()) / "site-hub-e2e.log"
PAUSE_SECONDS = 30
# 인자로 spec 이름을 주면 그 파일만 실행한다.
ORDER = sys.argv[1:] or sorted(path.name.removesuffix(".spec.ts") for path in (ROOT / "e2e").glob("*.spec.ts"))
STARTED = time.time()


def gpu_event():
    window_ms = int((time.time() - STARTED) * 1000) + 1000
    query = f"*[System[Provider[@Name='nvlddmkm'] and TimeCreated[timediff(@SystemTime) <= {window_ms}]]]"
    done = subprocess.run(["wevtutil", "qe", "System", f"/q:{query}", "/c:1"], capture_output=True)
    return done.returncode != 0 or bool(done.stdout.strip())


def stop(process):
    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)


def run(command, log):
    process = subprocess.Popen(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, shell=True)
    while process.poll() is None:
        time.sleep(5)
        if gpu_event():
            stop(process)
            sys.exit("STOPPED: new nvlddmkm event (or the event log could not be read)")
    return process.returncode


with LOG.open("w", encoding="utf-8") as log:
    if run("npx electron-vite build", log) != 0:
        sys.exit("build failed")
    failed = []
    for name in ORDER:
        target = name if " " in name else f"e2e/{name}.spec.ts"
        code = run(f"npx playwright test {target}", log)
        print(f"{time.strftime('%H:%M:%S')} {name}: exit {code}")
        if code != 0:
            failed.append(name)
        time.sleep(PAUSE_SECONDS)
        if gpu_event():
            sys.exit(f"STOPPED: new nvlddmkm event after {name}")
    print("failed files:", failed or "none", "| log:", LOG)
    sys.exit(1 if failed else 0)
