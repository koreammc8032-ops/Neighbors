import { getBuddyProcess, killProcessTree } from "@/lib/buddyProcess";

export async function POST() {
  const proc = getBuddyProcess();
  if (!proc) return Response.json({ stopped: false, message: "실행 중인 작업이 없습니다." });
  killProcessTree(proc);
  return Response.json({ stopped: true });
}
