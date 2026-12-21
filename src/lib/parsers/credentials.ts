import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import type { Node } from "parsec-web";

export interface CredentialRow {
  account: string;
  username: string;
  defaultCredentials: string;
  url: string | null;
  venueDate: string;
  seatLocation: string;
}

export interface RankInfo {
  name: string;
  rank: string;
}

export interface CredentialsData {
  title: string;
  credentials: CredentialRow[];
  ranks: RankInfo[];
}

const cellText = (cells: Node[], i: number): string => text(cells[i]);

export function parseCredentials(html: string): CredentialsData {
  const doc = loadHtml(html);
  const result: CredentialsData = {
    title: text(selectFirst(doc, "h3.box-title b")),
    credentials: [],
    ranks: [],
  };

  for (const table of select(doc, "table.customTable")) {
    const headers = select(table, "tr.tableHeader td").map((cell) => text(cell));

    if (headers.includes("Account")) {
      for (const row of select(table, "tr.tableContent")) {
        const cells = select(row, "td");
        result.credentials.push({
          account: cellText(cells, 0),
          username: cellText(cells, 1),
          defaultCredentials: cellText(cells, 2),
          url: cells[3] ? attr(selectFirst(cells[3], "a"), "href") || text(cells[3]) || null : null,
          venueDate: cellText(cells, 4),
          seatLocation: cells[5] ? text(cells[5]) : "",
        });
      }
    } else if (headers.includes("Name")) {
      for (const row of select(table, "tr")) {
        const cells = select(row, "td");
        if (cells.length >= 2 && !row.matches(".tableHeader")) {
          result.ranks.push({
            name: cellText(cells, 0),
            rank: cellText(cells, 1),
          });
        }
      }
    }
  }

  return result;
}
