import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Contract,
  TransactionBuilder,
  Networks,
  BASE_FEE,
  Address,
  nativeToScVal,
  scValToNative,
  rpc as SorobanRpc,
} from '@stellar/stellar-sdk';

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_NETWORK_PASSPHRASE = Networks.TESTNET;
const DEFAULT_CONTRACT_ID = '';

const TX_STATUS = {
  IDLE: 'idle',
  PENDING: 'pending',
  SUCCESS: 'success',
  FAILURE: 'failure',
};

const POLL_INTERVAL_MS = 1500;
const POLL_MAX_ATTEMPTS = 40;

function getFreighter() {
  if (typeof window === 'undefined') return null;
  return window.freighterApi || window.freighter || null;
}

function toBigIntString(value) {
  if (value === null || value === undefined) return '0';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return BigInt(Math.trunc(value)).toString();
  if (typeof value === 'string') {
    try {
      return BigInt(value).toString();
    } catch {
      return '0';
    }
  }
  if (typeof value === 'object' && typeof value.toString === 'function') {
    try {
      return BigInt(value.toString()).toString();
    } catch {
      return '0';
    }
  }
  return '0';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Hook for interacting with the Soroban `ndi_staking` contract.
 *
 * Mirrors the Ethereum staking hook API so the shared staking UI components
 * can be reused across chains.
 *
 * @param {object} [options]
 * @param {string} [options.contractId] - Soroban contract id of ndi_staking.
 * @param {string} [options.rpcUrl] - Soroban RPC endpoint.
 * @param {string} [options.networkPassphrase] - Stellar network passphrase.
 * @param {string} [options.lpTokenAddress] - LP token contract address (optional, for balance reads).
 * @param {string} [options.rewardTokenAddress] - NDI reward token contract address (optional).
 */
export function useStellarStaking(options = {}) {
  const {
    contractId = process.env.REACT_APP_NDI_STAKING_CONTRACT_ID || DEFAULT_CONTRACT_ID,
    rpcUrl = process.env.REACT_APP_SOROBAN_RPC_URL || DEFAULT_RPC_URL,
    networkPassphrase =
      process.env.REACT_APP_STELLAR_NETWORK_PASSPHRASE || DEFAULT_NETWORK_PASSPHRASE,
    lpTokenAddress = process.env.REACT_APP_LP_TOKEN_ADDRESS || '',
    rewardTokenAddress = process.env.REACT_APP_NDI_TOKEN_ADDRESS || '',
  } = options;

  const [address, setAddress] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState(null);

  const [apr, setApr] = useState(null);
  const [accruedRewards, setAccruedRewards] = useState('0');
  const [stakedBalance, setStakedBalance] = useState('0');
  const [lpBalance, setLpBalance] = useState('0');
  const [cooldownEndsAt, setCooldownEndsAt] = useState(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState(null);

  const [txStatus, setTxStatus] = useState(TX_STATUS.IDLE);
  const [txHash, setTxHash] = useState(null);
  const [txError, setTxError] = useState(null);
  const [txAction, setTxAction] = useState(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const server = useMemo(() => new SorobanRpc.Server(rpcUrl), [rpcUrl]);

  const contract = useMemo(
    () => (contractId ? new Contract(contractId) : null),
    [contractId]
  );

  const safeSet = useCallback((setter, value) => {
    if (mountedRef.current) setter(value);
  }, []);

  /* ------------------------------------------------------------------ */
  /* Freighter connection                                                */
  /* ------------------------------------------------------------------ */

  const connect = useCallback(async () => {
    const freighter = getFreighter();
    if (!freighter) {
      const err = new Error(
        'Freighter wallet extension not found. Please install Freighter to continue.'
      );
      safeSet(setConnectionError, err.message);
      return null;
    }

    safeSet(setConnecting, true);
    safeSet(setConnectionError, null);

    try {
      const access = await freighter.requestAccess();
      const publicKey = access?.address || access?.publicKey || access;
      if (!publicKey || typeof publicKey !== 'string') {
        throw new Error('Freighter did not return a public key.');
      }
      safeSet(setAddress, publicKey);
      return publicKey;
    } catch (err) {
      safeSet(setConnectionError, err?.message || 'Failed to connect to Freighter.');
      return null;
    } finally {
      safeSet(setConnecting, false);
    }
  }, [safeSet]);

  const disconnect = useCallback(() => {
    safeSet(setAddress, null);
    safeSet(setAccruedRewards, '0');
    safeSet(setStakedBalance, '0');
    safeSet(setLpBalance, '0');
    safeSet(setCooldownEndsAt, null);
    safeSet(setCooldownRemaining, 0);
  }, [safeSet]);

  /* ------------------------------------------------------------------ */
  /* Contract read helpers                                               */
  /* ------------------------------------------------------------------ */

  const simulateRead = useCallback(
    async (method, args = [], sourceAddress = address) => {
      if (!contract) throw new Error('Staking contract id is not configured.');
      const source = sourceAddress || 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

      const account = await server.getAccount(source).catch(() => null);
      const sourceAccount =
        account ||
        new (await import('@stellar/stellar-sdk')).Account(source, '0');

      const tx = new TransactionBuilder(sourceAccount, {
        fee: BASE_FEE,
        networkPassphrase,
      })
        .addOperation(contract.call(method, ...args))
        .setTimeout(30)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (SorobanRpc.Api.isSimulationError(sim)) {
        throw new Error(sim.error || `Simulation failed for ${method}`);
      }
      const retval = sim.result?.retval;
      return retval ? scValToNative(retval) : null;
    },
    [contract, server, networkPassphrase, address]
  );

  const fetchApr = useCallback(async () => {
    if (!contract) return null;
    try {
      const value = await simulateRead('get_apr', []);
      const numeric = Number(toBigIntString(value));
      // Contract may return APR in basis points (e.g. 1200 = 12.00%).
      const aprPercent = numeric > 1000 ? numeric / 100 : numeric;
      safeSet(setApr, Number.isFinite(aprPercent) ? aprPercent : null);
      return aprPercent;
    } catch (err) {
      safeSet(setApr, null);
      return null;
    }
  }, [contract, simulateRead, safeSet]);

  const fetchAccruedRewards = useCallback(async () => {
    if (!contract || !address) {
      safeSet(setAccruedRewards, '0');
      return '0';
    }
    try {
      const value = await simulateRead('get_accrued_rewards', [
        new Address(address).toScVal(),
      ]);
      const str = toBigIntString(value);
      safeSet(setAccruedRewards, str);
      return str;
    } catch (err) {
      safeSet(setAccruedRewards, '0');
      return '0';
    }
  }, [contract, address, simulateRead, safeSet]);

  const fetchStakedBalance = useCallback(async () => {
    if (!contract || !address) {
      safeSet(setStakedBalance, '0');
      return '0';
    }
    try {
      const value = await simulateRead('get_staked_balance', [
        new Address(address).toScVal(),
      ]);
      const str = toBigIntString(value);
      safeSet(setStakedBalance, str);
      return str;
    } catch (err) {
      safeSet(setStakedBalance, '0');
      return '0';
    }
  }, [contract, address, simulateRead, safeSet]);

  const fetchCooldown = useCallback(async () => {
    if (!contract || !address) {
      safeSet(setCooldownEndsAt, null);
      safeSet(setCooldownRemaining, 0);
      return null;
    }
    try {
      const value = await simulateRead('get_cooldown_end', [
        new Address(address).toScVal(),
      ]);
      const numeric = Number(toBigIntString(value));
      if (!numeric) {
        safeSet(setCooldownEndsAt, null);
        safeSet(setCooldownRemaining, 0);
        return null;
      }
      // Contract returns ledger timestamp in seconds.
      const endsAtMs = numeric * 1000;
      safeSet(setCooldownEndsAt, endsAtMs);
      const remaining = Math.max(0, Math.floor((endsAtMs - Date.now()) / 1000));
      safeSet(setCooldownRemaining, remaining);
      return endsAtMs;
    } catch (err) {
      safeSet(setCooldownEndsAt, null);
      safeSet(setCooldownRemaining, 0);
      return null;
    }
  }, [contract, address, simulateRead, safeSet]);

  const fetchLpBalance = useCallback(async () => {
    if (!lpTokenAddress || !address) {
      safeSet(setLpBalance, '0');
      return '0';
    }
    try {
      const token = new Contract(lpTokenAddress);
      const source = address;
      const account = await server.getAccount(source).catch(() => null);
      const sourceAccount =
        account ||
        new (await import('@stellar/stellar-sdk')).Account(source, '0');

      const tx = new TransactionBuilder(sourceAccount, {
        fee: BASE_FEE,
        networkPassphrase,
      })
        .addOperation(
          token.call('balance', new Address(address).toScVal())
        )
        .setTimeout(30)
        .build();

      const sim = await server.simulateTransaction(tx);
      if (SorobanRpc.Api.isSimulationError(sim)) {
        throw new Error(sim.error || 'LP balance simulation failed');
      }
      const retval = sim.result?.retval;
      const str = toBigIntString(retval ? scValToNative(retval) : 0);
      safeSet(setLpBalance, str);
      return str;
    } catch (err) {
      safeSet(setLpBalance, '0');
      return '0';
    }
  }, [lpTokenAddress, address, server, networkPassphrase, safeSet]);

  const refresh = useCallback(async () => {
    if (!contract) return;
    safeSet(setLoadingData, true);
    safeSet(setDataError, null);
    try {
      await Promise.all([
        fetchApr(),
        fetchAccruedRewards(),
        fetchStakedBalance(),
        fetchCooldown(),
        fetchLpBalance(),
      ]);
    } catch (err) {
      safeSet(setDataError, err?.message || 'Failed to load staking data.');
    } finally {
      safeSet(setLoadingData, false);
    }
  }, [
    contract,
    fetchApr,
    fetchAccruedRewards,
    fetchStakedBalance,
    fetchCooldown,
    fetchLpBalance,
    safeSet,
  ]);

  useEffect(() => {
    if (!contract) return;
    refresh();
  }, [contract, address, refresh]);

  // Tick cooldown countdown locally.
  useEffect(() => {
    if (!cooldownEndsAt) return undefined;
    const tick = () => {
      const remaining = Math.max(0, Math.floor((cooldownEndsAt - Date.now()) / 1000));
      safeSet(setCooldownRemaining, remaining);
      if (remaining === 0) {
        safeSet(setCooldownEndsAt, null);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [cooldownEndsAt, safeSet]);

  /* ------------------------------------------------------------------ */
  /* Transaction build / simulate / sign / submit                        */
  /* ------------------------------------------------------------------ */

  const signWithFreighter = useCallback(async (xdr) => {
    const freighter = getFreighter();
    if (!freighter) {
      throw new Error('Freighter wallet extension not found.');
    }
    const result = await freighter.signTransaction(xdr, {
      network: networkPassphrase === Networks.PUBLIC ? 'PUBLIC' : 'TESTNET',
      networkPassphrase,
      address,
    });
    if (typeof result === 'string') return result;
    if (result?.signedTxXdr) return result.signedTxXdr;
    if (result?.xdr) return result.xdr;
    throw new Error('Freighter did not return a signed transaction.');
  }, [networkPassphrase, address]);

  const submitTransaction = useCallback(
    async (method, args, actionLabel) => {
      if (!contract) {
        const err = new Error('Staking contract id is not configured.');
        safeSet(setTxStatus, TX_STATUS.FAILURE);
        safeSet(setTxError, err.message);
        safeSet(setTxAction, actionLabel);
        throw err;
      }
      if (!address) {
        const err = new Error('Connect your Freighter wallet first.');
        safeSet(setTxStatus, TX_STATUS.FAILURE);
        safeSet(setTxError, err.message);
        safeSet(setTxAction, actionLabel);
        throw err;
      }

      safeSet(setTxStatus, TX_STATUS.PENDING);
      safeSet(setTxError, null);
      safeSet(setTxHash, null);
      safeSet(setTxAction, actionLabel);

      try {
        const account = await server.getAccount(address);
        const tx = new TransactionBuilder(account, {
          fee: BASE_FEE,
          networkPassphrase,
        })
          .addOperation(contract.call(method, ...args))
          .setTimeout(60)
          .build();

        // Simulate to obtain footprint + resource fees.
        const sim = await server.simulateTransaction(tx);
        if (SorobanRpc.Api.isSimulationError(sim)) {
          throw new Error(sim.error || `Simulation failed for ${method}`);
        }

        const prepared = SorobanRpc.assembleTransaction(tx, sim).build();

        const signedXdr = await signWithFreighter(prepared.toXDR());
        const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);

        const sendResult = await server.sendTransaction(signedTx);
        if (sendResult.status === 'ERROR') {
          throw new Error(
            sendResult.errorResult?.toString?.() || 'Transaction submission failed.'
          );
        }

        const hash = sendResult.hash;
        safeSet(setTxHash, hash);

        // Poll for final status.
        let finalStatus = sendResult.status;
        let attempts = 0;
        while (
          (finalStatus === 'PENDING' || finalStatus === 'NOT_FOUND') &&
          attempts < POLL_MAX_ATTEMPTS
        ) {
          await sleep(POLL_INTERVAL_MS);
          attempts += 1;
          // eslint-disable-next-line no-await-in-loop
          const res = await server.getTransaction(hash);
          finalStatus = res.status;
          if (finalStatus === 'SUCCESS') break;
          if (finalStatus === 'FAILED') {
            throw new Error('Transaction failed on-chain.');
          }
        }

        if (finalStatus !== 'SUCCESS') {
          throw new Error('Transaction confirmation timed out.');
        }

        safeSet(setTxStatus, TX_STATUS.SUCCESS);
        await refresh();
        return hash;
      } catch (err) {
        safeSet(setTxStatus, TX_STATUS.FAILURE);
        safeSet(setTxError, err?.message || 'Transaction failed.');
        throw err;
      }
    },
    [contract, address, server, networkPassphrase, signWithFreighter, refresh, safeSet]
  );

  /* ------------------------------------------------------------------ */
  /* Public actions                                                      */
  /* ------------------------------------------------------------------ */

  const stake = useCallback(
    async (amount) => {
      const amountStr = toBigIntString(amount);
      if (amountStr === '0') {
        const err = new Error('Enter an amount to stake.');
        safeSet(setTxStatus, TX_STATUS.FAILURE);
        safeSet(setTxError, err.message);
        safeSet(setTxAction, 'stake');
        throw err;
      }
      return submitTransaction(
        'stake',
        [new Address(address).toScVal(), nativeToScVal(BigInt(amountStr), { type: 'i128' })],
        'stake'
      );
    },
    [address, submitTransaction, safeSet]
  );

  const claim = useCallback(async () => {
    return submitTransaction(
      'claim_rewards',
      [new Address(address).toScVal()],
      'claim'
    );
  }, [address, submitTransaction]);

  const unstake = useCallback(
    async (amount) => {
      const amountStr = toBigIntString(amount);
      if (amountStr === '0') {
        const err = new Error('Enter an amount to unstake.');
        safeSet(setTxStatus, TX_STATUS.FAILURE);
        safeSet(setTxError, err.message);
        safeSet(setTxAction, 'unstake');
        throw err;
      }
      return submitTransaction(
        'unstake',
        [new Address(address).toScVal(), nativeToScVal(BigInt(amountStr), { type: 'i128' })],
        'unstake'
      );
    },
    [address, submitTransaction, safeSet]
  );

  const withdraw = useCallback(async () => {
    return submitTransaction(
      'withdraw',
      [new Address(address).toScVal()],
      'withdraw'
    );
  }, [address, submitTransaction]);

  const resetTxStatus = useCallback(() => {
    safeSet(setTxStatus, TX_STATUS.IDLE);
    safeSet(setTxError, null);
    safeSet(setTxHash, null);
    safeSet(setTxAction, null);
  }, [safeSet]);

  const isPending = txStatus === TX_STATUS.PENDING;
  const cooldownActive = cooldownRemaining > 0;

  return {
    // connection
    address,
    connected: Boolean(address),
    connecting,
    connectionError,
    connect,
    disconnect,

    // data
    apr,
    accruedRewards,
    stakedBalance,
    lpBalance,
    cooldownEndsAt,
    cooldownRemaining,
    cooldownActive,
    loadingData,
    dataError,
    refresh,

    // actions
    stake,
    claim,
    unstake,
    withdraw,

    // tx status
    txStatus,
    txHash,
    txError,
    txAction,
    isPending,
    resetTxStatus,

    // constants
    TX_STATUS,
    contractId,
    lpTokenAddress,
    rewardTokenAddress,
  };
}

export default useStellarStaking;