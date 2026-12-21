import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from '@/lib/db';
import { attr, loadHtml, nextElement, select, selectFirst, selectText, text } from '@/lib/html/parsec';
import { vitUrl } from '@/lib/upstreamUrl';
import { checkRateLimit, rateLimitResponse, getClientIp } from '@/lib/rateLimit';
import https from 'https';
import { vitHttpsAgent } from "@/lib/vitTls";

const vitAgent = vitHttpsAgent();

export const dynamic = 'force-dynamic';

interface RosterFaculty {
  id: string;
  name: string;
  designation: string;
  imageUrl: string;
  profileUrl: string;
  email: string;
  employeeId: string;
  intercom: string;
}

function fetchHtml(url: string, redirects = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    if (redirects > 3) {
      reject(new Error('Too many redirects'));
      return;
    }

    // The entry URL comes from the database and each hop can be aimed
    // elsewhere by a Location header, so re-check every request against the
    // VIT allow-list rather than only the first one.
    let safeUrl: string;
    try {
      safeUrl = vitUrl(url);
    } catch (err: unknown) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    const req = https.get(safeUrl, { agent: vitAgent, timeout: 8000 }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, safeUrl).toString();
        fetchHtml(next, redirects + 1).then(resolve, reject);
        return;
      }
      const ctype = res.headers['content-type'] || '';
      if (!ctype.includes('html') && !ctype.includes('text')) {
        res.resume();
        reject(new Error(`URL is not HTML (${ctype})`));
        return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    });
    req.on('error', err => reject(err));
    req.on('timeout', () => { req.destroy(); reject(new Error('fetchHtml timeout')); });
  });
}

/**
 * Runs all three roster parsers against a page's HTML:
 * 1. New VIT Person Grid layout (article.vit-person-card)
 * 2. Elementor Grid (article.exad-post-grid-three)
 * 3. Legacy VIT page layout (.member-item, .staff-member, ...)
 */
function extractFaculties(html: string): RosterFaculty[] {
  const doc = loadHtml(html);
  const faculties: RosterFaculty[] = [];

  // 1. Primary Parser: New VIT Person Grid layout (article.vit-person-card)
  select(doc, 'article.vit-person-card').forEach((el, i) => {
    const imgLink = selectFirst(el, 'a.vit-person-image');
    const nameFromAttr = attr(imgLink, 'aria-label') || '';
    const nameFromText = selectText(el, '.vit-person-name');
    const name = (nameFromAttr || nameFromText).trim();
    if (!name) return;

    const chennaiProfileUrl = attr(imgLink, 'href') || attr(selectFirst(el, 'a.vit-view-profile'), 'href') || '';
    const designation = selectText(el, '.vit-designation') || 'Faculty';
    const imgEl = selectFirst(el, 'img');
    const img = attr(imgEl, 'src') || attr(imgEl, 'data-src') || '';

    // Try extracting employee ID from image URL or profile URL if numeric
    const imgIdMatch = img.match(/(?:uploads\/\d{4}\/\d{2}\/)(\d{3,})/);
    const urlIdMatch = chennaiProfileUrl.match(/\/(\d{3,})\/?$/);
    const employeeId = imgIdMatch ? imgIdMatch[1] : (urlIdMatch ? urlIdMatch[1] : '');

    faculties.push({
      id: employeeId || `card-${i}`,
      name,
      designation,
      imageUrl: img,
      profileUrl: employeeId ? `https://directorycc.vit.ac.in/faculty/${employeeId}` : chennaiProfileUrl,
      email: '',
      employeeId,
      intercom: ''
    });
  });

  // 2. Fallback Parser: Elementor Grid (article.exad-post-grid-three)
  if (faculties.length === 0) {
    select(doc, 'article.exad-post-grid-three').forEach((el, i) => {
      const titleEl = selectFirst(el, 'a.exad-post-grid-title');
      const name = text(titleEl);
      if (!name) return;

      const chennaiProfileUrl = attr(titleEl, 'href') || '';
      const designation = selectText(el, '.exad-post-grid-category a') || 'Faculty';
      const img = attr(selectFirst(el, 'figure.exad-post-grid-thumbnail img'), 'src') || '';

      const idMatch = img.match(/(?:uploads\/\d{4}\/\d{2}\/)(\d{3,})/);
      const employeeId = idMatch ? idMatch[1] : '';
      const profileUrl = employeeId
        ? `https://directorycc.vit.ac.in/faculty/${employeeId}`
        : chennaiProfileUrl;

      faculties.push({
        id: employeeId || `exad-${i}`,
        name,
        designation,
        imageUrl: img,
        profileUrl,
        email: '',
        employeeId,
        intercom: ''
      });
    });
  }

  // 3. Fallback Parser: Legacy VIT page layout
  if (faculties.length === 0) {
    select(doc, '.member-item, .staff-member, .vc_col-sm-3, .vc_col-sm-4').forEach((el, i) => {
      const nameEl = selectFirst(el, 'h3, h4');
      const name = text(nameEl);
      if (!name) return;

      const next = nameEl ? nextElement(nameEl) : undefined;
      const designationEl = next && next.matches('h4, p, h5') ? next : undefined;
      const designation = text(designationEl) || 'Faculty';
      const img = attr(selectFirst(el, 'img'), 'src') || '';
      const profileUrl = attr(selectFirst(el, 'a'), 'href') || '';
      const textContent = el.textContent;

      const emailMatch = textContent.match(/[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,4}/);
      const empIdMatch = textContent.match(/Employee ID\s*(\d+)/i);
      const intercomMatch = textContent.match(/Intercom\s*([\d\s]+)/i);
      const employeeId = empIdMatch ? empIdMatch[1] : '';

      faculties.push({
        id: employeeId || `legacy-${i}`,
        name,
        designation,
        imageUrl: img,
        profileUrl,
        email: emailMatch ? emailMatch[0] : '',
        employeeId,
        intercom: intercomMatch ? intercomMatch[1].trim() : ''
      });
    });
  }

  return faculties;
}

