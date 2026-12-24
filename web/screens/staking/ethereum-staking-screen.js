// web/screens/staking/ethereum-staking-screen.js
import { LitElement, html, css } from 'lit';
import { ethers } from 'ethers';
import { NdiToast } from '../../components/ndi-toast.js';

const NDI_STAKING_ABI = [
  'function stake(uint256 tokenId) external',
  'function claim(uint256 tokenId) external',
  'function unstake(uint256 tokenId) external',
  'function emergencyWithdraw(uint256 tokenId) external',
  'function getStakeInfo(uint256 tokenId) external view returns (address owner, uint256 stakedAt, uint256 lastClaimed, uint256 accruedRewards, uint256 cooldownEndsAt, bool staked)',
  'function cooldownPeriod() external view returns (uint256)',
  'function stakingToken() external view returns (address)',
  'function rewardsToken() external view returns (address)',
];

const UNISWAP_V3_POSITION_MANAGER_ABI = [
  'function balanceOf(address owner) external view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) external view returns (uint256)',
  'function positions(uint256 tokenId) external view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)',
  'function ownerOf(uint256 tokenId) external view returns (address)',
];

const ERC20_ABI = [
  'function symbol() external view returns (string)',
  'function decimals() external view returns (uint8)',
  'function balanceOf(address owner) external view returns (uint256)',
];

const DEFAULT_CONFIG = {
  stakingAddress: '',
  positionManagerAddress: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  chainId: 1,
};

export class EthereumStakingScreen extends LitElement {
  static get properties() {
    return {
      config: { type: Object },
      provider: { type: Object },
      signer: { type: Object },
      account: { type: String },
      tokenId: { type: String },
      ownedPositions: { type: Array },
      loadingPositions: { type: Boolean },
      loadingStakeInfo: { type: Boolean },
      stakeInfo: { type: Object },
      cooldownRemaining: { type: Number },
      rewardsSymbol: { type: String },
      rewardsDecimals: { type: Number },
      stakingSymbol: { type: String },
      stakingDecimals: { type: Number },
      actionLoading: { type: String },
      inlineError: { type: String },
      pickerOpen: { type: Boolean },
      _now: { type: Number, state: true },
    };
  }

  static get styles() {
    return css`
      :host {
        display: block;
        font-family: var(--ndi-font-family, system-ui, -apple-system, sans-serif);
        color: var(--ndi-text-color, #1a1a1a);
      }
      .screen {
        max-width: 640px;
        margin: 0 auto;
        padding: 24px;
      }
      h1 {
        font-size: 1.5rem;
        margin: 0 0 16px;
      }
      .card {
        background: var(--ndi-surface-color, #ffffff);
        border: 1px solid var(--ndi-border-color, #e5e7eb);
        border-radius: 12px;
        padding: 20px;
        margin-bottom: 16px;
      }
      .field {
        margin-bottom: 16px;
      }
      label {
        display: block;
        font-size: 0.875rem;
        font-weight: 600;
        margin-bottom: 6px;
      }
      .input-row {
        display: flex;
        gap: 8px;
        align-items: center;
      }
      ndi-input {
        flex: 1;
      }
      .stats {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      .stat {
        background: var(--ndi-surface-alt, #f9fafb);
        border-radius: 8px;
        padding: 12px;
      }
      .stat-label {
        font-size: 0.75rem;
        color: var(--ndi-muted-color, #6b7280);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .stat-value {
        font-size: 1.125rem;
        font-weight: 600;
        margin-top: 4px;
        word-break: break-all;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 16px;
      }
      .inline-error {
        color: var(--ndi-error-color, #dc2626);
        font-size: 0.875rem;
        margin-top: 8px;
      }
      .picker {
        margin-top: 8px;
        border: 1px solid var(--ndi-border-color, #e5e7eb);
        border-radius: 8px;
        max-height: 240px;
        overflow-y: auto;
      }
      .picker-item {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 10px 12px;
        cursor: pointer;
        border-bottom: 1px solid var(--ndi-border-color, #e5e7eb);
        background: transparent;
        border-left: none;
        border-right: none;
        border-top: none;
        width: 100%;
        text-align: left;
        font: inherit;
        color: inherit;
      }
      .picker-item:last-child {
        border-bottom: none;
      }
      .picker-item:hover {
        background: var(--ndi-surface-alt, #f9fafb);
      }
      .picker-item .token-id {
        font-weight: 600;
      }
      .picker-item .pair {
        font-size: 0.75rem;
        color: var(--ndi-muted-color, #6b7280);
      }
      .muted {
        color: var(--ndi-muted-color, #6b7280);
        font-size: 0.875rem;
      }
      .spinner {
        display: inline-block;
        width: 14px;
        height: 14px;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: spin 0.75s linear infinite;
        margin-right: 6px;
        vertical-align: middle;
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
    `;
  }

