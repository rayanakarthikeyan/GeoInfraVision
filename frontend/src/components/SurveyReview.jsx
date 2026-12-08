import React, { useEffect, useState } from 'react';
import { Check, Clock3, Download, MapPin, RotateCw, ShieldCheck } from 'lucide-react';
import { Field, FindingForm } from './SurveyForms.jsx';

export const STATUS_LABELS = {
  draft: 'Draft', submitted: 'Awaiting verification', changes_requested: 'Changes requested',
  approved: 'Approved', accepted: 'Accepted', rejected: 'Rejected', pending: 'Pending',
  open: 'Open', scheduled: 'Scheduled', dismissed: 'Dismissed',
};

export function Status({ value }) {
  return <span className={`survey-status survey-status-${value}`}>{STATUS_LABELS[value] || value}</span>;
}

export const formatNumber = (value) => value == null ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
export const percent = (value) => value == null ? '—' : `${formatNumber(value)}%`;

export function SurveyStats({ visit }) {
  const { stats } = visit;
  const items = [
    [stats.photos, 'Photos'],
    [`${stats.geotagged} / ${stats.photos}`, 'GPS-tagged photos'],
    [stats.inside ?? '—', 'Capture points in boundary'],
    [stats.videos, 'Videos'],
  ];
  return (
    <div className="survey-stats">
      {items.map(([value, label]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
    </div>
  );
}

function RoadSummary({ road }) {
  return (
    <section className="survey-surface">
      <h2>Road assessment</h2>
      {road ? (
        <>
          <dl className="survey-data-list">
            <div><dt>Deficient share of assessed road</dt><dd>{percent(road.deficiency_pct)}</dd></div>
            <div><dt>Assessed length</dt><dd>{formatNumber(road.assessed_m)} m</dd></div>
            <div><dt>Deficient length</dt><dd>{formatNumber(road.deficient_m)} m</dd></div>
            <div><dt>Unassessed length</dt><dd>{road.unassessed_m == null ? 'Network length unavailable' : `${formatNumber(road.unassessed_m)} m`}</dd></div>
          </dl>
          <p className="survey-caption">{road.source}</p>
        </>
      ) : <p>Road measurements are unavailable for this survey.</p>}
    </section>
  );
}

export function Verification({ visit, viewer, admin, editable, busy, request, perform, categories }) {
  const canReview = admin && visit.status === 'submitted';
  const path = `/visits/${visit.id}`;

  function decide(event, endpoint, success) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form, event.nativeEvent.submitter));
    perform(() => request(`${path}${endpoint}`, { method: 'POST', body: data }), success);
  }

  return (
    <>
      <div className="survey-columns">
        <section className="survey-surface survey-form-surface">
          <h2><ShieldCheck size={19} /> AERIS verification</h2>
          <p><Status value={visit.status} /></p>
          {visit.reviewed_by && <p>Reviewed by {visit.reviewed_by} on {new Date(visit.reviewed_at).toLocaleDateString()}.</p>}
          {visit.review_note && <p className="survey-note">{visit.review_note}</p>}
          {canReview && (
            <form className="survey-form" onSubmit={(event) => decide(event, '/review', 'Survey decision recorded.')}>
              <Field label="Survey review notes" full><textarea name="notes" rows={2} maxLength={2000} /></Field>
              <div className="survey-actions survey-field-full">
                <button className="survey-button survey-button-primary" name="status" value="approved" disabled={busy || visit.stats.pending > 0}>
                  <Check size={16} /> Approve survey
                </button>
                <button className="survey-button" name="status" value="changes_requested" disabled={busy}>Request changes</button>
              </div>
              {visit.stats.pending > 0 && <p className="survey-caption survey-field-full">Review all pending findings before approving this survey.</p>}
            </form>
          )}
          {visit.status === 'approved' && (
            <div className="survey-actions">
              <a className="survey-button survey-button-primary" href={`/api/surveys${path}/report.pdf`}><Download size={16} /> Download PDF</a>
              <a className="survey-button" href={`/api/surveys${path}/report.csv`}>Download CSV</a>
            </div>
          )}
        </section>
        <RoadSummary road={visit.road} />
      </div>
      <section className="survey-surface survey-form-surface">
        <h2>Infrastructure findings</h2>
        <p>{visit.stats.accepted} accepted{!viewer && ` · ${visit.stats.pending} pending`}</p>
        {editable && (
          <FindingForm visit={visit} categories={categories} busy={busy}
            onSave={(body) => perform(() => request(`${path}/findings`, { method: 'POST', body }), 'Finding recorded for review.')} />
        )}
        <div className="survey-records">
          {!visit.findings.length && <p>{viewer ? 'No accepted findings were recorded for this survey.' : 'No findings recorded.'}</p>}
          {visit.findings.map((item) => {
            const evidence = visit.media.find(({ id }) => id === item.media_id);
            return (
              <article className="survey-finding" key={item.id}>
                <div className="survey-heading-row">
                  <h3>{item.title}</h3>
                  <Status value={item.status} />
                </div>
                <p className="survey-caption">{item.category} · {item.source}
                  {item.latitude != null && <> · {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}</>}
                </p>
                <p>{item.notes}</p>
                {evidence && <a className="survey-evidence-link" href={evidence.url} target="_blank" rel="noreferrer">Open evidence · {evidence.name}</a>}
                {item.review_note && <p className="survey-note">{item.review_note}</p>}
                {canReview && (
                  <form className="survey-form survey-finding-form"
                    onSubmit={(event) => decide(event, `/findings/${item.id}/review`, 'Finding reviewed.')}>
                    <Field label="Finding verification notes" full><input name="notes" required maxLength={1000} defaultValue={item.review_note || ''} /></Field>
                    <div className="survey-actions survey-field-full">
                      <button className="survey-button" name="status" value="accepted" disabled={busy}>Accept finding</button>
                      <button className="survey-button survey-button-danger" name="status" value="rejected" disabled={busy}>Reject finding</button>
                    </div>
                  </form>
                )}
                {editable && (
                  <button className="survey-button survey-button-danger" disabled={busy}
                    onClick={() => perform(() => request(`${path}/findings/${item.id}`, { method: 'DELETE' }), 'Finding removed from this draft.')}>
                    Remove finding
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}

function SurveyComparison({ visits, request }) {
  const [baseline, setBaseline] = useState(visits.at(-1).id);
  const [followUp, setFollowUp] = useState(visits[0].id);
  const [comparison, setComparison] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setComparison(null);
    setError('');
    if (baseline === followUp) return;
    Promise.all([request(`/visits/${baseline}`), request(`/visits/${followUp}`)])
      .then((data) => { if (active) setComparison(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [baseline, followUp, request]);

  const rows = comparison && [
    ['Capture date', (survey) => survey.plan.captured_on],
    ['Photos', (survey) => survey.stats.photos],
    ['GPS-tagged photos', (survey) => survey.stats.geotagged],
    ['Accepted findings', (survey) => survey.stats.accepted],
    ['Assessed road (m)', (survey) => formatNumber(survey.road?.assessed_m)],
    ['Deficient road (m)', (survey) => formatNumber(survey.road?.deficient_m)],
    ['Deficient share of assessed road', (survey) => percent(survey.road?.deficiency_pct)],
    ['Unassessed road (m)', (survey) => formatNumber(survey.road?.unassessed_m)],
    ['Measurement source', (survey) => survey.road?.source || '—'],
    ['Mapped imagery', (survey) => {
      const image = survey.media.find(({ kind }) => kind === 'orthomosaic');
      return image ? <a className="survey-evidence-link" href={image.url} target="_blank" rel="noreferrer">{image.name}</a> : '—';
    }],
  ];
  const change = comparison?.every(({ road }) => road) ? comparison[1].road.deficiency_pct - comparison[0].road.deficiency_pct : null;
  const options = visits.map((visit) => <option key={visit.id} value={visit.id}>Survey {visit.id} · {visit.captured_on}</option>);
  return (
    <section className="survey-surface">
      <h2>Compare approved surveys</h2>
      <div className="survey-form">
        <Field label="Baseline survey"><select value={baseline} onChange={(event) => setBaseline(Number(event.target.value))}>{options}</select></Field>
        <Field label="Follow-up survey"><select value={followUp} onChange={(event) => setFollowUp(Number(event.target.value))}>{options}</select></Field>
      </div>
      {baseline === followUp && <p>Choose two different surveys.</p>}
      {error && <p className="survey-error" role="alert">{error}</p>}
      {rows && (
        <div className="survey-table-wrap">
          <table className="survey-table">
            <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th><th scope="col">Follow-up</th></tr></thead>
            <tbody>{rows.map(([label, value]) => (
              <tr key={label}><th scope="row">{label}</th>{comparison.map((survey) => <td key={survey.id}>{value(survey)}</td>)}</tr>
            ))}</tbody>
          </table>
          {change != null && <p><strong>Change in assessed deficiency</strong> {change > 0 ? '+' : ''}{formatNumber(change)} percentage points</p>}
          <p className="survey-caption">Use the same road segments and measurement criteria to interpret change between visits.</p>
        </div>
      )}
    </section>
  );
}

export function SurveyHistory({ detail, admin, viewer, visitId, onSelect, busy, perform, request, onNewVisit }) {
  const { project, visits, requests, activity } = detail;
  const approved = visits.filter((visit) => visit.status === 'approved');
  const canSchedule = admin && visits.every((visit) => visit.status === 'approved');
  const base = `/projects/${project.id}`;

  function submit(event, endpoint, label, after) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    perform(() => request(`${base}${endpoint}`, { method: 'POST', body }), label, after)
      .then((success) => { if (success) form.reset(); });
  }

  return (
    <>
      <div className="survey-columns">
        <section className="survey-surface">
          <h2><Clock3 size={19} /> Survey history</h2>
          <div className="survey-records">
            {visits.map((visit) => (
              <button className={`survey-record survey-history-button${visit.id === visitId ? ' is-selected' : ''}`}
                key={visit.id} onClick={() => onSelect(visit.id)}>
                <div><strong>Survey {visit.id}</strong><span>{visit.captured_on || visit.planned_on || 'Date pending'} · {visit.reason}</span></div>
                <Status value={visit.status} />
              </button>
            ))}
          </div>
        </section>
        <section className="survey-surface survey-form-surface">
          <h2><RotateCw size={18} /> Re-survey requests</h2>
          <form className="survey-form" onSubmit={(event) => submit(event, '/requests', 'Re-survey request sent.')}>
            <Field label="Reason for a re-survey" full><textarea name="reason" required maxLength={1000} rows={2} /></Field>
            <div className="survey-actions survey-field-full">
              <button className="survey-button survey-button-primary" disabled={busy}>Send request</button>
            </div>
          </form>
          {canSchedule && (
            <form className="survey-form" onSubmit={(event) =>
              submit(event, '/visits', 'Re-survey scheduled.', ({ id }) => onNewVisit(id))}>
              <Field label="New visit objective" full><input name="reason" maxLength={1000} required /></Field>
              <div className="survey-actions survey-field-full"><button className="survey-button" disabled={busy}>Schedule visit</button></div>
            </form>
          )}
          <div className="survey-records">
            {requests.map((item) => (
              <article className="survey-finding" key={item.id}>
                <div className="survey-heading-row"><strong>{item.reason}</strong><Status value={item.status} /></div>
                <p className="survey-caption">Requested by {item.requested_by} · {new Date(item.created_at).toLocaleDateString()}</p>
                {admin && item.status === 'open' && (
                  <div className="survey-actions">
                    <button className="survey-button" disabled={busy || !canSchedule}
                      onClick={() => perform(() => request(`${base}/visits`, { method: 'POST', body: { request_id: item.id } }),
                        'Re-survey scheduled.', ({ id }) => onNewVisit(id))}>Schedule request</button>
                    <button className="survey-button" disabled={busy} onClick={() => perform(() =>
                      request(`${base}/requests/${item.id}/dismiss`, { method: 'POST' }), 'Re-survey request dismissed.')}>Dismiss</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      </div>
      {approved.length > 1 && <SurveyComparison key={approved.map(({ id }) => id).join(',')} visits={approved} request={request} />}
      {!viewer && (
        <section className="survey-surface">
          <h2>Project activity</h2>
          <div className="survey-records">
            {activity.map((item) => (
              <div className="survey-record" key={item.id}>
                <div><strong>{item.message}</strong><span>{item.actor}</span></div>
                <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

export function RoadComparison({ projects, onOpen }) {
  const approved = projects.filter(({ latestApproved }) => latestApproved).sort((left, right) =>
    (right.latestApproved.road?.deficiency_pct ?? -1) - (left.latestApproved.road?.deficiency_pct ?? -1));
  return (
    <section className="survey-surface">
      <h2>Road assessment by project</h2>
      <p>Latest approved assessments ordered by the deficient share of assessed roads.</p>
      {!approved.length ? <p>Approved surveys appear here after AERIS verification.</p> : (
        <div className="survey-table-wrap">
          <table className="survey-table">
            <thead><tr><th scope="col">Project</th><th scope="col">Capture date</th><th scope="col">Deficient share</th>
              <th scope="col">Deficient / assessed (m)</th><th scope="col">Unassessed (m)</th><th scope="col">Source</th></tr></thead>
            <tbody>{approved.map((project) => {
              const { road, captured_on, id } = project.latestApproved;
              return (
                <tr key={project.id}>
                  <th scope="row"><button className="survey-link-button" onClick={() => onOpen(project.id, id)}><MapPin size={14} /> {project.name}</button></th>
                  <td>{captured_on || '—'}</td><td>{percent(road?.deficiency_pct)}</td>
                  <td>{road ? `${formatNumber(road.deficient_m)} / ${formatNumber(road.assessed_m)}` : '—'}</td>
                  <td>{formatNumber(road?.unassessed_m)}</td><td>{road?.source || '—'}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
