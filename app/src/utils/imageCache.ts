import { Image } from 'react-native';
import type { ManufacturingItem, Order } from '../types';
import { getItemImages } from './itemMedia';

const prefetchedImageUrls = new Set<string>();
const inFlightPrefetch = new Map<string, Promise<boolean>>();

const normalizeUrl = (value: unknown) => String(value || '').trim();
const isHttpUrl = (value: string) => /^https?:\/\//i.test(value);

const prefetchUrl = (rawUrl: unknown): Promise<boolean> => {
  const url = normalizeUrl(rawUrl);
  if (!isHttpUrl(url)) return Promise.resolve(false);
  if (prefetchedImageUrls.has(url)) return Promise.resolve(true);

  const existing = inFlightPrefetch.get(url);
  if (existing) return existing;

  const promise = Image.prefetch(url)
    .then((ok) => {
      if (ok) {
        prefetchedImageUrls.add(url);
      }
      return ok;
    })
    .catch(() => false)
    .finally(() => {
      inFlightPrefetch.delete(url);
    });

  inFlightPrefetch.set(url, promise);
  return promise;
};

export const prefetchImageUrls = async (urls: Array<string | undefined | null>) => {
  const uniqueUrls = [...new Set(urls.map((entry) => normalizeUrl(entry)).filter((entry) => isHttpUrl(entry)))];
  await Promise.all(uniqueUrls.map((url) => prefetchUrl(url)));
};

export const prefetchItemMedia = async (item?: Partial<ManufacturingItem> | null) => {
  if (!item) return;
  await prefetchImageUrls(getItemImages(item as Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }));
};

export const prefetchItemsMedia = async (items: Array<Partial<ManufacturingItem>>) => {
  if (!items.length) return;
  const urls = items.flatMap((item) => getItemImages(item as Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }));
  await prefetchImageUrls(urls);
};

export const prefetchOrdersMedia = async (orders: Array<Partial<Order>>) => {
  if (!orders.length) return;
  const items = orders.flatMap((order) => (Array.isArray(order.items) ? order.items : []));
  await prefetchItemsMedia(items);
};
