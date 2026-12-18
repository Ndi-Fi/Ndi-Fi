import { describe, it, expect } from 'vitest';
import {
  buildPermitDomain,
  buildPermitTypes,
  buildPermitMessage,
  buildPermitTypedData,
  splitSignature,
  PERMIT_TYPES,
} from './permit-builder';

const CHAIN_ID = 8453;
const VERIFYING_CONTRACT = '0x1111111111111111111111111111111111111111';
const OWNER = '0x2222222222222222222222222222222222222222';
const SPENDER = '0x3333333333333333333333333333333333333333';
const VALUE = '1000000000000000000';
const NONCE = 7;
const DEADLINE = 1700000000;

describe('buildPermitDomain', () => {
  it('builds an EIP-712 domain with name, version, chainId and verifyingContract', () => {
    const domain = buildPermitDomain({
      name: 'NdiPoint',
      version: '1',
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
    });

    expect(domain).toEqual({
      name: 'NdiPoint',
      version: '1',
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
    });
  });

  it('defaults name and version when omitted', () => {
    const domain = buildPermitDomain({
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
    });

    expect(domain.name).toBe('NdiPoint');
    expect(domain.version).toBe('1');
  });

  it('wires chainId and verifyingContract through unchanged', () => {
    const domain = buildPermitDomain({
      chainId: 1,
      verifyingContract: '0x0000000000000000000000000000000000000001',
    });

    expect(domain.chainId).toBe(1);
    expect(domain.verifyingContract).toBe('0x0000000000000000000000000000000000000001');
  });

  it('throws when chainId is missing', () => {
    expect(() =>
      buildPermitDomain({ verifyingContract: VERIFYING_CONTRACT })
    ).toThrow(/chainId/i);
  });

  it('throws when verifyingContract is missing', () => {
    expect(() => buildPermitDomain({ chainId: CHAIN_ID })).toThrow(/verifyingContract/i);
  });
});

describe('buildPermitTypes / PERMIT_TYPES', () => {
  it('exposes the standard EIP-2612 Permit typed-data structure', () => {
    const types = buildPermitTypes();

    expect(types).toEqual({
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    });
  });

  it('matches the exported PERMIT_TYPES constant', () => {
    expect(buildPermitTypes()).toEqual(PERMIT_TYPES);
  });

  it('defines fields in the canonical order', () => {
    const names = buildPermitTypes().Permit.map((f) => f.name);
    expect(names).toEqual(['owner', 'spender', 'value', 'nonce', 'deadline']);
  });
});

describe('buildPermitMessage', () => {
  it('builds the Permit message with all fields', () => {
    const message = buildPermitMessage({
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      nonce: NONCE,
      deadline: DEADLINE,
    });

    expect(message).toEqual({
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      nonce: NONCE,
      deadline: DEADLINE,
    });
  });

  it('normalizes numeric value, nonce and deadline to strings', () => {
    const message = buildPermitMessage({
      owner: OWNER,
      spender: SPENDER,
      value: 1000,
      nonce: 0,
      deadline: 1700000000,
    });

    expect(message.value).toBe('1000');
    expect(message.nonce).toBe('0');
    expect(message.deadline).toBe('1700000000');
  });

  it('accepts bigint values and converts them to strings', () => {
    const message = buildPermitMessage({
      owner: OWNER,
      spender: SPENDER,
      value: 10n ** 18n,
      nonce: 3n,
      deadline: 1700000000n,
    });

    expect(message.value).toBe('1000000000000000000');
    expect(message.nonce).toBe('3');
    expect(message.deadline).toBe('1700000000');
  });

  it('defaults nonce to 0 when omitted', () => {
    const message = buildPermitMessage({
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      deadline: DEADLINE,
    });

    expect(message.nonce).toBe('0');
  });

  it('defaults deadline to now + ttl when omitted', () => {
    const now = 1700000000000;
    const message = buildPermitMessage(
      { owner: OWNER, spender: SPENDER, value: VALUE },
      { now, ttlSeconds: 3600 }
    );

    expect(message.deadline).toBe(String(Math.floor(now / 1000) + 3600));
  });

  it('uses the provided deadline over the default', () => {
    const message = buildPermitMessage(
      { owner: OWNER, spender: SPENDER, value: VALUE, deadline: DEADLINE },
      { now: 1700000000000, ttlSeconds: 3600 }
    );

    expect(message.deadline).toBe(String(DEADLINE));
  });

  it('throws when owner is missing', () => {
    expect(() =>
      buildPermitMessage({ spender: SPENDER, value: VALUE, deadline: DEADLINE })
    ).toThrow(/owner/i);
  });

  it('throws when spender is missing', () => {
    expect(() =>
      buildPermitMessage({ owner: OWNER, value: VALUE, deadline: DEADLINE })
    ).toThrow(/spender/i);
  });

  it('throws when value is missing', () => {
    expect(() =>
      buildPermitMessage({ owner: OWNER, spender: SPENDER, deadline: DEADLINE })
    ).toThrow(/value/i);
  });
});