  constructor() {
    super();
    this.config = { ...DEFAULT_CONFIG };
    this.provider = null;
    this.signer = null;
    this.account = '';
    this.tokenId = '';
    this.ownedPositions = [];
    this.loadingPositions = false;
    this.loadingStakeInfo = false;
    this.stakeInfo = null;
    this.cooldownRemaining = 0;
    this.rewardsSymbol = 'REWARDS';
    this.rewardsDecimals = 18;
    this.stakingSymbol = 'NFT';
    this.stakingDecimals = 0;
    this.actionLoading = '';
    this.inlineError = '';
    this.pickerOpen = false;
    this._now = Date.now();
    this._ticker = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._ticker = setInterval(() => {
      this._now = Date.now();
      this._updateCooldown();
    }, 1000);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._ticker) {
      clearInterval(this._ticker);
      this._ticker = null;
    }
  }

  updated(changed) {
    if (changed.has('account') || changed.has('provider') || changed.has('signer')) {
      this._loadOwnedPositions();
      this._loadTokenMetadata();
    }
    if (changed.has('tokenId')) {
      this._loadStakeInfo();
    }
  }

  get _stakingAddress() {
    return this.config?.stakingAddress || '';
  }

  get _positionManagerAddress() {
    return this.config?.positionManagerAddress || DEFAULT_CONFIG.positionManagerAddress;
  }

  get _readProvider() {
    return this.provider || this.signer?.provider || null;
  }

  _getStakingContract(readOnly = true) {
    if (!this._stakingAddress) return null;
    const runner = readOnly ? this._readProvider : this.signer;
    if (!runner) return null;
    return new ethers.Contract(this._stakingAddress, NDI_STAKING_ABI, runner);
  }

  _getPositionManager(readOnly = true) {
    const runner = readOnly ? this._readProvider : this.signer;
    if (!runner) return null;
    return new ethers.Contract(this._positionManagerAddress, UNISWAP_V3_POSITION_MANAGER_ABI, runner);
  }

  async _loadTokenMetadata() {
    const staking = this._getStakingContract(true);
    if (!staking) return;
    try {
      const [rewardsAddr, stakingAddr] = await Promise.all([
        staking.rewardsToken().catch(() => null),
        staking.stakingToken().catch(() => null),
      ]);
      if (rewardsAddr && this._readProvider) {
        const erc20 = new ethers.Contract(rewardsAddr, ERC20_ABI, this._readProvider);
        const [symbol, decimals] = await Promise.all([
          erc20.symbol().catch(() => 'REWARDS'),
          erc20.decimals().catch(() => 18),
        ]);
        this.rewardsSymbol = symbol;
        this.rewardsDecimals = Number(decimals);
      }
      if (stakingAddr && this._readProvider) {
        const erc20 = new ethers.Contract(stakingAddr, ERC20_ABI, this._readProvider);
        const [symbol, decimals] = await Promise.all([
          erc20.symbol().catch(() => 'NFT'),
          erc20.decimals().catch(() => 0),
        ]);
        this.stakingSymbol = symbol;
        this.stakingDecimals = Number(decimals);
      }
    } catch (err) {
      // Metadata is best-effort; ignore failures.
    }
  }

  async _loadOwnedPositions() {
    if (!this.account || !this._readProvider) {
      this.ownedPositions = [];
      return;
    }
    this.loadingPositions = true;
    try {
      const pm = this._getPositionManager(true);
      if (!pm) {
        this.ownedPositions = [];
        return;
      }
      const balance = Number(await pm.balanceOf(this.account));
      const positions = [];
      for (let i = 0; i < balance; i++) {
        try {
          const id = await pm.tokenOfOwnerByIndex(this.account, i);
          const pos = await pm.positions(id);
          positions.push({
            tokenId: id.toString(),
            token0: pos.token0,
            token1: pos.token1,
            fee: Number(pos.fee),
            liquidity: pos.liquidity.toString(),
          });
        } catch (err) {
          // Skip individual position failures.
        }
      }
      this.ownedPositions = positions;
    } catch (err) {
      this.ownedPositions = [];
      this._toast('error', `Failed to load positions: ${err?.message || err}`);
    } finally {
      this.loadingPositions = false;
    }
  }

  async _loadStakeInfo() {
    this.inlineError = '';
    this.stakeInfo = null;
    this.cooldownRemaining = 0;
    const id = this.tokenId?.trim();
    if (!id || !/^\d+$/.test(id)) {
      return;
    }
    if (!this._readProvider || !this._stakingAddress) {
      return;
    }
    this.loadingStakeInfo = true;
    try {
      const staking = this._getStakingContract(true);
      const info = await staking.getStakeInfo(id);
      const staked = Boolean(info.staked);
      const owner = info.owner;
      const accrued = info.accruedRewards;
      const cooldownEndsAt = Number(info.cooldownEndsAt) * 1000;

      // Validate ownership when not staked.
      if (!staked && this.account) {
        const pm = this._getPositionManager(true);
        if (pm) {
          try {
            const actualOwner = await pm.ownerOf(id);
            if (actualOwner.toLowerCase() !== this.account.toLowerCase()) {
              this.inlineError = `Token #${id} is not owned by your connected wallet.`;
              this.stakeInfo = null;
              return;
            }
          } catch (err) {
            this.inlineError = `Token #${id} does not exist or could not be verified.`;
            this.stakeInfo = null;
            return;
          }
        }
      }

      this.stakeInfo = {
        tokenId: id,
        owner,
        staked,
        stakedAt: Number(info.stakedAt) * 1000,
        lastClaimed: Number(info.lastClaimed) * 1000,
        accruedRewards: accrued.toString(),
        cooldownEndsAt,
      };
      this._updateCooldown();
    } catch (err) {
      // Contract may revert for unknown token IDs.
      this.inlineError = `Unable to load stake info for token #${id}.`;
      this.stakeInfo = null;
    } finally {
      this.loadingStakeInfo = false;
    }
  }

  _updateCooldown() {
    if (!this.stakeInfo?.cooldownEndsAt) {
      this.cooldownRemaining = 0;
      return;
    }
    const remaining = Math.max(0, this.stakeInfo.cooldownEndsAt - this._now);
    this.cooldownRemaining = remaining;
  }

  _formatRewards(value) {
    try {
      const formatted = ethers.formatUnits(value, this.rewardsDecimals);
      const num = Number(formatted);
      if (!Number.isFinite(num)) return formatted;
      return num.toLocaleString(undefined, { maximumFractionDigits: 6 });
    } catch {
      return value?.toString() || '0';
    }
  }

  _formatDuration(ms) {
    if (ms <= 0) return 'Ready';
    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(' ');
  }

  _shortAddress(addr) {
    if (!addr) return '';
    return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
  }

  _isOwned(tokenId) {
    return this.ownedPositions.some((p) => p.tokenId === String(tokenId));
  }

  _isStakedByMe() {
    if (!this.stakeInfo?.staked || !this.account) return false;
    return this.stakeInfo.owner?.toLowerCase() === this.account.toLowerCase();
  }

  _canStake() {
    const id = this.tokenId?.trim();
    if (!id || !/^\d+$/.test(id)) return false;
    if (!this.account || !this.signer) return false;
    if (this.stakeInfo?.staked) return false;
    if (this.inlineError) return false;
    return this._isOwned(id);
  }

  _canClaim() {
    if (!this.account || !this.signer) return false;
    if (!this._isStakedByMe()) return false;
    if (!this.stakeInfo?.accruedRewards || this.stakeInfo.accruedRewards === '0') return false;
    return true;
  }

  _canUnstake() {
    if (!this.account || !this.signer) return false;
    if (!this._isStakedByMe()) return false;
    return this.cooldownRemaining <= 0;
  }

  _canEmergencyWithdraw() {
    if (!this.account || !this.signer) return false;
    return this._isStakedByMe();
  }

  _toast(type, message) {
    if (typeof NdiToast?.show === 'function') {
      NdiToast.show({ type, message });
    } else {
      this.dispatchEvent(
        new CustomEvent('ndi-toast', {
          detail: { type, message },
          bubbles: true,
          composed: true,
        })
      );
    }
  }

  async _runAction(action, fn) {
    if (this.actionLoading) return;
    this.actionLoading = action;
    this.inlineError = '';
    try {
      await fn();
    } catch (err) {
      const msg = err?.reason || err?.message || String(err);
      this._toast('error', `${action} failed: ${msg}`);
    } finally {
      this.actionLoading = '';
    }
  }

  async _handleStake() {
    const id = this.tokenId.trim();
    await this._runAction('Stake', async () => {
      const staking = this._getStakingContract(false);
      if (!staking) throw new Error('Wallet not connected');
      const tx = await staking.stake(id);
      this._toast('info', `Staking token #${id}…`);
      await tx.wait();
      this._toast('success', `Staked token #${id}`);
      await this._loadStakeInfo();
      await this._loadOwnedPositions();
    });
  }

  async _handleClaim() {
    const id = this.tokenId.trim();
    await this._runAction('Claim', async () => {
      const staking = this._getStakingContract(false);
      if (!staking) throw new Error('Wallet not connected');
      const tx = await staking.claim(id);
      this._toast('info', 'Claiming rewards…');
      await tx.wait();
      this._toast('success', 'Rewards claimed');
      await this._loadStakeInfo();
    });
  }

  async _handleUnstake() {
    const id = this.tokenId.trim();
    await this._runAction('Unstake', async () => {
      const staking = this._getStakingContract(false);
      if (!staking) throw new Error('Wallet not connected');
      const tx = await staking.unstake(id);
      this._toast('info', 'Unstaking…');
      await tx.wait();
      this._toast('success', `Unstaked token #${id}`);
      await this._loadStakeInfo();
      await this._loadOwnedPositions();
    });
  }

  async _handleEmergencyWithdraw() {
    const id = this.tokenId.trim();
    await this._runAction('Emergency withdraw', async () => {
      const staking = this._getStakingContract(false);
      if (!staking) throw new Error('Wallet not connected');
      const tx = await staking.emergencyWithdraw(id);
      this._toast('info', 'Emergency withdrawing…');
      await tx.wait();
      this._toast('success', `Emergency withdrew token #${id}`);
      await this._loadStakeInfo();
      await this._loadOwnedPositions();
    });
  }

  _onTokenIdInput(e) {
    const value = e.detail?.value ?? e.target?.value ?? '';
    this.tokenId = value.replace(/[^\d]/g, '');
  }

  _selectPosition(pos) {
    this.tokenId = pos.tokenId;
    this.pickerOpen = false;
  }

  _togglePicker() {
    this.pickerOpen = !this.pickerOpen;
  }

  _renderPicker() {
    if (!this.pickerOpen) return html``;
    if (this.loadingPositions) {
      return html`<div class="picker"><div class="picker-item"><span class="muted"><span class="spinner"></span>Loading positions…</span></div></div>`;
    }
    if (!this.ownedPositions.length) {
      return html`<div class="picker"><div class="picker-item"><span class="muted">No owned Uniswap V3 positions found.</span></div></div>`;
    }
    return html`
      <div class="picker" role="listbox" aria-label="Owned positions">
        ${this.ownedPositions.map(
          (pos) => html`
            <button
              type="button"
              class="picker-item"
              role="option"
              aria-selected=${this.tokenId === pos.tokenId ? 'true' : 'false'}
              @click=${() => this._selectPosition(pos)}
            >
              <span class="token-id">#${pos.tokenId}</span>
              <span class="pair">
                ${this._shortAddress(pos.token0)} / ${this._shortAddress(pos.token1)} · ${pos.fee / 10000}%
              </span>
            </button>
          `
        )}
      </div>
    `;
  }

  _renderStakeInfo() {
    if (this.loadingStakeInfo) {
      return html`<div class="card"><span class="muted"><span class="spinner"></span>Loading stake info…</span></div>`;
    }
    if (!this.stakeInfo) return html``;
    const staked = this.stakeInfo.staked;
    const isMine = this._isStakedByMe();
    return html`
      <div class="card">
        <div class="stats">
          <div class="stat">
            <div class="stat-label">Status</div>
            <div class="stat-value">
              ${staked ? (isMine ? 'Staked by you' : 'Staked by another wallet') : 'Not staked'}
            </div>
          </div>
          <div class="stat">
            <div class="stat-label">Accrued rewards</div>
            <div class="stat-value">
              ${staked ? `${this._formatRewards(this.stakeInfo.accruedRewards)} ${this.rewardsSymbol}` : '—'}
            </div>
          </div>
          <div class="stat">
            <div class="stat-label">Cooldown remaining</div>
            <div class="stat-value">
              ${staked ? this._formatDuration(this.cooldownRemaining) : '—'}
            </div>
          </div>
          <div class="stat">
            <div class="stat-label">Owner</div>
            <div class="stat-value">${this._shortAddress(this.stakeInfo.owner)}</div>
          </div>
        </div>
      </div>
    `;
  }

  _renderActions() {
    const busy = (name) => this.actionLoading === name;
    const disabled = Boolean(this.actionLoading);
    return html`
      <div class="actions">
        <ndi-button
          variant="primary"
          ?disabled=${disabled || !this._canStake()}
          @click=${this._handleStake}
        >
          ${busy('Stake') ? html`<span class="spinner"></span>` : ''}Stake
        </ndi-button>
        <ndi-button
          variant="secondary"
          ?disabled=${disabled || !this._canClaim()}
          @click=${this._handleClaim}
        >
          ${busy('Claim') ? html`<span class="spinner"></span>` : ''}Claim
        </ndi-button>
        <ndi-button
          variant="secondary"
          ?disabled=${disabled || !this._canUnstake()}
          @click=${this._handleUnstake}
        >
          ${busy('Unstake') ? html`<span class="spinner"></span>` : ''}Unstake
        </ndi-button>
        <ndi-button
          variant="danger"
          ?disabled=${disabled || !this._canEmergencyWithdraw()}
          @click=${this._handleEmergencyWithdraw}
        >
          ${busy('Emergency withdraw') ? html`<span class="spinner"></span>` : ''}Emergency withdraw
        </ndi-button>
      </div>
    `;
  }

  render() {
    const hasAccount = Boolean(this.account);
    const hasPositions = this.ownedPositions.length > 0;
    const showEmpty = hasAccount && !this.loadingPositions && !hasPositions && !this.tokenId;

    return html`
      <div class="screen">
        <h1>Stake Uniswap V3 Position</h1>

        ${!hasAccount
          ? html`<div class="card"><span class="muted">Connect your wallet to manage staking positions.</span></div>`
          : ''}

        ${showEmpty
          ? html`
              <ndi-empty-state
                title="No positions found"
                message="You don't own any Uniswap V3 positions on this network. Mint a position to start staking."
              ></ndi-empty-state>
            `
          : ''}

        <div class="card">
          <div class="field">
            <label for="token-id-input">Position Token ID</label>
            <div class="input-row">
              <ndi-input
                id="token-id-input"
                type="text"
                inputmode="numeric"
                placeholder="Enter token ID"
                .value=${this.tokenId}
                @ndi-input=${this._onTokenIdInput}
                @input=${this._onTokenIdInput}
              ></ndi-input>
              <ndi-button
                variant="secondary"
                ?disabled=${!hasAccount || this.loadingPositions}
                @click=${this._togglePicker}
              >
                ${this.pickerOpen ? 'Close' : 'Pick owned'}
              </ndi-button>
            </div>
            ${this._renderPicker()}
            ${this.inlineError
              ? html`<div class="inline-error" role="alert">${this.inlineError}</div>`
              : ''}
          </div>
        </div>

        ${this._renderStakeInfo()}

        <div class="card">
          ${this._renderActions()}
        </div>
      </div>
    `;
  }
}

customElements.define('ethereum-staking-screen', EthereumStakingScreen);

export default EthereumStakingScreen;