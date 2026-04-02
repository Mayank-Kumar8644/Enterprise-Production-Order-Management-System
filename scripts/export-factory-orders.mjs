#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const factoryOrders = [
  { id: 'O-2499', orderNumber: '#2499', customer: 'Rahul Singh', phone: '9870001000', address: '10 MG Road, Delhi', pincode: '110002', orderValue: 13500, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 3, createdAt: '2026-03-22', dueDate: '2026-03-31', shippingMethod: 'BluDart', sizeVerified: true },
  { id: 'O-2401', orderNumber: '#2401', customer: 'Arjun Mehta', phone: '9088070605', address: '12 Shivaji Nagar, Pune', pincode: '411005', orderValue: 18500, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 2, createdAt: '2026-03-10', dueDate: '2026-03-18', shippingMethod: 'BluDart', sizeVerified: true },
  { id: 'O-2402', orderNumber: '#2402', customer: 'Vikram Singh', phone: '9012345678', address: '45 MG Road, Bengaluru', pincode: '560001', orderValue: 12000, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 2, createdAt: '2026-03-12', dueDate: '2026-03-20', shippingMethod: 'Delhivery', sizeVerified: true },
  { id: 'O-2403', orderNumber: '#2403', customer: 'Rahul Sharma', phone: '9876501234', address: '7 Bandra West, Mumbai', pincode: '400050', orderValue: 45000, paymentType: 'prepaid', status: 'inManufacturing', totalItems: 1, createdAt: '2026-03-10', dueDate: '2026-03-17', shippingMethod: 'BluDart', sizeVerified: true },
  { id: 'O-2407', orderNumber: '#2407', customer: 'Karan Mehrotra', phone: '9112233445', address: '6 Park Street, Kolkata', pincode: '700016', orderValue: 16000, paymentType: 'cod', status: 'pendingConfirmation', totalItems: 1, createdAt: '2026-03-15', dueDate: '2026-03-21', shippingMethod: 'BluDart', sizeVerified: false },
  { id: 'O-2411', orderNumber: '#2411', customer: 'Siddharth Rao', phone: '9011223344', address: '5 Koramangala, Bengaluru', pincode: '560034', orderValue: 11000, paymentType: 'prepaid', status: 'confirmed', totalItems: 1, createdAt: '2026-03-16', dueDate: '2026-03-25', shippingMethod: 'Shiprocket', sizeVerified: false },
  { id: 'O-2412', orderNumber: '#2412', customer: 'Devansh Jain', phone: '9822012345', address: '14 Juhu Tara Road, Mumbai', pincode: '400049', orderValue: 21400, paymentType: 'cod', status: 'pendingConfirmation', totalItems: 2, createdAt: '2026-03-18', dueDate: '2026-03-26', shippingMethod: 'Shiprocket', sizeVerified: false },
  { id: 'O-2413', orderNumber: '#2413', customer: 'Kavita Menon', phone: '9890011223', address: '22 Panampilly Nagar, Kochi', pincode: '682036', orderValue: 27500, paymentType: 'prepaid', status: 'confirmed', totalItems: 2, createdAt: '2026-03-19', dueDate: '2026-03-28', shippingMethod: 'Delhivery', sizeVerified: true },
  { id: 'O-2414', orderNumber: '#2414', customer: 'Ritvik Arora', phone: '9811776644', address: '19 Rajouri Garden, Delhi', pincode: '110027', orderValue: 9800, paymentType: 'prepaid', status: 'confirmed', totalItems: 1, createdAt: '2026-03-20', dueDate: '2026-03-30', shippingMethod: 'BluDart', sizeVerified: false },
  { id: 'O-2415', orderNumber: '#2415', customer: 'Mehul Shah', phone: '9825080011', address: '91 Satellite Road, Ahmedabad', pincode: '380015', orderValue: 8900, paymentType: 'cod', status: 'confirmed', totalItems: 1, createdAt: '2026-03-20', dueDate: '2026-03-29', shippingMethod: 'Shiprocket', sizeVerified: true },
  { id: 'O-2416', orderNumber: '#2416', customer: 'Aditi Khanna', phone: '9967554422', address: '48 Civil Lines, Lucknow', pincode: '226001', orderValue: 7600, paymentType: 'prepaid', status: 'shipped', totalItems: 1, createdAt: '2026-03-13', dueDate: '2026-03-24', shippingMethod: 'Delhivery', sizeVerified: true, awbNumber: 'SR-66321' },
];

function getArgValue(name, fallback) {
  const prefix = `--${name}=`;
  const directFlag = process.argv.find((entry) => entry === `--${name}` || entry.startsWith(prefix));
  if (!directFlag) return fallback;
  if (directFlag.startsWith(prefix)) {
    return directFlag.slice(prefix.length) || fallback;
  }

  const index = process.argv.indexOf(directFlag);
  const next = process.argv[index + 1];
  return next && !next.startsWith('--') ? next : fallback;
}

async function main() {
  const outFile = resolve(process.cwd(), getArgValue('out', 'factory-orders.json'));
  const payload = {
    source: 'factory-seed',
    generatedAt: new Date().toISOString(),
    count: factoryOrders.length,
    orders: factoryOrders,
  };

  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(`Wrote ${factoryOrders.length} orders to ${outFile}`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});