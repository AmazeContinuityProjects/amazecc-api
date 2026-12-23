import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from "@/lib/db";
import { requireAdminAuth } from "@/lib/auth";
import { publicErrorMessage } from "@/lib/publicError";

const KEY = "intro_song";

type IntroSongRule = {
  id: string;
  enabled: boolean;
  title?: string;
  src: string;
  startSeconds?: number;
  registerNumbers?: string[];
  applicationNumbers?: string[];
};

type IntroSongConfig = {
  enabled: boolean;
  songs: IntroSongRule[];
};

function normalizeConfig(raw: any): IntroSongConfig {
  const songs = Array.isArray(raw?.songs) ? raw.songs : [];
  return {
    enabled: raw?.enabled !== false,
    songs: songs
      .filter((s: any) => s && typeof s === "object" && typeof s.src === "string" && s.src.trim())
      .map((s: any, i: number) => ({
        id: typeof s.id === "string" && s.id.trim() ? s.id.trim() : `song-${i + 1}`,
        enabled: s.enabled !== false,
        title: typeof s.title === "string" ? s.title : "",
        src: String(s.src).trim(),
        startSeconds: Number.isFinite(Number(s.startSeconds)) ? Number(s.startSeconds) : 0,
        registerNumbers: Array.isArray(s.registerNumbers)
          ? s.registerNumbers.map((v: any) => String(v).trim().toUpperCase()).filter(Boolean)
          : [],
        applicationNumbers: Array.isArray(s.applicationNumbers)
          ? s.applicationNumbers.map((v: any) => String(v).trim().toUpperCase()).filter(Boolean)
          : [],
      })),
  };
}

async function ensureTable(pool: any) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT now()
    )
  `);
}

export async function GET(req: Request) {
  const authResult = await requireAdminAuth(req);
  if (authResult instanceof NextResponse) return authResult;
  try {
    const pool = getDbPool();
    await ensureTable(pool);
    const res = await pool.query(`SELECT value, updated_at FROM app_config WHERE key = $1`, [KEY]);
    const row = res.rows[0];
    return NextResponse.json({
      success: true,
      config: normalizeConfig(row?.value ?? { enabled: false, songs: [] }),
      updatedAt: row?.updated_at ?? null,
    });
  } catch (err: unknown) {
    return NextResponse.json({ success: false, error: publicErrorMessage(err) }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  const authResult = await requireAdminAuth(req);
  if (authResult instanceof NextResponse) return authResult;
  try {
    const body = await req.json().catch(() => ({}));
    const config = normalizeConfig(body?.config ?? body);
    const pool = getDbPool();
    await ensureTable(pool);
    await pool.query(`
      INSERT INTO app_config (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()
    `, [KEY, JSON.stringify(config)]);
    return NextResponse.json({ success: true, config });
  } catch (err: unknown) {
    return NextResponse.json({ success: false, error: publicErrorMessage(err) }, { status: 500 });
  }
}
