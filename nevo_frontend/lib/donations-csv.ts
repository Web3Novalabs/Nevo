import type { ApiDonation } from './api-types';

const BASE_UNITS_PER_TOKEN = 10_000_000n;

export type DonationCsvRecord = Pick<
  ApiDonation,
  | 'amount'
  | 'asset'
  | 'createdAt'
  | 'poolId'
  | 'refunded'
  | 'tokenContract'
  | 'txHash'
> & {
  poolTitle: string;
};

function formatHumanAmount(amount: string): string {
  const units = BigInt(amount);
  const negative = units < 0n;
  const decimalPlaces = BASE_UNITS_PER_TOKEN.toString().length - 1;
  const absolute = (negative ? -units : units)
    .toString()
    .padStart(decimalPlaces + 1, '0');
  const whole = absolute.slice(0, -decimalPlaces);
  const fraction = absolute.slice(-decimalPlaces).replace(/0+$/, '');

  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

function escapeCsvValue(value: string): string {
  const safeValue = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safeValue)
    ? `"${safeValue.replace(/"/g, '""')}"`
    : safeValue;
}

export function buildDonationsCsv(donations: DonationCsvRecord[]): string {
  const rows: (string | boolean)[][] = [
    [
      'Date (ISO)',
      'Pool ID',
      'Pool Title',
      'Amount',
      'Asset',
      'Token Contract',
      'Tx Hash',
      'Explorer URL',
      'Refunded',
    ],
    ...donations.map((donation) => [
      new Date(donation.createdAt).toISOString(),
      donation.poolId,
      donation.poolTitle,
      formatHumanAmount(donation.amount),
      donation.asset,
      donation.tokenContract ?? '',
      donation.txHash,
      `https://stellar.expert/explorer/public/tx/${donation.txHash}`,
      donation.refunded,
    ]),
  ];

  return rows
    .map((row) => row.map((value) => escapeCsvValue(String(value))).join(','))
    .join('\r\n');
}