/**
 * Discovers a dedicated faculty listing subpage from a school page's own links
 * (e.g. ".../scope-faculty/" from ".../school-of-computer-science-and-engineering-scope/").
 * Same-origin links whose path ends in "faculty" are considered, preferring ones
 * under the current page's directory.
 */
function findFacultySubpage(pageUrl: string, html: string): string | null {
  const base = new URL(pageUrl);
  const self = base.pathname.replace(/\/+$/, '');
  const parent = base.origin + self + '/';
  const candidates = new Set<string>();

  const doc = loadHtml(html);
  for (const el of select(doc, 'a[href]')) {
    const href = attr(el, 'href') || '';
    if (!href.toLowerCase().includes('faculty')) continue;
    try {
      const u = new URL(href, base);
      if (u.origin !== base.origin) continue;
      const path = u.pathname.replace(/\/+$/, '');
      const last = path.split('/').filter(Boolean).pop() || '';
      const isBareFaculty = path === '/faculty';
      if ((last.endsWith('-faculty') || last === 'faculty') && !isBareFaculty) {
        candidates.add(u.toString());
      }
    } catch {
      /* ignore malformed hrefs */
    }
  }

  const ranked = [...candidates].sort((a, b) => {
    const aIn = a.startsWith(parent) ? 0 : 1;
    const bIn = b.startsWith(parent) ? 0 : 1;
    return aIn - bIn;
  });
  return ranked[0] ?? null;
}

export async function POST(req: Request) {
  // Unauthenticated (the app's faculty tab falls back to it), and each call
  // makes up to two outbound fetches, so cap it per IP.
  const rl = checkRateLimit(`faculty-scrape:${getClientIp(req)}`, 10, 60000);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

  try {
    const { schoolId } = await req.json();
    if (!schoolId) {
      return NextResponse.json({ success: false, error: 'schoolId is required' }, { status: 400 });
    }

    const pool = getDbPool();
    const { rows } = await pool.query(
      `SELECT url FROM faculty_directory_urls WHERE id = $1`,
      [schoolId]
    );

    if (rows.length === 0) {
      return NextResponse.json({ success: false, error: 'School not found' }, { status: 404 });
    }

    const url = rows[0].url;
    const html = await fetchHtml(url);
    let faculties = extractFaculties(html);

    // Self-heal: stored URLs often point at school homepages whose faculty grids
    // are client-rendered. If no cards were found, look for the school's dedicated
    // "*-faculty" subpage (statically rendered) and parse that instead.
    if (faculties.length === 0) {
      const subpage = findFacultySubpage(url, html);
      if (subpage && subpage !== url) {
        try {
          const subHtml = await fetchHtml(subpage);
          faculties = extractFaculties(subHtml);
          if (faculties.length > 0) {
            try {
              await pool.query(
                `UPDATE faculty_directory_urls SET url = $1 WHERE id = $2 AND url <> $1`,
                [subpage, schoolId]
              );
            } catch (e) {
              const err = e instanceof Error ? e.message : String(e);
              console.error('faculty/scrape self-heal update failed:', err);
            }
          }
        } catch (e) {
          const err = e instanceof Error ? e.message : String(e);
          console.error(`faculty/scrape subpage fetch failed (${subpage}):`, err);
        }
      }
    }

    return NextResponse.json({ success: true, faculties });

  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('faculty/scrape error:', message);
    return NextResponse.json({ success: false, error: 'Failed to fetch faculty list' }, { status: 500 });
  }
}