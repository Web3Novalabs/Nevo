'use client';

import { useCallback, useState } from 'react';
import { signTransaction } from '@/lib/stellar';
import { submitSignedXdr } from '@/lib/api-client';

type TxStatus = 'idle' | 'signing' | 'submitting' | 'success' | 'error';

type XdrPayload = string | { unsignedXdr: string };

type GetXdrFn = () => Promise<XdrPayload>;
type SubmitXdrFn = (
  signedXdr: string
) => Promise<string | { txHash?: string; hash?: string }>;

export function extractUnsignedXdr(payload: XdrPayload): string {
  if (typeof payload === 'string') {
    return payload;
  }

  return payload.unsignedXdr;
}

export function extractTxHash(
  result: string | { txHash?: string; hash?: string }
): string {
  if (typeof result === 'string') {
    return result;
  }

  return result.txHash ?? result.hash ?? '';
}

// TODO(#1737): map contract codes and RPC timeouts to user-facing messages
function toUserMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Failed to submit transaction';
  if (/declin|reject/i.test(raw)) return 'You declined the transaction in your wallet.';
  return raw;
}

export function useXdrTransaction() {
  const [status, setStatus] = useState<TxStatus>('idle');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = useCallback(
    async (getXdr: GetXdrFn, submitXdr: SubmitXdrFn) => {
      setStatus('signing');
      setError(null);
      setTxHash(null);

      try {
        const xdrPayload = await getXdr();
        const unsignedXdr = extractUnsignedXdr(xdrPayload);
        const signedXdr = await signTransaction(unsignedXdr);

        setStatus('submitting');
        const submitResult = await submitXdr(signedXdr);
        const hash = extractTxHash(submitResult);

        setTxHash(hash || null);
        setStatus('success');
        return hash;
      } catch (err) {
        const message = toUserMessage(err);
        setError(message);
        setStatus('error');
        throw err;
      }
    },
    []
  );

  const signAndSubmit = useCallback(
    (unsignedXdr: string, _publicKey?: string) =>
      submit(async () => unsignedXdr, submitSignedXdr),
    [submit]
  );

  return {
    submit,
    signAndSubmit,
    status,
    txHash,
    error,
  };
}
