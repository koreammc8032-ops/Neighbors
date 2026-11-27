"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

/* ───────────── 저장소 (이 브라우저의 localStorage) ───────────── */

type Account = { key: string; naverId: string; pw: string };
type Message = { key: string; text: string };
type LogKind = "info" | "success" | "error" | "system";
type LogLine = { key: number; text: string; kind: LogKind; time: string };

const EMPTY_ACCOUNTS: Account[] = [];
const DEFAULT_MESSAGES: Message[] = [{ key: "default", text: "안녕하세요!" }];
const DEFAULT_CHECKED: string[] = ["default"];
const LOCAL_EVENT = "buddy-local-storage";
// Vercel 배포본은 접속한 사람 PC의 실행 프로그램(agent)으로 실행 (next.config.ts 참고)
const USE_AGENT = process.env.NEXT_PUBLIC_USE_AGENT === "1";
const API_BASE = USE_AGENT ? "http://127.0.0.1:8765" : "/api/buddy";
const REPO_URL = "https://github.com/koreammc8032-ops/Neighbors";
const ZIP_URL = `${REPO_URL}/archive/refs/heads/main.zip`;

type AgentStatus = "checking" | "connected" | "disconnected";

function api(path: string, init?: RequestInit) {
  // 크롬 Local Network Access: https 페이지에서 127.0.0.1 호출 시 'loopback' 선언 필요
  const options = USE_AGENT ? { ...init, targetAddressSpace: "loopback" } : init;
  return fetch(`${API_BASE}${path}`, options as RequestInit);
}

function useStored<T>(storageKey: string, initial: T) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const handler = (e: Event) => {
        if (!(e instanceof StorageEvent) || e.key === storageKey) onChange();
      };
      window.addEventListener("storage", handler);
      window.addEventListener(LOCAL_EVENT, handler);
      return () => {
        window.removeEventListener("storage", handler);
        window.removeEventListener(LOCAL_EVENT, handler);
      };
    },
    [storageKey],
  );
  const raw = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(storageKey),
    () => null,
  );
  const value = useMemo<T>(() => (raw === null ? initial : (JSON.parse(raw) as T)), [raw, initial]);

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      const current = localStorage.getItem(storageKey);
      const prev = current === null ? initial : (JSON.parse(current) as T);
      const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      localStorage.setItem(storageKey, JSON.stringify(resolved));
      window.dispatchEvent(new Event(LOCAL_EVENT));
    },
    [storageKey, initial],
  );
  return [value, setValue] as const;
}

const newKey = () => Math.random().toString(36).slice(2, 10);
const nowTime = () => new Date().toLocaleTimeString("ko-KR", { hour12: false });

function classify(text: string): LogKind {
  if (text.startsWith("[종료]") || text.startsWith("[시작]")) return "system";
  if (/실패|오류|Error|Traceback|초과/.test(text)) return "error";
  if (/신청 완료|로그인 확인|벗어났습니다|완료:/.test(text)) return "success";
  return "info";
}

/* ───────────── 메인 화면 ───────────── */

