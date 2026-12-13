#!/usr/bin/env python3
"""Launch the Raspberry Pi desktop client, sharing an existing local API if present."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener


ROOT = Path(__file__).resolve().parents[1]
RUNTIME = Path(os.environ.get("COOK_RUNTIME", ROOT / "runtime")).expanduser().resolve()
INDEX = ROOT / "frontend/dist/index.html"
PORT = 8055
URL = f"http://127.0.0.1:{PORT}"
LOCAL = build_opener(ProxyHandler({}))


def install():
    """Create desktop and application-menu entries for this checkout."""
    script = str(Path(__file__).resolve())
    # Exec is a desktop-entry field, with its own quoting and field codes.
    for char in ('\\', '"', '$', '`'):
        script = script.replace(char, '\\' + char)
    script = script.replace('\\', '\\\\').replace('%', '%%')
    entry = f"""[Desktop Entry]
Type=Application
Name=灶边
Comment=拍食材、选餐单、跟着教程做饭
Exec=/usr/bin/python3 "{script}"
Icon={ROOT / 'frontend/public/app-icon.svg'}
Terminal=false
Categories=Utility;
"""
    data_home = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share"))
    folders = [data_home / "applications"]
    if shutil.which("xdg-user-dir"):
        desktop = subprocess.check_output(["xdg-user-dir", "DESKTOP"], text=True).strip()
        if desktop and Path(desktop) != Path.home():
            folders.append(Path(desktop))
    for folder in folders:
        folder.mkdir(parents=True, exist_ok=True)
        shortcut = folder / "cook-helper.desktop"
        shortcut.write_text(entry, encoding="utf-8")
        shortcut.chmod(0o755)
        print(f"已安装 {shortcut}")


def ready():
    try:
        with LOCAL.open(URL + "/api/health", timeout=2) as response:
            health = json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f"本机 {PORT} 端口已被其他服务占用。") from exc
    except URLError as exc:
        if isinstance(exc.reason, ConnectionRefusedError):
            return False
        raise
    if not isinstance(health, dict) or "vision_provider" not in health:
        raise RuntimeError(f"请检查本机 {PORT} 端口上的服务。")
    try:
        with LOCAL.open(URL + "/", timeout=2) as response:
            if response.read() == INDEX.read_bytes():
                return True
    except HTTPError as exc:
        if exc.code != 404:
            raise
    raise RuntimeError(f"请在构建前端后重启本机 {PORT} 端口上的灶边服务。")


def start_backend():
    python = ROOT / ".venv/bin/python"
    if not python.is_file():
        raise RuntimeError("请先在项目目录安装 Python 后端依赖。")
    env = dict(os.environ, COOK_RUNTIME=str(RUNTIME))
    paths = [str(RUNTIME / name) for name in ("voice-deps", "gpio-deps") if (RUNTIME / name).is_dir()]
    if env.get("PYTHONPATH"):
        paths.append(env["PYTHONPATH"])
    env["PYTHONPATH"] = os.pathsep.join(paths)
    if Path("/dev/gpiochip0").exists():
        env.setdefault("COOK_GPIO_BUTTONS", "1")
        env.setdefault("GPIOZERO_PIN_FACTORY", "lgpio")
    videos = ROOT.parent / "videos_h264"
    if videos.is_dir():
        env.setdefault("COOK_TUTORIAL_VIDEO_DIR", str(videos))
    with (RUNTIME / "backend.log").open("ab") as log:
        return subprocess.Popen(
            [python, "-m", "uvicorn", "app.main:app", "--app-dir", "backend",
             "--host", "127.0.0.1", "--port", str(PORT), "--timeout-graceful-shutdown", "3"],
            cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT,
        )


def launch():
    chromium = shutil.which("chromium") or shutil.which("chromium-browser")
    if not chromium:
        raise RuntimeError("请先安装 Chromium。")
    if not INDEX.is_file():
        raise RuntimeError("请在项目目录运行 npm --prefix frontend run build 后重试。")
    backend = None
    try:
        if not ready():
            backend = start_backend()
            deadline = time.monotonic() + 30
            while not ready():
                if backend.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError(f"灶边服务启动失败，请查看 {RUNTIME / 'backend.log'}。")
                time.sleep(0.25)
        # A Wayland session may have no X11 display, especially on Raspberry Pi OS.
        platform = ["--ozone-platform=wayland"] if os.getenv("WAYLAND_DISPLAY") else []
        subprocess.run([
            chromium, f"--user-data-dir={RUNTIME / 'desktop-profile'}",
            *platform,
            "--no-first-run", "--no-default-browser-check", "--disable-background-mode",
            "--start-fullscreen", f"--app={URL}/?desktop=1",
        ], check=True)
    finally:
        if backend is not None and backend.poll() is None:
            backend.terminate()
            try:
                backend.wait(timeout=6)
            except subprocess.TimeoutExpired:
                backend.kill()
                backend.wait()


def main():
    parser = argparse.ArgumentParser(description="灶边树莓派桌面客户端")
    parser.add_argument("--install", action="store_true", help="安装到当前用户的桌面和应用菜单")
    if parser.parse_args().install:
        install()
        return
    RUNTIME.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (RUNTIME / "desktop.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("灶边已打开，请用 Alt+Tab 切换到灶边窗口。") from None
        launch()


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        if shutil.which("zenity") and (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
            subprocess.run(["zenity", "--error", "--no-markup", "--title=灶边", f"--text={error}"])
        sys.exit(1)
