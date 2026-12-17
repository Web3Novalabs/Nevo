import {
  Account,
  Keypair,
  Networks,
  scValToNative,
  StrKey,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { ContractService } from './contract.service.js';
import { StellarConfig } from './stellar.config.js';
import { StellarError } from './stellar.error.js';

jest.mock('@nevo/contract-client', () => ({ Client: jest.fn() }));

const DONOR = Keypair.random().publicKey();
const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 2));

describe('ContractService donations', () => {
  let service: ContractService;

  beforeEach(() => {
    service = new ContractService({
      rpcUrl: 'https://rpc.example.com',
      contractId: CONTRACT_ID,
      network: 'testnet',
      networkPassphrase: Networks.TESTNET,
    } as unknown as StellarConfig);
    Object.assign(service, {
      rpcServer: {
        getAccount: (id: string) => Promise.resolve(new Account(id, '100')),
        prepareTransaction: (tx: unknown) => Promise.resolve(tx),
      },
    });
  });

  it('builds donate_with_token(pool_id, donor, token, amount)', async () => {
    const xdr = await service.buildDonateTransaction(DONOR, 42, TOKEN, '777');

    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    const [op] = tx.operations;
    if (op.type !== 'invokeHostFunction') throw new Error('unexpected op');
    const call = op.func.invokeContract();
    expect(call.functionName().toString()).toBe('donate_with_token');
    expect(call.args().map((arg) => scValToNative(arg) as unknown)).toEqual([
      42,
      DONOR,
      TOKEN,
      777n,
    ]);
  });

  it('rejects an invalid amount', async () => {
    await expect(
      service.buildDonateTransaction(DONOR, 42, TOKEN, '-1'),
    ).rejects.toThrow(StellarError);
  });

  it('describes a submitted donation for its donor only', async () => {
    const xdr = await service.buildDonateTransaction(DONOR, 42, TOKEN, '777');

    expect(service.describeSubmission(xdr, DONOR)).toEqual({
      type: 'donation',
      amount: '777',
      recipient: '42',
    });
    expect(
      service.describeSubmission(xdr, Keypair.random().publicKey()),
    ).toBeUndefined();
  });
});