export default function BuddyApp() {
  const [accounts, setAccounts] = useStored<Account[]>("buddy.accounts", EMPTY_ACCOUNTS);
  const [selectedAccount, setSelectedAccount] = useStored<string>("buddy.selectedAccount", "");
  const [messages, setMessages] = useStored<Message[]>("buddy.messages", DEFAULT_MESSAGES);
  const [checkedMessages, setCheckedMessages] = useStored<string[]>("buddy.checkedMessages", DEFAULT_CHECKED);
  const [keyword, setKeyword] = useStored<string>("buddy.keyword", "");

  const [logs, setLogs] = useState<LogLine[]>([]);
  const [running, setRunning] = useState(false);
  const logKey = useRef(0);
  const [agent, setAgent] = useState<AgentStatus>(USE_AGENT ? "checking" : "connected");

  // 실행 프로그램이 켜져 있는지 3초마다 확인
  useEffect(() => {
    if (!USE_AGENT) return;
    let alive = true;
    const check = () =>
      api("/health")
        .then((r) => r.ok, () => false)
        .then((ok) => alive && setAgent(ok ? "connected" : "disconnected"));
    check();
    const timer = setInterval(check, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const addLog = useCallback((text: string, kind?: LogKind) => {
    setLogs((prev) => {
      const line = { key: logKey.current++, text, kind: kind ?? classify(text), time: nowTime() };
      return [...prev, line].slice(-1000);
    });
  }, []);

  const account = accounts.find((a) => a.key === selectedAccount);
  const activeMessages = messages.filter((m) => checkedMessages.includes(m.key));
  const canStart =
    !running && agent === "connected" && !!account && activeMessages.length > 0 && keyword.trim().length > 0;

  // 로그에서 진행 상황 계산: "[3/10] blogId: 신청 완료"
  const progress = useMemo(() => {
    let done = 0, total = 0, success = 0, fail = 0;
    for (const { text } of logs) {
      const m = text.match(/^\[(\d+)\/(\d+)\]/);
      if (!m) continue;
      done = Number(m[1]);
      total = Number(m[2]);
      if (text.includes("신청 완료")) success++;
      else if (text.includes("실패")) fail++;
    }
    return { done, total, success, fail };
  }, [logs]);

  async function start() {
    if (!canStart || !account) return;
    setLogs([]);
    setRunning(true);
    addLog(`[시작] 계정 ${account.naverId} · 키워드 "${keyword.trim()}" · 메시지 ${activeMessages.length}개`, "system");
    try {
      const res = await api("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: account.naverId,
          pw: account.pw,
          keyword,
          messages: activeMessages.map((m) => m.text),
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        addLog(data.error ?? `요청 실패 (${res.status})`, "error");
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        lines.filter((l) => l.trim()).forEach((l) => addLog(l));
      }
      if (buffer.trim()) addLog(buffer);
    } catch (err) {
      addLog(`연결 오류: ${(err as Error).message}`, "error");
    } finally {
      setRunning(false);
    }
  }

  async function stop() {
    await api("/stop", { method: "POST" }).catch(() => undefined);
    addLog("[중지] 중지 요청을 보냈습니다.", "system");
  }

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 md:px-8">
      <Header running={running} />
      {USE_AGENT && <AgentBanner status={agent} />}

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <AccountsCard
            accounts={accounts}
            selected={selectedAccount}
            onSelect={setSelectedAccount}
            onAdd={(naverId, pw) => {
              const key = newKey();
              setAccounts((prev) => [...prev, { key, naverId, pw }]);
              setSelectedAccount(key);
            }}
            onRemove={(key) => setAccounts((prev) => prev.filter((a) => a.key !== key))}
            disabled={running}
          />
          <MessagesCard
            messages={messages}
            checked={checkedMessages}
            onToggle={(key) =>
              setCheckedMessages((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
            }
            onAdd={(text) => {
              const key = newKey();
              setMessages((prev) => [...prev, { key, text }]);
              setCheckedMessages((prev) => [...prev, key]);
            }}
            onRemove={(key) => {
              setMessages((prev) => prev.filter((m) => m.key !== key));
              setCheckedMessages((prev) => prev.filter((k) => k !== key));
            }}
            disabled={running}
          />
          <RunCard
            keyword={keyword}
            onKeyword={setKeyword}
            canStart={canStart}
            running={running}
            onStart={start}
            onStop={stop}
            missing={[
              agent !== "connected" && "실행 프로그램 연결",
              !account && "계정",
              activeMessages.length === 0 && "메시지",
              !keyword.trim() && "키워드",
            ].filter(
              (v): v is string => Boolean(v),
            )}
          />
        </div>

        <LogPanel logs={logs} running={running} progress={progress} onClear={() => setLogs([])} />
      </div>
    </main>
  );
}

/* ───────────── 공통 UI ───────────── */

function Header({ running }: { running: boolean }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-sm font-semibold tracking-wide text-emerald-600">BLOG BUDDY</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-zinc-900">서로이웃 자동 신청</h1>
        <p className="mt-2 text-[15px] text-zinc-500">키워드로 블로그를 찾고, 저장한 메시지로 서로이웃을 신청합니다.</p>
      </div>
      <motion.div
        layout
        className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium ${
          running ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-zinc-200 bg-white text-zinc-500"
        }`}
      >
        <span className="relative flex h-2 w-2">
          {running && (
            <motion.span
              className="absolute inline-flex h-full w-full rounded-full bg-emerald-400"
              animate={{ scale: [1, 2.2], opacity: [0.7, 0] }}
              transition={{ duration: 1.2, repeat: Infinity }}
            />
          )}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${running ? "bg-emerald-500" : "bg-zinc-300"}`} />
        </span>
        {running ? "실행 중" : "대기 중"}
      </motion.div>
    </header>
  );
}

function AgentBanner({ status }: { status: AgentStatus }) {
  if (status === "connected") {
    return (
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="mt-6 flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-[14px] text-emerald-800"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        <span>
          <span className="font-semibold">실행 프로그램 연결됨</span> · 시작하면 이 PC에서 크롬이 열려 실제로 신청합니다.
        </span>
      </motion.div>
    );
  }

  const steps = [
    <>
      <a href="https://www.python.org/downloads/" target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">
        Python
      </a>
      과 크롬을 설치합니다. (Python 설치 시 &quot;Add python.exe to PATH&quot; 체크)
    </>,
    <>
      <a href={ZIP_URL} className="font-semibold underline underline-offset-2">
        실행 프로그램 ZIP
      </a>
      을 내려받아 압축을 풉니다.
    </>,
    <>
      <b>naver_login</b> 폴더의 <b>start_agent.bat</b>을 더블클릭하고, 열린 검은 창은 켜 둡니다.
    </>,
    <>크롬이 &quot;이 기기의 앱 접근&quot; 권한을 물으면 <b>허용</b>을 누릅니다.</>,
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-amber-900"
    >
      <p className="text-[14px] font-semibold">
        {status === "checking" ? "실행 프로그램 확인 중…" : "이 PC의 실행 프로그램이 꺼져 있습니다"}
      </p>
      <p className="mt-1 text-[13px] text-amber-800">
        실제 신청은 내 PC에서 크롬을 띄워 진행합니다. 처음 한 번만 아래처럼 준비하면, 이후엔 실행 프로그램만 켜고 이 페이지를 쓰면 됩니다.
      </p>
      <ol className="mt-3 grid gap-1.5 text-[13px] leading-relaxed sm:grid-cols-2">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-900 text-[11px] font-semibold text-amber-50">
              {i + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12px] text-amber-700">
        켜 두었는데도 연결되지 않으면 주소창 왼쪽 아이콘 → 사이트 설정에서 로컬 네트워크 접근을 허용해 주세요.
      </p>
    </motion.div>
  );
}

function Card({ title, desc, step, children }: { title: string; desc: string; step: number; children: React.ReactNode }) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: step * 0.06 }}
      className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]"
    >
      <div className="mb-4 flex items-start gap-3">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-semibold text-white">
          {step}
        </span>
        <div>
          <h2 className="text-[15px] font-semibold text-zinc-900">{title}</h2>
          <p className="mt-0.5 text-[13px] text-zinc-500">{desc}</p>
        </div>
      </div>
      {children}
    </motion.section>
  );
}

