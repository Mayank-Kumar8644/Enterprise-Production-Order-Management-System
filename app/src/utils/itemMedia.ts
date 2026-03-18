import type { ManufacturingItem } from '../types';

const MEASUREMENT_IMAGE_POOL = [
  'https://images.unsplash.com/photo-1556909114-f6e7ad7d3136?w=1200&q=80',
  'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?w=1200&q=80',
  'https://images.unsplash.com/photo-1512436991641-6745cdb1723f?w=1200&q=80',
  'https://images.unsplash.com/photo-1506629905607-d9f4b2fdf9c2?w=1200&q=80',
  'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=1200&q=80',
];

export const DEFAULT_MEASUREMENT_IMAGE = MEASUREMENT_IMAGE_POOL[0];

const pickMeasurementImage = (seed?: string) => {
  if (!seed) return MEASUREMENT_IMAGE_POOL[Math.floor(Math.random() * MEASUREMENT_IMAGE_POOL.length)];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return MEASUREMENT_IMAGE_POOL[hash % MEASUREMENT_IMAGE_POOL.length];
};

export const getItemImages = (item: Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }) => {
  const images = [
    ...(item.images || []),
    ...(item.productImages || []),
    item.productImage,
    item.measurementImage || DEFAULT_MEASUREMENT_IMAGE,
  ].filter((value): value is string => Boolean(value));

  return Array.from(new Set(images));
};

export const getPrimaryItemImage = (item: Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }) => {
  return getItemImages(item)[0] || DEFAULT_MEASUREMENT_IMAGE;
};

export const getMeasurementImage = (item?: Partial<ManufacturingItem> & { measurementImage?: string }) => {
  return item?.measurementImage || pickMeasurementImage(item?.barcode || item?.id || item?.orderNumber || '');
};
