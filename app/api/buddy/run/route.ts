import { spawn } from "node:child_process";
import path from "node:path";
import { getBuddyProcess, killProcessTree, setBuddyProcess } from "@/lib/buddyProcess";

type RunBody = { id?: string; pw?: string; keyword?: string; messages?: string[] };

// buddy_request.py 를 실행하고, 출력(로그)을 그대로 스트리밍
export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "1") {
    return Response.json({ error: "데모 사이트에서는 실제 신청을 실행할 수 없습니다." }, { status: 403 });
  }
  const { id, pw, keyword, messages } = (await request.json()) as RunBody;
  const cleanMessages = (messages ?? []).map((m) => m.trim()).filter(Boolean);

  if (!id?.trim() || !pw || !keyword?.trim() || cleanMessages.length === 0) {
    return Response.json({ error: "계정, 메시지, 키워드를 모두 선택/입력해 주세요." }, { status: 400 });
  }
  if (getBuddyProcess()) {
    return Response.json({ error: "이미 실행 중입니다. 먼저 중지해 주세요." }, { status: 409 });
  }

  const proc = spawn("py", ["-u", "buddy_request.py", "--json"], {
    cwd: path.join(process.cwd(), "naver_login"),
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    windowsHide: true,
  });
  setBuddyProcess(proc);

  // 비밀번호가 명령줄/로그에 남지 않도록 stdin 으로 전달
  proc.stdin.end(JSON.stringify({ id: id.trim(), pw, keyword: keyword.trim(), messages: cleanMessages }));

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };
      const finish = (text: string) => {
        if (closed) return;
        send(text);
        closed = true;
        setBuddyProcess(null);
        controller.close();
      };

      proc.stdout.setEncoding("utf8");
      proc.stderr.setEncoding("utf8");
      proc.stdout.on("data", send);
      proc.stderr.on("data", send);
      proc.on("error", (err) => finish(`\n[오류] 실행하지 못했습니다: ${err.message}\n`));
      proc.on("close", (code) => finish(`\n[종료] 프로그램이 끝났습니다. (코드 ${code ?? "중지됨"})\n`));
    },
    // 브라우저 탭을 닫거나 새로고침하면 프로세스도 종료
    cancel() {
      killProcessTree(proc);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
