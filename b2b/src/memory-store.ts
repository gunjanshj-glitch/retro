/** An in-memory Store for tests and local runs. Same behaviour as the D1 store, nothing persisted. */
import type { ApiKey, BookingRequest, Store, StoredQuote } from "./types";

export class MemoryStore implements Store {
  keys = new Map<string, ApiKey>();
  quotes = new Map<string, StoredQuote>();
  bookings = new Map<string, BookingRequest>();
  private minutes = new Map<string, number>();
  private days = new Map<string, number>();
  private idem = new Map<string, { status: number; body: string }>();

  async findKey(keyHash: string) {
    return this.keys.get(keyHash) ?? null;
  }
  async hit(keyId: string, minute: number, day: string, countsAsQuote: boolean) {
    const m = `${keyId}:${minute}`;
    this.minutes.set(m, (this.minutes.get(m) ?? 0) + 1);
    const d = `${keyId}:${day}`;
    if (countsAsQuote) this.days.set(d, (this.days.get(d) ?? 0) + 1);
    return { minute: this.minutes.get(m)!, dayQuotes: this.days.get(d) ?? 0 };
  }
  async saveQuote(q: StoredQuote) {
    this.quotes.set(q.id, q);
  }
  async getQuote(id: string, partnerId: string) {
    const q = this.quotes.get(id);
    return q && q.partnerId === partnerId ? q : null;
  }
  async saveBooking(b: BookingRequest) {
    this.bookings.set(b.id, b);
  }
  async getBooking(id: string, partnerId: string) {
    const b = this.bookings.get(id);
    return b && b.partnerId === partnerId ? b : null;
  }
  async getIdempotent(partnerId: string, key: string) {
    return this.idem.get(`${partnerId}:${key}`) ?? null;
  }
  async putIdempotent(partnerId: string, key: string, status: number, body: string) {
    this.idem.set(`${partnerId}:${key}`, { status, body });
  }
}
