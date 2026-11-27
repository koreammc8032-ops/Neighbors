import { spawn, type ChildProcess } from "node:child_process";

// 개발 서버가 코드를 다시 불러와도 실행 중인 프로세스를 잃지 않도록 globalThis에 보관
const store = globalThis as unknown as { buddyProc?: ChildProcess | null };

export function getBuddyProcess() {
  return store.buddyProc ?? null;
}

export function setBuddyProcess(proc: ChildProcess | null) {
  store.buddyProc = proc;
}

// Windows: py → python → chromedriver → chrome 까지 프로세스 트리 전체 종료
export function killProcessTree(proc: ChildProcess) {
  if (proc.pid === undefined || proc.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true });
  } else {
    proc.kill("SIGTERM");
  }
}