describe('buildPermitTypedData', () => {
  it('assembles domain, types, primaryType and message', () => {
    const typedData = buildPermitTypedData({
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      nonce: NONCE,
      deadline: DEADLINE,
    });

    expect(typedData).toEqual({
      domain: {
        name: 'NdiPoint',
        version: '1',
        chainId: CHAIN_ID,
        verifyingContract: VERIFYING_CONTRACT,
      },
      types: {
        Permit: [
          { name: 'owner', type: 'address' },
          { name: 'spender', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      primaryType: 'Permit',
      message: {
        owner: OWNER,
        spender: SPENDER,
        value: VALUE,
        nonce: NONCE,
        deadline: DEADLINE,
      },
    });
  });

  it('sets primaryType to Permit', () => {
    const typedData = buildPermitTypedData({
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      nonce: NONCE,
      deadline: DEADLINE,
    });

    expect(typedData.primaryType).toBe('Permit');
  });

  it('propagates chainId and verifyingContract into the domain', () => {
    const typedData = buildPermitTypedData({
      chainId: 137,
      verifyingContract: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
      owner: OWNER,
      spender: SPENDER,
      value: VALUE,
      nonce: NONCE,
      deadline: DEADLINE,
    });

    expect(typedData.domain.chainId).toBe(137);
    expect(typedData.domain.verifyingContract).toBe(
      '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd'
    );
  });

  it('normalizes nonce and deadline to strings in the message', () => {
    const typedData = buildPermitTypedData({
      chainId: CHAIN_ID,
      verifyingContract: VERIFYING_CONTRACT,
      owner: OWNER,
      spender: SPENDER,
      value: 500,
      nonce: 2,
      deadline: 1700000000,
    });

    expect(typedData.message.value).toBe('500');
    expect(typedData.message.nonce).toBe('2');
    expect(typedData.message.deadline).toBe('1700000000');
  });

  it('throws when chainId is missing', () => {
    expect(() =>
      buildPermitTypedData({
        verifyingContract: VERIFYING_CONTRACT,
        owner: OWNER,
        spender: SPENDER,
        value: VALUE,
        nonce: NONCE,
        deadline: DEADLINE,
      })
    ).toThrow(/chainId/i);
  });

  it('throws when verifyingContract is missing', () => {
    expect(() =>
      buildPermitTypedData({
        chainId: CHAIN_ID,
        owner: OWNER,
        spender: SPENDER,
        value: VALUE,
        nonce: NONCE,
        deadline: DEADLINE,
      })
    ).toThrow(/verifyingContract/i);
  });
});

describe('splitSignature', () => {
  // Known signature vector: 65-byte hex signature (r || s || v)
  const R = '0x' + '11'.repeat(32);
  const S = '0x' + '22'.repeat(32);
  const V = '1b';
  const SIGNATURE = R + S.slice(2) + V;

  it('splits a 65-byte hex signature into v, r and s', () => {
    const { v, r, s } = splitSignature(SIGNATURE);

    expect(r).toBe(R);
    expect(s).toBe(S);
    expect(v).toBe(27);
  });

  it('normalizes v from 0/1 to 27/28', () => {
    const sig0 = R + S.slice(2) + '00';
    const sig1 = R + S.slice(2) + '01';

    expect(splitSignature(sig0).v).toBe(27);
    expect(splitSignature(sig1).v).toBe(28);
  });

  it('keeps v as 27/28 when already normalized', () => {
    const sig27 = R + S.slice(2) + '1b';
    const sig28 = R + S.slice(2) + '1c';

    expect(splitSignature(sig27).v).toBe(27);
    expect(splitSignature(sig28).v).toBe(28);
  });

  it('handles a known signature vector', () => {
    const known =
      '0x' +
      'd9c5f8a7b6e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8' +
      '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809' +
      '1c';

    const { v, r, s } = splitSignature(known);

    expect(r).toBe('0xd9c5f8a7b6e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8');
    expect(s).toBe('0x1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809');
    expect(v).toBe(28);
  });

  it('accepts a signature without the 0x prefix', () => {
    const { v, r, s } = splitSignature(SIGNATURE.slice(2));

    expect(r).toBe(R);
    expect(s).toBe(S);
    expect(v).toBe(27);
  });

  it('throws on a signature with an invalid length', () => {
    expect(() => splitSignature('0x1234')).toThrow(/length|65/i);
  });

  it('throws on a non-hex signature', () => {
    expect(() => splitSignature('0x' + 'zz'.repeat(65))).toThrow(/hex/i);
  });

  it('throws on an unsupported v value', () => {
    const badV = R + S.slice(2) + '05';
    expect(() => splitSignature(badV)).toThrow(/v/i);
  });
});