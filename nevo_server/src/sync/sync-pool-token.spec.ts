import { Address, Keypair, xdr } from '@stellar/stellar-sdk';
import { SyncService } from './sync.service';

const token = Address.fromScAddress(
  xdr.ScAddress.scAddressTypeContract(Buffer.alloc(32, 4)),
).toString();
const sponsor = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2)).publicKey();

describe('pool_tok event indexing', () => {
  const apply = SyncService.prototype.processPoolTokenSetEvent;
  const update = jest.fn();
  const ctx = {
    poolsService: { setTokenFromChain: update },
  } as unknown as SyncService;

  beforeEach(() => update.mockClear());

  it('persists the token and not the sponsor from the event payload', async () => {
    await apply.call(ctx, {
      topic: ['pool_tok', '42'],
      value: [sponsor, token],
    });
    expect(update).toHaveBeenCalledWith('42', token);
  });

  it('does not persist an invalid token or pool ID', async () => {
    await expect(
      apply.call(ctx, { topic: ['pool_tok', '42'], value: [sponsor, sponsor] }),
    ).rejects.toThrow('Invalid pool_tok event');
    await expect(
      apply.call(ctx, {
        topic: ['pool_tok', '4294967296'],
        value: [sponsor, token],
      }),
    ).rejects.toThrow('Invalid pool_tok event');
    expect(update).not.toHaveBeenCalled();
  });
});
