import type { ManufacturingItem } from '../types';

export const DEFAULT_MEASUREMENT_IMAGE = '';

export const getItemImages = (item: Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }) => {
  const images = [
    ...(item.images || []),
    ...(item.productImages || []),
    item.productImage,
    item.measurementImage,
  ].filter((value): value is string => Boolean(value));

  return Array.from(new Set(images));
};

export const getPrimaryItemImage = (item: Partial<ManufacturingItem> & { images?: string[]; productImages?: string[] }) => {
  return getItemImages(item)[0] || '';
};

export const getMeasurementImage = (item?: Partial<ManufacturingItem> & { measurementImage?: string }) => {
  return item?.measurementImage || '';
};
