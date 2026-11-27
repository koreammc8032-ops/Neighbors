"""
서로이웃 실행 프로그램 (agent)

웹 화면(https://neighbors-omega.vercel.app)에서 '시작'을 누르면
이 PC에서 buddy_request.py 를 실행하고 로그를 웹 화면으로 실시간 전송한다.

- 이 PC(127.0.0.1)에서만 접속 가능
- 허용된 웹 주소(ALLOWED_ORIGINS)에서 온 요청만 처리 → 다른 사이트가 몰래 실행할 수 없음
- 계정 정보는 이 PC 안에서만 사용되고 외부로 나가지 않음

실행: py agent.py  (또는 start_agent.bat 더블클릭)
"""

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 8765
WEB_URL = "https://neighbors-omega.vercel.app"
ALLOWED_ORIGINS = {
    "https://neighbors-omega.vercel.app",
    "https://neighbors-kmmc2.vercel.app",
    "https://neighbors-git-main-kmmc2.vercel.app",
    "http://localhost:3000",
}
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))

state = {"proc": None}
lock = threading.Lock()


def kill_tree(proc):
    """python → chromedriver → chrome 까지 모두 종료."""
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/pid", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        proc.kill()


class Handler(BaseHTTPRequestHandler):
    def origin_allowed(self):
        return self.headers.get("Origin") in ALLOWED_ORIGINS

    def send_cors(self):
        self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin"))
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # 구버전 크롬(Private Network Access) 호환용 — 최신 크롬에서는 무시됨
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def reject_unknown_origin(self):
        if self.origin_allowed():
            return False
        self.send_response(403)
        self.end_headers()
        return True

    def do_OPTIONS(self):
        if self.reject_unknown_origin():
            return
        self.send_response(204)
        self.send_cors()
        self.end_headers()

    def do_GET(self):
        if self.reject_unknown_origin():
            return
        if self.path == "/health":
            self.send_json(200, {"ok": True, "running": state["proc"] is not None})
        else:
            self.send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.reject_unknown_origin():
            return
        if self.path == "/stop":
            proc = state["proc"]
            if proc:
                kill_tree(proc)
            self.send_json(200, {"stopped": bool(proc)})
        elif self.path == "/run":
            self.run_buddy()
        else:
            self.send_json(404, {"error": "not found"})

    def run_buddy(self):
        try:
            cfg = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            messages = [m.strip() for m in cfg.get("messages", []) if m.strip()]
            payload = {
                "id": cfg["id"].strip(),
                "pw": cfg["pw"],
                "keyword": cfg["keyword"].strip(),
                "messages": messages,
            }
            if not (payload["id"] and payload["pw"] and payload["keyword"] and messages):
                raise ValueError
        except (ValueError, KeyError, AttributeError, TypeError):
            self.send_json(400, {"error": "계정, 메시지, 키워드를 모두 선택/입력해 주세요."})
            return

        with lock:
            if state["proc"]:
                self.send_json(409, {"error": "이미 실행 중입니다. 먼저 중지해 주세요."})
                return
            proc = subprocess.Popen(
                [sys.executable, "-u", "buddy_request.py", "--json"],
                cwd=SCRIPT_DIR,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"},
            )
            state["proc"] = proc
        print(f"[실행] 계정 {payload['id']} · 키워드 '{payload['keyword']}'")

        # 비밀번호는 명령줄에 남지 않도록 stdin 으로 전달
        proc.stdin.write(json.dumps(payload).encode("utf-8"))
        proc.stdin.close()

        # 로그를 한 줄씩 웹 화면으로 스트리밍 (연결이 끝나면 응답 종료)
        self.send_response(200)
        self.send_cors()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            for line in proc.stdout:
                self.wfile.write(line)
                self.wfile.flush()
            proc.wait()
            self.wfile.write(f"\n[종료] 프로그램이 끝났습니다. (코드 {proc.returncode})\n".encode("utf-8"))
        except (BrokenPipeError, ConnectionResetError):
            # 웹 화면을 닫거나 새로고침하면 실행도 중지
            kill_tree(proc)
        finally:
            state["proc"] = None
            print("[종료]")

    def log_message(self, format, *args):
        pass  # 요청마다 찍히는 기본 로그 숨김


def main():
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError:
        print(f"{PORT}번 포트를 사용할 수 없습니다. 실행 프로그램이 이미 켜져 있는지 확인하세요.")
        return
    print("=" * 56)
    print(" 서로이웃 실행 프로그램이 켜졌습니다.")
    print(f" 웹 화면: {WEB_URL}")
    print(" 사용하는 동안 이 창을 닫지 마세요. (종료: Ctrl+C)")
    print("=" * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if state["proc"]:
            kill_tree(state["proc"])


if __name__ == "__main__":
    main()
