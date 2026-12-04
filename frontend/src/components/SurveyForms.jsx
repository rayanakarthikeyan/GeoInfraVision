import React, { useState } from 'react';
import { CalendarCheck, Check, ClipboardList, Plus, UserRound } from 'lucide-react';

export const ROLE_NAMES = {
  admin: 'Super Admin',
  operator: 'Drone Survey Operator',
  viewer: 'Municipal Viewer',
};

export function Field({ label, children, full = false }) {
  return <label className={`survey-field${full ? ' survey-field-full' : ''}`}><span>{label}</span>{children}</label>;
}

export function ProjectForm({ users, busy, onCreate, onCancel }) {
  const [geojson, setGeojson] = useState('');
  const [boundaryError, setBoundaryError] = useState('');

  async function loadBoundary(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBoundaryError('');
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose a GeoJSON file up to 2 MB.');
      const contents = await file.text();
      JSON.parse(contents);
      setGeojson(contents);
    } catch (error) {
      setBoundaryError(error instanceof SyntaxError ? 'That file does not contain valid JSON.' : error.message);
    }
  }

  function submit(event) {
    event.preventDefault();
    const { south, north, west, east, ...data } = Object.fromEntries(new FormData(event.currentTarget));
    if (geojson.trim()) {
      data.boundary = geojson.trim();
    } else if ([south, north, west, east].some(Boolean)) {
      const [s, n, w, e] = [south, north, west, east].map(Number);
      if (![south, north, west, east].every(Boolean) || s >= n || w >= e) {
        setBoundaryError('Enter all four edges with south below north and west below east.');
        return;
      }
      data.boundary = { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
    }
    setBoundaryError('');
    onCreate(data);
  }

  return (
    <section className="survey-surface survey-form-surface">
      <h2>New survey project</h2>
      <p>Each project starts with a draft survey. Assign a local operator to make it available in their dashboard.</p>
      <form className="survey-form" onSubmit={submit}>
        <Field label="Project name"><input name="name" required maxLength={140} /></Field>
        <Field label="Location"><input name="location" required maxLength={180} /></Field>
        <Field label="Priority">
          <select name="priority"><option>Routine</option><option>High</option><option>Urgent</option></select>
        </Field>
        <Field label="Assigned operator">
          <select name="operator_id">
            <option value="">Unassigned</option>
            {users.filter((user) => user.role === 'operator').map((user) => (
              <option key={user.id} value={user.id}>{user.display_name} ({user.username})</option>
            ))}
          </select>
        </Field>
        <Field label="Survey brief and expected outputs" full><textarea name="instructions" rows={3} maxLength={3000} /></Field>
        <details className="survey-form-group survey-field-full">
          <summary>Project boundary</summary>
          <p>Choose a WGS84 GeoJSON polygon or enter the edges of a rectangular survey area.</p>
          <div className="survey-form">
            <Field label="GeoJSON file" full><input type="file" accept=".geojson,.json" onChange={loadBoundary} /></Field>
            <Field label="Boundary GeoJSON" full><textarea value={geojson} onChange={(event) => setGeojson(event.target.value)} rows={3} /></Field>
            {['South', 'West', 'North', 'East'].map((edge) => (
              <Field key={edge} label={`${edge} edge (°)`}>
                <input name={edge.toLowerCase()} type="number" step="any"
                  min={['South', 'North'].includes(edge) ? -85.05112878 : -180}
                  max={['South', 'North'].includes(edge) ? 85.05112878 : 180} disabled={Boolean(geojson.trim())} />
              </Field>
            ))}
          </div>
        </details>
        {boundaryError && <p className="survey-error survey-field-full" role="alert">{boundaryError}</p>}
        <div className="survey-actions survey-field-full">
          <button className="survey-button survey-button-primary" disabled={busy}><Plus size={16} /> Create project</button>
          <button type="button" className="survey-button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

export function AccountsPanel({ users, busy, onCreate, onChangeLocalPassword }) {
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    onCreate(Object.fromEntries(new FormData(form))).then((saved) => { if (saved) form.reset(); });
  }

  function changePassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    onChangeLocalPassword(Object.fromEntries(new FormData(form))).then((saved) => { if (saved) form.reset(); });
  }

  return (
    <>
      <div className="survey-columns">
        <section className="survey-surface">
          <h2><UserRound size={19} /> Local accounts</h2>
          <div className="survey-records">
            {users.map((user) => (
              <div key={user.id} className="survey-record">
                <div><strong>{user.display_name}</strong><span>{user.username}</span></div>
                <small>{ROLE_NAMES[user.role]}</small>
              </div>
            ))}
            {!users.length && <p>Create a named account to assign surveys or give municipal viewing access.</p>}
          </div>
        </section>
        <section className="survey-surface survey-form-surface">
          <h2>Create local account</h2>
          <form className="survey-form" onSubmit={submit}>
            <Field label="Display name"><input name="name" required maxLength={100} /></Field>
            <Field label="Username"><input name="username" autoComplete="off" required minLength={3} maxLength={40} /></Field>
            <Field label="Role">
              <select name="role" defaultValue="operator">
                {Object.entries(ROLE_NAMES).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
              </select>
            </Field>
            <Field label="Password"><input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></Field>
            <div className="survey-actions survey-field-full">
              <button className="survey-button survey-button-primary" disabled={busy}><Plus size={16} /> Create account</button>
            </div>
          </form>
        </section>
      </div>
      {onChangeLocalPassword && (
        <section className="survey-surface survey-form-surface">
          <h2>Local administrator password</h2>
          <form className="survey-form" onSubmit={changePassword}>
            <Field label="Current administrator password"><input name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} /></Field>
            <Field label="New administrator password"><input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></Field>
            <div className="survey-actions survey-field-full">
              <button className="survey-button" disabled={busy}>Update administrator password</button>
            </div>
          </form>
        </section>
      )}
    </>
  );
}

