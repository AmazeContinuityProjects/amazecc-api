import { loadHtml, select, selectFirst, text } from "@/lib/html/parsec";

export interface ContactCard {
  office: string;
  description: string;
  email: string | null;
}

export interface ContactData {
  title: string;
  contacts: ContactCard[];
}

export function parseContact(html: string): ContactData {
  const doc = loadHtml(html);
  const result: ContactData = {
    title: text(selectFirst(doc, "strong.fw-bold.h2")),
    contacts: [],
  };

  for (const card of select(doc, ".card.rounded-3.shadow")) {
    const office = text(selectFirst(card, ".card-header strong"));
    const description = text(selectFirst(card, ".card-body p"));
    const emailEl = selectFirst(card, ".card-body p.text-success");
    const email = emailEl ? text(emailEl) : null;
    if (office) {
      result.contacts.push({ office, description, email });
    }
  }

  return result;
}
