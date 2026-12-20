/** The Store on Cloudflare D1 (database atlas-b2b, schema in b2b/migrations). */
import type { ApiKey, BookingRequest, Partner, Scope, Store, StoredQuote } from "./types";

type PartnerRow = {
  id: string; name: string; status: Partner["status"]; trade_margin_pct: number; allowed_regions: string;
  allowed_origins: string; rate_per_minute: number; quota_per_day: number;
};

const list = (text: string): string[] => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  async findKey(keyHash: string): Promise<ApiKey | null> {
    const row = await this.db
      .prepare(
        `SELECT k.id AS key_id, k.scopes, k.live, p.id, p.name, p.status, p.trade_margin_pct, p.allowed_regions, p.allowed_origins,
                p.rate_per_minute, p.quota_per_day
           FROM api_key k JOIN partner p ON p.id = k.partner_id
          WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
      )
      .bind(keyHash)
      .first<PartnerRow & { key_id: string; scopes: string; live: number }>();
    if (!row) return null;
    return {
      keyId: row.key_id,
      scopes: list(row.scopes) as Scope[],
      live: row.live === 1,
      partner: {
        id: row.id,
        name: row.name,
        status: row.status,
        tradeMarginPct: row.trade_margin_pct,
        allowedRegions: list(row.allowed_regions),
        allowedOrigins: list(row.allowed_origins),
        ratePerMinute: row.rate_per_minute,
        quotaPerDay: row.quota_per_day,
      },
    };
  }

  async hit(keyId: string, minute: number, day: string, countsAsQuote: boolean) {
    const statements = [
      this.db
        .prepare(`INSERT INTO usage_minute (key_id, minute, count) VALUES (?, ?, 1)
                  ON CONFLICT (key_id, minute) DO UPDATE SET count = count + 1 RETURNING count`)
        .bind(keyId, minute),
      countsAsQuote
        ? this.db
            .prepare(`INSERT INTO usage_day (key_id, day, quotes) VALUES (?, ?, 1)
                      ON CONFLICT (key_id, day) DO UPDATE SET quotes = quotes + 1 RETURNING quotes`)
            .bind(keyId, day)
        : this.db.prepare(`SELECT COALESCE((SELECT quotes FROM usage_day WHERE key_id = ? AND day = ?), 0) AS quotes`).bind(keyId, day),
    ];
    const [m, d] = await this.db.batch<{ count?: number; quotes?: number }>(statements);
    return { minute: Number(m.results[0]?.count ?? 1), dayQuotes: Number(d.results[0]?.quotes ?? 0) };
  }

  async saveQuote(q: StoredQuote) {
    await this.db
      .prepare(`INSERT INTO quote (id, partner_id, reference, created_at, valid_until, request, response) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(q.id, q.partnerId, q.reference, q.createdAt, q.validUntil, JSON.stringify(q.request), JSON.stringify(q.response))
      .run();
  }

  async getQuote(id: string, partnerId: string): Promise<StoredQuote | null> {
    const row = await this.db
      .prepare(`SELECT id, partner_id, reference, created_at, valid_until, request, response FROM quote WHERE id = ? AND partner_id = ?`)
      .bind(id, partnerId)
      .first<{ id: string; partner_id: string; reference: string | null; created_at: string; valid_until: string; request: string; response: string }>();
    return row
      ? { id: row.id, partnerId: row.partner_id, reference: row.reference, createdAt: row.created_at, validUntil: row.valid_until, request: JSON.parse(row.request), response: JSON.parse(row.response) }
      : null;
  }

  async saveBooking(b: BookingRequest) {
    await this.db
      .prepare(`INSERT INTO booking_request (id, partner_id, quote_id, status, lead_name, lead_email, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(b.id, b.partnerId, b.quoteId, b.status, b.leadName, b.leadEmail, b.note, b.createdAt)
      .run();
  }

  async getBooking(id: string, partnerId: string): Promise<BookingRequest | null> {
    const row = await this.db
      .prepare(`SELECT * FROM booking_request WHERE id = ? AND partner_id = ?`)
      .bind(id, partnerId)
      .first<{ id: string; partner_id: string; quote_id: string; status: BookingRequest["status"]; lead_name: string; lead_email: string; note: string | null; created_at: string }>();
    return row
      ? { id: row.id, partnerId: row.partner_id, quoteId: row.quote_id, status: row.status, leadName: row.lead_name, leadEmail: row.lead_email, note: row.note, createdAt: row.created_at }
      : null;
  }

  async getIdempotent(partnerId: string, key: string) {
    return this.db.prepare(`SELECT status, body FROM idempotency WHERE partner_id = ? AND key = ?`).bind(partnerId, key).first<{ status: number; body: string }>();
  }

  async putIdempotent(partnerId: string, key: string, status: number, body: string) {
    await this.db
      .prepare(`INSERT OR IGNORE INTO idempotency (partner_id, key, status, body, created_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(partnerId, key, status, body, new Date().toISOString())
      .run();
  }
}
