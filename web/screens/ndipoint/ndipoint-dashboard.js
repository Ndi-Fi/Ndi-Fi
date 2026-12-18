import { ethers } from 'ethers';
import { useState, useEffect, useCallback } from 'react';
import { getContract } from '../../contracts/registry';
import { buildPermitSignature } from '../../utils/permit';
import { NdiCard } from '../../components/ndi-card';
import { NdiButton } from '../../components/ndi-button';
import { NdiToast } from '../../components/ndi-toast';
import { NdiError } from '../../components/ndi-error';

const ROLE_NAMES = ['MINTER', 'PAUSER', 'REWARD_DISTRIBUTOR'];

export default function NdiPointDashboard({ account, provider, signer }) {
  const [ndiPoint, setNdiPoint] = useState(null);
  const [balance, setBalance] = useState(null);
  const [claimableRewards, setClaimableRewards] = useState(null);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [permitLoading, setPermitLoading] = useState(false);
  const [toast, setToast] = useState(null);

  const loadContract = useCallback(async () => {
    if (!provider) return;
    try {
      setLoading(true);
      setError(null);
      const contract = await getContract('NdiPoint', provider);
      setNdiPoint(contract);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [provider]);

  useEffect(() => {
    loadContract();
  }, [loadContract]);

  const loadAccountData = useCallback(async () => {
    if (!ndiPoint || !account) return;
    try {
      setLoading(true);
      setError(null);

      const [balanceResult, rewardsResult] = await Promise.all([
        ndiPoint.balanceOf(account),
        ndiPoint.claimableRewards(account),
      ]);

      setBalance(ethers.formatUnits(balanceResult, 18));
      setClaimableRewards(ethers.formatUnits(rewardsResult, 18));

      const roleResults = await Promise.all(
        ROLE_NAMES.map(async (roleName) => {
          try {
            const roleHash = await ndiPoint[`${roleName}_ROLE`]();
            const hasRole = await ndiPoint.hasRole(roleHash, account);
            return hasRole ? roleName : null;
          } catch {
            return null;
          }
        })
      );

      setRoles(roleResults.filter(Boolean));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [ndiPoint, account]);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const handlePermit = useCallback(async () => {
    if (!ndiPoint || !signer || !account) return;
    try {
      setPermitLoading(true);
      setError(null);

      const value = ethers.parseUnits('0', 18);
      const deadline = Math.floor(Date.now() / 1000) + 3600;

      const signature = await buildPermitSignature({
        signer,
        token: ndiPoint,
        owner: account,
        spender: account,
        value,
        deadline,
      });

      const tx = await ndiPoint.permit(
        account,
        account,
        value,
        deadline,
        signature.v,
        signature.r,
        signature.s
      );

      await tx.wait();

      setToast({ type: 'success', message: 'Permit submitted successfully' });
      await loadAccountData();
    } catch (err) {
      setError(err);
      setToast({ type: 'error', message: err?.message || 'Permit failed' });
    } finally {
      setPermitLoading(false);
    }
  }, [ndiPoint, signer, account, loadAccountData]);

  if (error) {
    return <NdiError error={error} onRetry={loadAccountData} />;
  }

  return (
    <div className="ndipoint-dashboard">
      {toast && (
        <NdiToast
          type={toast.type}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      <NdiCard title="NDI Balance" loading={loading}>
        <span className="ndi-balance">{balance ?? '—'}</span>
      </NdiCard>

      <NdiCard title="Claimable Rewards" loading={loading}>
        <span className="ndi-rewards">{claimableRewards ?? '—'}</span>
      </NdiCard>

      {roles.length > 0 && (
        <NdiCard title="Roles">
          <div className="ndi-role-badges">
            {roles.map((role) => (
              <span key={role} className="ndi-role-badge">
                {role}
              </span>
            ))}
          </div>
        </NdiCard>
      )}

      <NdiCard title="Permit">
        <NdiButton
          loading={permitLoading}
          disabled={!ndiPoint || !signer || !account}
          onClick={handlePermit}
        >
          Sign & Submit Permit
        </NdiButton>
      </NdiCard>
    </div>
  );
}