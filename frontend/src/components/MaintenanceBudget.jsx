import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Calculator, Check, CircleAlert, Wallet } from 'lucide-react';
import { useMaintenanceLanguage } from './MaintenanceLanguage.jsx';

function RepairList({ tickets, categories, deferred = false, onOpenTicket }) {
  const { t, money } = useMaintenanceLanguage();
  if (!tickets.length) return null;
  return <section className={`budget-repairs${deferred ? ' budget-repairs-deferred' : ''}`}>
    <h3>{deferred ? t('Deferred repairs') : t('Recommended repairs')} <span>{tickets.length}</span></h3>
    <ul>
      {tickets.map((ticket) => <li key={ticket.id}>
        <div className="budget-repair-icon" aria-hidden="true">{deferred ? <CircleAlert size={18} /> : <Check size={18} />}</div>
        <div>
          <button type="button" className="budget-ticket-link" onClick={() => onOpenTicket(ticket.id)}>
            #{ticket.id} · {t(categories[ticket.category] || ticket.category)}
          </button>
          <p>{ticket.description}</p>
          <small>{t('Priority {score}/100', { score: ticket.priority })}{deferred && <> · {t('Exceeds remaining budget')}</>}</small>
        </div>
        <strong>{money(ticket.estimated_paise)}</strong>
      </li>)}
    </ul>
  </section>;
}

export default function MaintenanceBudget({ request, send, busy, wards, categories, onOpenTicket, onConfigureWards }) {
  const { t, money } = useMaintenanceLanguage();
  const [amount, setAmount] = useState('');
  const [ward, setWard] = useState('');
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const dialog = useRef(null);
  const locked = calculating || busy;

  useEffect(() => {
    if (confirming) dialog.current.showModal();
    else dialog.current.close();
  }, [confirming]);

  function clearPlan() {
    setPlan(null);
    setError('');
  }

  async function preview(event) {
    event.preventDefault();
    clearPlan();
    setCalculating(true);
    try {
      setPlan(await request('/budget/plan', { method: 'POST', body: { amount, ward } }));
    } catch (err) {
      setError(err.message);
    } finally {
      setCalculating(false);
    }
  }

  async function approve() {
    const approved = await send('/budget/approve', {
      method: 'POST',
      body: {
        amount,
        ward,
        expected: {
          items: plan.selected.map(({ id }) => id),
          costs: plan.selected.map(({ estimated_paise }) => estimated_paise),
          total: plan.total,
        },
      },
    }, 'Budget approved for the selected verified repairs.');
    setConfirming(false);
    if (approved) clearPlan();
  }

  return <section className="budget-workspace" aria-labelledby="budget-title">
    <div className="budget-heading">
      <div className="budget-mark"><Wallet size={25} aria-hidden="true" /></div>
      <div>
        <h2 id="budget-title">{t('Repair budget')}</h2>
        <p>{t('Choose a ward and set its spending limit. Verified repairs with cost estimates are considered in priority order.')}</p>
      </div>
    </div>
    {!wards.length ? <div className="budget-empty-setup">
      <p>{t('Add ward boundaries and repair rates. Verify an issue with a ground location and a measured quantity before planning repairs.')}</p>
      <button type="button" className="maint-action maint-action-primary" onClick={onConfigureWards}>{t('Wards & rates')}</button>
    </div> : <form className="budget-form" onSubmit={preview}>
      <label htmlFor="budget-ward">{t('Ward')}</label>
      <select id="budget-ward" required value={ward} disabled={locked}
        onChange={(event) => { setWard(event.target.value); clearPlan(); }}>
        <option value="" disabled>{t('Choose a ward')}</option>
        {wards.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <label htmlFor="budget-amount">{t('Available budget (₹)')}</label>
      <div className="budget-input">
        <span aria-hidden="true">₹</span>
        <input id="budget-amount" required type="number" inputMode="decimal" min="0.01" max="1000000000" step="0.01"
          value={amount} disabled={locked} onChange={(event) => { setAmount(event.target.value); clearPlan(); }} />
      </div>
      <button className="maint-action maint-action-primary budget-preview" disabled={locked}>
        <Calculator size={18} aria-hidden="true" /> {t(calculating ? 'Calculating plan…' : 'Preview repair plan')}
      </button>
    </form>}
    {error && <p className="survey-error" role="alert">{t(error)}</p>}
    {plan && <div className="budget-plan" aria-live="polite">
      <dl className="budget-totals">
        <div><dt>{t('Budget limit')}</dt><dd>{money(plan.total + plan.balance)}</dd></div>
        <div><dt>{t('Planned cost')}</dt><dd>{money(plan.total)}</dd></div>
        <div className="budget-balance"><dt>{t('Available after plan')}</dt><dd>{money(plan.balance)}</dd></div>
      </dl>
      {!plan.selected.length && <p className="budget-empty">{plan.deferred.length
        ? t('None of the verified repairs fit this budget.') : t('No verified, costed repairs are available in this ward.')}</p>}
      <RepairList tickets={plan.selected} categories={categories} onOpenTicket={onOpenTicket} />
      <RepairList tickets={plan.deferred} categories={categories} deferred onOpenTicket={onOpenTicket} />
      {plan.selected.length > 0 && <div className="budget-actions">
        <button type="button" className="maint-action maint-action-primary" disabled={busy} onClick={() => setConfirming(true)}>
          {t('Review approval')} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>}
    </div>}
    <dialog className="budget-dialog" ref={dialog} aria-labelledby="budget-confirm-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) setConfirming(false);
    }}>
      <h3 id="budget-confirm-title">{t('Confirm budget approval')}</h3>
      {plan && <p>{t('Approve the listed repairs for {total}?', { total: money(plan.total) })}</p>}
      <div className="budget-actions">
        <button type="button" className="maint-action" autoFocus disabled={busy} onClick={() => setConfirming(false)}>{t('Cancel')}</button>
        <button type="button" className="maint-action maint-action-primary" disabled={busy} onClick={approve}>
          <Check size={17} aria-hidden="true" /> {t(busy ? 'Approving…' : 'Approve repairs')}
        </button>
      </div>
    </dialog>
  </section>;
}
