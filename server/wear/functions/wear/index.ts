// 시계 기록 받기 (Supabase Edge Function · verify_jwt=false) — docs/WEAR-CLOUD.md
// POST { action: "pair_start", label }          → 시계 화면에 띄울 여섯 자리 숫자
// POST { action: "pair_poll", secret }          → 본인이 허락했으면 기기 토큰 (한 번만)
// POST { action: "push", rows } + Bearer 토큰   → 10초 칸 저장 (같은 칸은 한 줄)
// POST { action: "push_signal", rows } + Bearer → 휴대폰 신호 1분 칸 저장 (server/wear/signals.sql)
// 여기서는 모양과 크기만 거르고, 허락·저장은 DB 함수(server/wear/schema.sql · fixes.sql)가 합니다. 읽는 길은 없습니다. 기록·토큰을 로그에 남기지 않습니다.
const ORIGINS = ["https://hyunjeongshin83.github.io"];   // 기록 화면(PC 파일 올리기)에서만. 시계는 Origin 이 없습니다
const MAX_BYTES = 256 * 1024;
const STATUS: Record<string, number> = { token: 401, expired: 410, busy: 429, rows: 400, full: 507 };

// 연결 시작은 로그인 전이라 누구나 부를 수 있습니다. 한 곳에서 자리를 다 채우지 못하게 주소마다 10분에 6번 (이 함수의 메모리에만 잠깐 두고 적지 않음)
const starts = new Map<string, number[]>();
function tooMany(ip: string, now = Date.now()): boolean {
  if (!ip) return false;   // 주소를 모르면 모두를 한 사람으로 묶지 않습니다
  if (starts.size > 5000) starts.clear();
  const a = (starts.get(ip) ?? []).filter((t) => now - t < 600_000);
  if (a.length >= 6) return true;
  a.push(now); starts.set(ip, a); return false;
}

async function rpc(fn: string, args: unknown) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) { await r.body?.cancel(); throw new Error(`${fn} ${r.status}`); }
  return await r.json() as Record<string, unknown>;
}

// 길이를 적지 않은 요청도 한도에서 끊습니다
async function readBody(req: Request): Promise<string | null> {
  const rd = req.body?.getReader(); if (!rd) return "";
  const parts: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    n += value.length; if (n > MAX_BYTES) { await rd.cancel(); return null; }
    parts.push(value);
  }
  return await new Blob(parts).text();
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Origin" };
  if (origin && ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "authorization, content-type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  if (origin && !ORIGINS.includes(origin)) return json({ ok: false, error: "origin" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);

  const text = await readBody(req);
  if (text === null) return json({ ok: false, error: "too_large" }, 413);
  let b: Record<string, unknown>;
  try { b = JSON.parse(text); if (!b || typeof b !== "object" || Array.isArray(b)) throw 0; } catch { return json({ ok: false, error: "json" }, 400); }

  try {
    let out: Record<string, unknown>;
    if (b.action === "pair_start" && tooMany((req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim())) return json({ ok: false, error: "busy" }, 429);
    if (b.action === "pair_start") out = await rpc("wear_pair_start", { p_label: typeof b.label === "string" ? b.label : "" });
    else if (b.action === "pair_poll") out = await rpc("wear_pair_poll", { p_secret: typeof b.secret === "string" ? b.secret.slice(0, 128) : "" });
    else if (b.action === "push" || b.action === "push_signal") {
      const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
      if (!m) return json({ ok: false, error: "token" }, 401);
      out = await rpc(b.action === "push" ? "wear_ingest" : "wear_signal_ingest", { p_token: m[1], p_rows: b.rows ?? null });
    } else return json({ ok: false, error: "action" }, 400);
    return json(out, out.ok === true ? 200 : STATUS[String(out.error)] ?? 400);
  } catch (e) {
    console.error("wear", e instanceof Error ? e.message : "error");   // 함수 이름과 상태 번호뿐
    return json({ ok: false, error: "server" }, 500);
  }
});
