import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from "@/lib/db";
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

function norm(v: string | null): string {
  return String(v ?? "").trim().toUpperCase();
}

function matches(rule: IntroSongRule, registerNo: string, applicationNumber: string): boolean {
  if (!rule.enabled) return false;
  const regHit = registerNo && (rule.registerNumbers ?? []).includes(registerNo);
  const appHit = applicationNumber && (rule.applicationNumbers ?? []).includes(applicationNumber);
  return Boolean(regHit || appHit);
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const registerNo = norm(url.searchParams.get("registerNo") || url.searchParams.get("regNo"));
    const applicationNumber = norm(url.searchParams.get("applicationNumber") || url.searchParams.get("appNo"));

    const pool = getDbPool();
    const res = await pool.query(`SELECT value FROM app_config WHERE key = $1`, [KEY]);
    const config = normalizeConfig(res.rows[0]?.value ?? { enabled: false, songs: [] });

    if (!config.enabled) {
      return NextResponse.json({ success: true, enabled: false, song: null });
    }

    if (!registerNo && !applicationNumber) {
      return NextResponse.json({ success: true, enabled: true, song: null });
    }

    const match = config.songs.find((s) => matches(s, registerNo, applicationNumber)) ?? null;
    return NextResponse.json({
      success: true,
      enabled: true,
      song: match
        ? { id: match.id, title: match.title ?? "", src: match.src, startSeconds: match.startSeconds ?? 0 }
        : null,
    });
  } catch (err: unknown) {
    return NextResponse.json({ success: false, error: publicErrorMessage(err) }, { status: 500 });
  }
}