const inputClass =
  "w-full rounded-xl border border-zinc-200 bg-zinc-50/60 px-3.5 py-2.5 text-[14px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-500/10 disabled:opacity-50";

function RemoveButton({ onClick, label, disabled }: { onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-red-50 hover:text-red-500 disabled:pointer-events-none disabled:opacity-40"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
  );
}

const listItemMotion = {
  layout: true,
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto" },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.2 },
} as const;

/* ───────────── 1. 계정 ───────────── */

function AccountsCard(props: {
  accounts: Account[];
  selected: string;
  onSelect: (key: string) => void;
  onAdd: (naverId: string, pw: string) => void;
  onRemove: (key: string) => void;
  disabled: boolean;
}) {
  const [naverId, setNaverId] = useState("");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!naverId.trim() || !pw) return;
    props.onAdd(naverId.trim(), pw);
    setNaverId("");
    setPw("");
  }

  return (
    <Card step={1} title="네이버 계정" desc="여러 계정을 저장하고 사용할 계정 하나를 선택하세요.">
      <form onSubmit={add} className="grid gap-2">
        <input className={inputClass} placeholder="아이디" value={naverId} onChange={(e) => setNaverId(e.target.value)} autoComplete="off" />
        <div className="relative">
          <input
            className={`${inputClass} pr-16`}
            placeholder="비밀번호"
            type={showPw ? "text" : "password"}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoComplete="new-password"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100"
          >
            {showPw ? "숨기기" : "보기"}
          </button>
        </div>
        <button
          type="submit"
          disabled={!naverId.trim() || !pw}
          className="rounded-xl bg-zinc-900 py-2.5 text-[14px] font-semibold text-white transition hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-400"
        >
          계정 저장
        </button>
      </form>

      <ul className="mt-3">
        <AnimatePresence initial={false}>
          {props.accounts.map((a) => {
            const active = a.key === props.selected;
            return (
              <motion.li key={a.key} {...listItemMotion} className="overflow-hidden">
                <div
                  className={`mt-2 flex items-center gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                    active ? "border-emerald-500 bg-emerald-50/60" : "border-zinc-200 hover:border-zinc-300"
                  }`}
                >
                  <label className="flex flex-1 cursor-pointer items-center gap-3">
                    <input
                      type="radio"
                      name="account"
                      checked={active}
                      onChange={() => props.onSelect(a.key)}
                      disabled={props.disabled}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span className="text-[14px] font-medium text-zinc-900">{a.naverId}</span>
                    <span className="text-[13px] tracking-widest text-zinc-400">{"•".repeat(Math.min(a.pw.length, 10))}</span>
                  </label>
                  <RemoveButton label={`${a.naverId} 삭제`} onClick={() => props.onRemove(a.key)} disabled={props.disabled} />
                </div>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {props.accounts.length === 0 && <p className="mt-3 text-center text-[13px] text-zinc-400">저장된 계정이 없습니다.</p>}
      <p className="mt-3 text-[12px] leading-relaxed text-zinc-400">
        계정은 이 PC의 브라우저(localStorage)에만 저장되며 외부로 전송되지 않습니다.
      </p>
    </Card>
  );
}

/* ───────────── 2. 메시지 ───────────── */

function MessagesCard(props: {
  messages: Message[];
  checked: string[];
  onToggle: (key: string) => void;
  onAdd: (text: string) => void;
  onRemove: (key: string) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState("");

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    props.onAdd(text.trim());
    setText("");
  }

  return (
    <Card step={2} title="서로이웃 메시지" desc="체크한 메시지 중 하나를 블로그마다 무작위로 사용합니다.">
      <form onSubmit={add} className="flex gap-2">
        <input className={inputClass} placeholder="예) 안녕하세요! 글 잘 보고 갑니다." value={text} onChange={(e) => setText(e.target.value)} maxLength={100} />
        <button
          type="submit"
          disabled={!text.trim()}
          className="shrink-0 rounded-xl bg-zinc-900 px-4 text-[14px] font-semibold text-white transition hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-400"
        >
          추가
        </button>
      </form>

      <ul className="mt-1">
        <AnimatePresence initial={false}>
          {props.messages.map((m) => {
            const on = props.checked.includes(m.key);
            return (
              <motion.li key={m.key} {...listItemMotion} className="overflow-hidden">
                <div
                  className={`mt-2 flex items-center gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                    on ? "border-emerald-500 bg-emerald-50/60" : "border-zinc-200 hover:border-zinc-300"
                  }`}
                >
                  <label className="flex flex-1 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => props.onToggle(m.key)}
                      disabled={props.disabled}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span className="text-[14px] text-zinc-800">{m.text}</span>
                  </label>
                  <RemoveButton label="메시지 삭제" onClick={() => props.onRemove(m.key)} disabled={props.disabled} />
                </div>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {props.messages.length === 0 && <p className="mt-3 text-center text-[13px] text-zinc-400">저장된 메시지가 없습니다.</p>}
    </Card>
  );
}

/* ───────────── 3. 키워드 + 실행 ───────────── */

function RunCard(props: {
  keyword: string;
  onKeyword: (v: string) => void;
  canStart: boolean;
  running: boolean;
  onStart: () => void;
  onStop: () => void;
  missing: string[];
}) {
  return (
    <Card step={3} title="검색 키워드" desc="네이버에서 이 키워드로 검색된 블로그에 신청합니다.">
      <input
        className={inputClass}
        placeholder="예) 남자립밤"
        value={props.keyword}
        onChange={(e) => props.onKeyword(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && props.canStart && props.onStart()}
        disabled={props.running}
      />
      <div className="mt-4">
        <AnimatePresence mode="wait" initial={false}>
          {props.running ? (
            <motion.button
              key="stop"
              type="button"
              onClick={props.onStop}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              whileTap={{ scale: 0.98 }}
              className="w-full rounded-xl bg-red-500 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-red-600"
            >
              중지
            </motion.button>
          ) : (
            <motion.button
              key="start"
              type="button"
              onClick={props.onStart}
              disabled={!props.canStart}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              whileTap={props.canStart ? { scale: 0.98 } : undefined}
              className="w-full rounded-xl bg-emerald-600 py-3 text-[15px] font-semibold text-white shadow-[0_6px_20px_-6px_rgba(5,150,105,0.6)] transition-colors hover:bg-emerald-700 disabled:bg-zinc-200 disabled:text-zinc-400 disabled:shadow-none"
            >
              서로이웃 신청 시작
            </motion.button>
          )}
        </AnimatePresence>
        {!props.running && props.missing.length > 0 && (
          <p className="mt-2 text-center text-[12px] text-zinc-400">{props.missing.join(", ")}을(를) 선택/입력해 주세요.</p>
        )}
      </div>
    </Card>
  );
}

/* ───────────── 4. 실시간 로그 ───────────── */

const kindStyle: Record<LogKind, string> = {
  info: "text-zinc-300",
  success: "text-emerald-400",
  error: "text-red-400",
  system: "text-sky-300",
};

function LogPanel(props: {
  logs: LogLine[];
  running: boolean;
  progress: { done: number; total: number; success: number; fail: number };
  onClear: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { done, total, success, fail } = props.progress;
  const percent = total ? Math.round((done / total) * 100) : 0;

  // 새 로그가 오면 맨 아래로
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [props.logs.length]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.1 }}
      className="flex min-h-[560px] flex-col overflow-hidden rounded-2xl bg-zinc-950 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.5)] lg:sticky lg:top-6 lg:h-[calc(100vh-3rem)]"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="text-[14px] font-semibold text-white">실시간 로그</span>
          {props.running && (
            <motion.span
              className="h-1.5 w-1.5 rounded-full bg-emerald-400"
              animate={{ opacity: [1, 0.2, 1] }}
              transition={{ duration: 1, repeat: Infinity }}
            />
          )}
        </div>
        <button
          type="button"
          onClick={props.onClear}
          disabled={props.running || props.logs.length === 0}
          className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-30"
        >
          지우기
        </button>
      </div>

      <div className="grid grid-cols-3 gap-px border-b border-white/10 bg-white/10">
        {[
          { label: "진행", value: total ? `${done} / ${total}` : "-" , color: "text-white" },
          { label: "성공", value: success, color: "text-emerald-400" },
          { label: "실패", value: fail, color: "text-red-400" },
        ].map((s) => (
          <div key={s.label} className="bg-zinc-950 px-5 py-3">
            <p className="text-[11px] font-medium text-zinc-500">{s.label}</p>
            <p className={`mt-0.5 text-lg font-semibold tabular-nums ${s.color}`}>{s.value}</p>
          </div>
        ))}
      </div>
      <div className="h-0.5 bg-white/5">
        <motion.div className="h-full bg-emerald-500" animate={{ width: `${percent}%` }} transition={{ duration: 0.4 }} />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 text-[13px] leading-6">
        {props.logs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-[13px] text-zinc-600">
            시작 버튼을 누르면 진행 상황이 여기에 표시됩니다.
          </div>
        ) : (
          props.logs.map((l) => (
            <motion.div
              key={l.key}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.18 }}
              className="flex gap-3"
            >
              <span className="shrink-0 tabular-nums text-zinc-600">{l.time}</span>
              <span className={`whitespace-pre-wrap break-all ${kindStyle[l.kind]}`}>{l.text}</span>
            </motion.div>
          ))
        )}
      </div>
    </motion.section>
  );
}
