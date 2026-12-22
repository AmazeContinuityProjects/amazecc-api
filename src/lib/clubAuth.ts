import crypto from 'crypto';
import { NextResponse } from "@/hono/next-compat";
import { verifyAmazeSession } from "@/lib/amazeId";
import { getDbPool } from "@/lib/db";

function getSecret(): string {
    const secret = process.env.ADMIN_SECRET;
    if (!secret) {
        throw new Error('ADMIN_SECRET environment variable is required');
    }
    return secret;
}

export interface ClubRole {
    club_id: string;
    role: string;
}

export interface ClubTokenPayload {
    vtop_id: string;
    clubs: ClubRole[];
    club_id: string;
    role: string;
    exp: number;
}

/**
 * Generates an HMAC SHA-256 signature for the given payload.
 */
// Admin and club tokens share ADMIN_SECRET, so each type signs with its own
// derived key. Without this, a club token verified as an admin token.
const TOKEN_TYPE = 'club';

function signingKey(): Buffer {
    return crypto.createHmac('sha256', getSecret()).update(`amazecc-token:${TOKEN_TYPE}`).digest();
}

function generateSignature(payload: string): string {
    return crypto
        .createHmac('sha256', signingKey())
        .update(payload)
        .digest('hex');
}

/**
 * Signs a club representative token.
 * Format: base64(payload).signature
 */
export function signClubToken(vtop_id: string, clubs: ClubRole[]): string {
    const payloadObj = {
        typ: TOKEN_TYPE,
        vtop_id,
        clubs,
        club_id: clubs[0]?.club_id || '',
        role: clubs[0]?.role || 'representative',
        exp: Date.now() + 1000 * 60 * 60 * 24 * 7 // 7 days expiration
    };
    
    const payloadStr = Buffer.from(JSON.stringify(payloadObj)).toString('base64');
    const signature = generateSignature(payloadStr);
    
    return `${payloadStr}.${signature}`;
}

/**
 * Verifies a token and returns the payload if valid and not expired.
 * Returns null if invalid or expired.
 */
export function verifyClubToken(token: string): ClubTokenPayload | null {
    try {
        const parts = token.split('.');
        if (parts.length !== 2) return null;
        
        const [payloadStr, signature] = parts;
        
        const expectedSignature = generateSignature(payloadStr);
        const isValid = crypto.timingSafeEqual(
            Buffer.from(signature, 'utf8'),
            Buffer.from(expectedSignature, 'utf8')
        );
        
        if (!isValid) return null;
        
        const payloadObj = JSON.parse(Buffer.from(payloadStr, 'base64').toString('utf8'));
        
        if (payloadObj.typ !== TOKEN_TYPE) return null;

        if (typeof payloadObj.exp !== 'number' || Date.now() > payloadObj.exp) {
            return null;
        }
        
        return payloadObj as ClubTokenPayload;
    } catch {
        return null;
    }
}

export function getClubTokenFromRequest(req: Request): string | null {
    const authHeader = req.headers.get('Authorization');
    if (authHeader?.startsWith('Bearer ')) {
        return authHeader.slice(7);
    }
    return null;
}

export async function verifyClubAuthFromRequest(req: Request): Promise<ClubTokenPayload | null> {
    const token = getClubTokenFromRequest(req);
    if (token) {
        return verifyClubToken(token);
    }
    return null;
}

/** Fetch the caller's club roles; super-club-rep wins when a club is listed twice. */
export async function fetchClubRoles(vtopRegNo: string): Promise<ClubRole[]> {
    const { rows } = await getDbPool().query(
        'SELECT DISTINCT club_id, role FROM club_representatives WHERE UPPER(vtop_id) = $1',
        [vtopRegNo.trim().toUpperCase()]
    );
    const clubs = new Map<string, ClubRole>();
    for (const { club_id, role } of rows as ClubRole[]) {
        if (!club_id) continue;
        if (!clubs.has(club_id) || role === 'super-club-rep') clubs.set(club_id, { club_id, role });
    }
    return [...clubs.values()];
}

export function clubUnauthorized(): NextResponse {
    return NextResponse.json({ success: false, error: 'Unauthorized Club Access' }, { status: 401 });
}

export function clubUnlinked(): NextResponse {
    return NextResponse.json(
        {
            success: false,
            error: 'vtop_link_required',
            message: 'Link your VTOP profile at auth.amazecc.com/account to use club admin.',
        },
        { status: 403 }
    );
}

/** Roles are read on every request, so removing a representative works at once. */
async function clubAuthFromAmazeId(req: Request): Promise<ClubTokenPayload | NextResponse> {
    const identity = await verifyAmazeSession(req);
    if (!identity) return clubUnauthorized();
    if (!identity.vtopRegNo) return clubUnlinked();
    const clubs = await fetchClubRoles(identity.vtopRegNo);
    if (!clubs.length) {
        return NextResponse.json(
            { success: false, error: 'not_a_club_rep', message: 'You do not represent any club' },
            { status: 403 }
        );
    }
    return {
        vtop_id: identity.vtopRegNo.trim().toUpperCase(),
        clubs,
        club_id: clubs[0].club_id,
        role: clubs[0].role,
        exp: Date.now() + 1000 * 60 * 60,
    };
}

export async function requireClubAuth(req: Promise<Request> | Request): Promise<ClubTokenPayload | NextResponse> {
    const request = await req;
    const payload = (await verifyClubAuthFromRequest(request)) ?? (await clubAuthFromAmazeId(request));
    if (payload instanceof NextResponse) return payload;

    const xClubId = request.headers.get('x-club-id') || request.headers.get('X-Club-Id');
    if (xClubId && payload.clubs) {
        const trimmedXClubId = String(xClubId).trim();
        const clubContext = payload.clubs.find(c => String(c.club_id).trim() === trimmedXClubId);
        
        if (clubContext) {
            payload.club_id = clubContext.club_id;
            payload.role = clubContext.role;
        } else if (payload.clubs.some(c => c.role === 'super-club-rep')) {
            payload.club_id = trimmedXClubId;
            payload.role = 'super-club-rep';
        } else {
            return NextResponse.json({ success: false, error: 'Unauthorized for this club' }, { status: 403 });
        }
    }

    return payload;
}
