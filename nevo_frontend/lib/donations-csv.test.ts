import { buildDonationsCsv } from './donations-csv';

describe('buildDonationsCsv', () => {
  it('exports human-unit amounts and all donation fields with CSV escaping', () => {
    const csv = buildDonationsCsv([
      {
        createdAt: '2026-03-04T05:06:07.000Z',
        poolId: 'pool-1',
        poolTitle: 'Relief, "Now"',
        amount: '12345678',
        asset: 'USDC',
        tokenContract: null,
        txHash: 'abc123',
        refunded: true,
      },
    ]);

    expect(csv).toBe(
      [
        'Date (ISO),Pool ID,Pool Title,Amount,Asset,Token Contract,Tx Hash,Explorer URL,Refunded',
        '2026-03-04T05:06:07.000Z,pool-1,"Relief, ""Now""",1.2345678,USDC,,abc123,https://stellar.expert/explorer/public/tx/abc123,true',
      ].join('\r\n')
    );
  });

  it.each(['=', '+', '-', '@'])(
    'prefixes formula-leading values with an apostrophe (%s)',
    (prefix) => {
      const csv = buildDonationsCsv([
        {
          createdAt: '2026-03-04T05:06:07.000Z',
          poolId: `${prefix}1`,
          poolTitle: `Title${prefix}`,
          amount: '10000000',
          asset: 'XLM',
          tokenContract: null,
          txHash: 'abc123',
          refunded: false,
        },
      ]);

      expect(csv).toContain(`'${prefix}1`);
    }
  );

  it('quotes values containing newlines and neutralizes formula values', () => {
    const csv = buildDonationsCsv([
      {
        createdAt: '2026-03-04T05:06:07.000Z',
        poolId: 'pool-1',
        poolTitle: 'Line one\nLine two',
        amount: '-1',
        asset: 'XLM',
        tokenContract: null,
        txHash: 'abc123',
        refunded: false,
      },
    ]);

    expect(csv).toContain('"Line one\nLine two"');
    expect(csv).toContain(",'-0.0000001,");
  });
});
