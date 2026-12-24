/**
 * EIP-2612 permit signature builder.
 *
 * Pure, dependency-free helpers for constructing the EIP-712 domain and
 * Permit typed data, encoding the typed-data payload, and splitting a
 * 65-byte signature into its v/r/s components.
 */

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

const DEFAULT_VERSION = '1';

/**
 * Normalize a numeric or hex value into a decimal string.
 * @param {number|string|bigint} value
 * @returns {string}
 */
function toDecimalString(value) {
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid numeric value: ${value}`);
    }
    return Math.trunc(value).toString(10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^0x[0-9a-fA-F]+$/.test(trimmed)) {
      return BigInt(trimmed).toString(10);
    }
    if (/^\d+$/.test(trimmed)) {
      return BigInt(trimmed).toString(10);
    }
    throw new Error(`Invalid numeric string: ${value}`);
  }
  throw new Error(`Unsupported value type: ${typeof value}`);
}

/**
 * Validate an address-like string.
 * @param {string} address
 * @param {string} label
 * @returns {string}
 */
function assertAddress(address, label) {
  if (typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address.trim())) {
    throw new Error(`Invalid ${label} address: ${address}`);
  }
  return address.trim();
}

/**
 * Build the EIP-712 domain for an EIP-2612 token.
 *
 * @param {object} params
 * @param {string} params.name Token name (e.g. "NdiPoint").
 * @param {string} [params.version="1"] Domain version.
 * @param {number|string|bigint} params.chainId Chain ID.
 * @param {string} params.verifyingContract Token contract address.
 * @returns {{name: string, version: string, chainId: number, verifyingContract: string}}
 */
function buildPermitDomain({ name, version = DEFAULT_VERSION, chainId, verifyingContract } = {}) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('Domain name is required');
  }
  if (typeof version !== 'string' || version.length === 0) {
    throw new Error('Domain version must be a non-empty string');
  }
  const chainIdNumber = Number(toDecimalString(chainId));
  if (!Number.isSafeInteger(chainIdNumber) || chainIdNumber <= 0) {
    throw new Error(`Invalid chainId: ${chainId}`);
  }
  return {
    name,
    version,
    chainId: chainIdNumber,
    verifyingContract: assertAddress(verifyingContract, 'verifyingContract'),
  };
}

/**
 * Build the Permit typed-data message.
 *
 * @param {object} params
 * @param {string} params.owner Token owner address.
 * @param {string} params.spender Address approved to spend tokens.
 * @param {number|string|bigint} params.value Amount of tokens to approve.
 * @param {number|string|bigint} params.nonce Current permit nonce for the owner.
 * @param {number|string|bigint} params.deadline Unix timestamp (seconds) after which the permit is invalid.
 * @returns {{owner: string, spender: string, value: string, nonce: string, deadline: string}}
 */
function buildPermitMessage({ owner, spender, value, nonce, deadline } = {}) {
  return {
    owner: assertAddress(owner, 'owner'),
    spender: assertAddress(spender, 'spender'),
    value: toDecimalString(value),
    nonce: toDecimalString(nonce),
    deadline: toDecimalString(deadline),
  };
}

/**
 * Build the full EIP-712 typed-data payload for a permit signature.
 *
 * @param {object} params
 * @param {{name: string, version?: string, chainId: number|string|bigint, verifyingContract: string}} params.domain
 * @param {{owner: string, spender: string, value: number|string|bigint, nonce: number|string|bigint, deadline: number|string|bigint}} params.message
 * @param {object} [params.types] Optional custom types (defaults to the standard Permit type).
 * @returns {{types: object, primaryType: string, domain: object, message: object}}
 */
function buildPermitTypedData({ domain, message, types = PERMIT_TYPES } = {}) {
  if (!domain) {
    throw new Error('Domain is required');
  }
  if (!message) {
    throw new Error('Message is required');
  }
  return {
    types: { EIP712Domain: undefined, ...types },
    primaryType: 'Permit',
    domain: buildPermitDomain(domain),
    message: buildPermitMessage(message),
  };
}

/**
 * Encode the typed-data payload as a JSON string suitable for passing to
 * `eth_signTypedData_v4` / `signTypedData`.
 *
 * @param {object} typedData
 * @returns {string}
 */
function encodePermitTypedData(typedData) {
  if (!typedData || typeof typedData !== 'object') {
    throw new Error('Typed data must be an object');
  }
  const payload = {
    types: typedData.types,
    primaryType: typedData.primaryType || 'Permit',
    domain: typedData.domain,
    message: typedData.message,
  };
  return JSON.stringify(payload);
}

/**
 * Split a 65-byte hex signature into its v, r, and s components.
 *
 * @param {string} signature Hex-encoded signature (0x-prefixed, 130 hex chars).
 * @returns {{v: number, r: string, s: string}}
 */
function splitSignature(signature) {
  if (typeof signature !== 'string') {
    throw new Error('Signature must be a string');
  }
  const hex = signature.startsWith('0x') ? signature.slice(2) : signature;
  if (!/^[0-9a-fA-F]{130}$/.test(hex)) {
    throw new Error(`Invalid signature length: expected 65 bytes, got ${hex.length / 2}`);
  }
  const r = `0x${hex.slice(0, 64)}`;
  const s = `0x${hex.slice(64, 128)}`;
  let v = parseInt(hex.slice(128, 130), 16);
  // Normalize legacy v values (27/28) to 0/1 for EIP-2612 permit calls.
  if (v === 27 || v === 28) {
    v -= 27;
  }
  if (v !== 0 && v !== 1) {
    throw new Error(`Invalid signature v value: ${v}`);
  }
  return { v, r, s };
}

/**
 * Convenience helper: build typed data, encode it, and return both.
 *
 * @param {object} params
 * @param {object} params.domain
 * @param {object} params.message
 * @returns {{typedData: object, encoded: string}}
 */
function preparePermitRequest({ domain, message } = {}) {
  const typedData = buildPermitTypedData({ domain, message });
  return {
    typedData,
    encoded: encodePermitTypedData(typedData),
  };
}

module.exports = {
  PERMIT_TYPES,
  DEFAULT_VERSION,
  buildPermitDomain,
  buildPermitMessage,
  buildPermitTypedData,
  encodePermitTypedData,
  splitSignature,
  preparePermitRequest,
};