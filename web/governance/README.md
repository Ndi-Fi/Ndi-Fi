# Governance preview (read-only)

Roadmap Phase 3 adds on-chain governance. Until the governance contract lands,
this is a **read-only** proposals list and detail preview: no vote controls,
only a notice that voting opens at launch (`GOVERNANCE_READ_ONLY`).

| File | Role |
| --- | --- |
| `governance-model.js` | DOM-free: normalise records, derive status, vote breakdown (always sums to 100%), quorum, time remaining, sort/filter |
| `ndi-governance.js` | `<ndi-governance>`: skeleton, empty, list and detail states |

```html
<ndi-governance loading></ndi-governance>
<script type="module">
  import './web/governance/ndi-governance.js';
  const gov = document.querySelector('ndi-governance');
  gov.proposals = await loadProposals(); // [] → empty state
  gov.removeAttribute('loading');
</script>
```

## Proposal record

```js
{
  id: 'ndip-3',                 // required
  title: 'Raise the deposit cap', // required
  description: 'Paragraph one.\n\nParagraph two.', // plain text
  proposer: '0x…',
  status: 'active',             // optional; derived from the dates if absent
  startsAt: '2027-01-10T00:00:00Z', // ms epoch, ISO string or Date
  endsAt: '2027-01-17T00:00:00Z',
  votes: { for: '1200000', against: 400000, abstain: 0n }, // whole tokens
  quorum: 1000000,              // optional
}
```

Statuses: `pending`, `active`, `succeeded`, `defeated`, `queued`, `executed`,
`canceled`, `expired`. The list shows active proposals first (ending soonest),
then pending, then closed (most recent first).

## Accessibility

- Each proposal is a `<button>` whose accessible name includes title, status,
  votes and time remaining; selecting it moves focus to the detail heading.
- "All proposals" returns to the list and restores focus to that proposal.
- Vote bars are decorative (`aria-hidden`); the same numbers are in text.
- Loading sets `aria-busy`; the skeleton respects `prefers-reduced-motion`.

`web/governance.html` shows every state with sample data.