export function FlightPlanning({ visit, checklist, editable, busy, onSave, onSubmit }) {
  const { plan, road } = visit;

  function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { assessed_m, deficient_m, network_m, source, ...values } = Object.fromEntries(form);
    onSave({ plan: { ...values, checklist: form.getAll('checklist') }, road: { assessed_m, deficient_m, network_m, source } });
  }

  return (
    <section className="survey-surface survey-form-surface">
      <h2><CalendarCheck size={19} /> Flight details</h2>
      {visit.status === 'changes_requested' && <p className="survey-warning">Changes requested. {visit.review_note}</p>}
      <form onSubmit={save}>
        <fieldset disabled={!editable || busy} className="survey-form">
          <Field label="Planned date"><input type="date" name="planned_on" defaultValue={plan.planned_on || ''} /></Field>
          <Field label="Capture date"><input type="date" name="captured_on" defaultValue={plan.captured_on || ''} /></Field>
          <Field label="Aircraft"><input name="aircraft" maxLength={100} defaultValue={plan.aircraft} /></Field>
          <Field label="Flight log reference"><input name="flight_reference" maxLength={200} defaultValue={plan.flight_reference || ''} /></Field>
          <Field label="Recorded altitude (m)"><input name="altitude_m" type="number" step="any" min="0" max="10000" defaultValue={plan.altitude_m ?? ''} /></Field>
          <div className="survey-form">
            <Field label="Front overlap (%)"><input name="front_overlap_pct" type="number" step="any" min="0" max="100" defaultValue={plan.front_overlap_pct ?? ''} /></Field>
            <Field label="Side overlap (%)"><input name="side_overlap_pct" type="number" step="any" min="0" max="100" defaultValue={plan.side_overlap_pct ?? ''} /></Field>
          </div>
          <div className="survey-form-group survey-field-full">
            <h3><ClipboardList size={16} /> Pre-flight checklist</h3>
            <div className="survey-checklist">
              {Object.entries(checklist).map(([key, label]) => (
                <label key={key}><input type="checkbox" name="checklist" value={key} defaultChecked={plan.checklist?.includes(key)} /> {label}</label>
              ))}
            </div>
          </div>
          <Field label="Flight notes" full><textarea name="notes" maxLength={2000} defaultValue={plan.notes || ''} rows={3} /></Field>
          <div className="survey-form-group survey-field-full">
            <h3>Road assessment</h3>
            <p>Enter measured lengths from a field inspection or an identified GIS source. Leave the assessment blank if measurements are unavailable.</p>
            <div className="survey-form">
              <Field label="Assessed road (m)"><input name="assessed_m" type="number" min="1" max="10000000" step="any" defaultValue={road?.assessed_m ?? ''} /></Field>
              <Field label="Deficient road (m)"><input name="deficient_m" type="number" min="0" max="10000000" step="any" defaultValue={road?.deficient_m ?? ''} /></Field>
              <Field label="Known road network (m)"><input name="network_m" type="number" min="1" max="10000000" step="any" defaultValue={road?.network_m ?? ''} /></Field>
              <Field label="Measurement source"><input name="source" maxLength={500} defaultValue={road?.source || ''} /></Field>
            </div>
          </div>
          {editable && (
            <div className="survey-actions survey-field-full">
              <button className="survey-button survey-button-primary"><Check size={16} /> Save flight details</button>
              <button type="button" className="survey-button" onClick={onSubmit}>Submit saved survey for review</button>
            </div>
          )}
        </fieldset>
      </form>
    </section>
  );
}

export function FindingForm({ visit, categories, busy, onSave }) {
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    onSave(Object.fromEntries(new FormData(form))).then((saved) => { if (saved) form.reset(); });
  }
  return (
    <details className="survey-form-group">
      <summary>Record a finding</summary>
      <form className="survey-form" onSubmit={submit}>
        <Field label="Finding title"><input name="title" maxLength={160} required /></Field>
        <Field label="Category"><select name="category">{categories.map((category) => <option key={category}>{category}</option>)}</select></Field>
        <Field label="Observation notes" full><textarea name="notes" rows={2} required maxLength={2000} /></Field>
        <Field label="Evidence file" full>
          <select name="media_id">
            <option value="">No linked file</option>
            {visit.media.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="Finding latitude (°)"><input name="latitude" type="number" step="any" min="-85.05112878" max="85.05112878" /></Field>
        <Field label="Finding longitude (°)"><input name="longitude" type="number" step="any" min="-180" max="180" /></Field>
        <div className="survey-actions survey-field-full"><button className="survey-button survey-button-primary" disabled={busy}><Plus size={16} /> Add finding</button></div>
      </form>
    </details>
  );
}
