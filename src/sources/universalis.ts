/** Universalis (https://universalis.app/api/v2): crowd-sourced market board data. Public, no auth. */
import { fetchSource, MINUTE } from "../http.js";

const BASE = "https://universalis.app/api/v2";
const SOURCE = "Universalis";

export interface Listing {
  pricePerUnit: number;
  quantity: number;
  total: number;
  hq: boolean;
  worldName?: string;
  retainerName?: string;
  lastReviewTime: number;
}

export interface Sale {
  pricePerUnit: number;
  quantity: number;
  hq: boolean;
  timestamp: number;
  worldName?: string;
}

export interface CurrentData {
  itemID: number;
  lastUploadTime: number;
  listings: Listing[];
  recentHistory: Sale[];
  worldName?: string;
  dcName?: string;
  regionName?: string;
  minPriceNQ: number;
  minPriceHQ: number;
  currentAveragePriceNQ: number;
  currentAveragePriceHQ: number;
  averagePriceNQ: number;
  averagePriceHQ: number;
  regularSaleVelocity: number;
  unitsForSale: number;
  unitsSold: number;
}

export interface HistoryData {
  itemID: number;
  entries: Sale[];
  regularSaleVelocity: number;
  nqSaleVelocity: number;
  hqSaleVelocity: number;
  worldName?: string;
  dcName?: string;
  regionName?: string;
}

const describeError = (status: number): string | undefined => {
  if (status === 404)
    return "Universalis does not know that World, Data Center or Region, or the item cannot be sold on the market board. Use names like \"Phoenix\", \"Light\" or \"Europe\".";
  if (status === 400) return "Universalis rejected the request. Check the World/Data Center name and item IDs.";
  return undefined;
};

/** Multi-item responses wrap results in { items: { [id]: data } }; single-item ones don't. */
function unwrap<T extends { itemID: number }>(data: T | { items: Record<string, T> }, ids: number[]): T[] {
  if (ids.length === 1 && !("items" in data)) return [data as T];
  return Object.values((data as { items: Record<string, T> }).items ?? {});
}

export class Universalis {
  constructor(private readonly userAgent: string) {}

  async current(scope: string, ids: number[], listings: number, hqOnly: boolean, signal?: AbortSignal): Promise<CurrentData[]> {
    const url = new URL(`${BASE}/${encodeURIComponent(scope)}/${ids.join(",")}`);
    url.searchParams.set("listings", String(listings));
    url.searchParams.set("entries", "5");
    if (hqOnly) url.searchParams.set("hq", "true");
    const data = await fetchSource<CurrentData | { items: Record<string, CurrentData> }>(url, {
      source: SOURCE,
      ttlMs: 5 * MINUTE,
      userAgent: this.userAgent,
      signal,
      describeError
    });
    return unwrap(data, ids);
  }

  async history(scope: string, ids: number[], entries: number, withinDays: number, signal?: AbortSignal): Promise<HistoryData[]> {
    const url = new URL(`${BASE}/history/${encodeURIComponent(scope)}/${ids.join(",")}`);
    url.searchParams.set("entriesToReturn", String(entries));
    url.searchParams.set("entriesWithin", String(withinDays * 86_400));
    const data = await fetchSource<HistoryData | { items: Record<string, HistoryData> }>(url, {
      source: SOURCE,
      ttlMs: 15 * MINUTE,
      userAgent: this.userAgent,
      signal,
      describeError
    });
    return unwrap(data, ids);
  }
}
