import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ArrowLeft, ClipboardList, MapPin } from 'lucide-react';
import { pendingPackets, queuePacket, removePacket } from '../utils/packetQueue.js';
import './survey.css';
import './maintenance.css';

const apiRoot = '/api/maintenance';
const money = (paise) => paise == null ? 'Estimate unavailable' :
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const statusLabels = { candidate: 'Candidate', verified: 'Verified issue', approved: 'Work approved', verified_fixed: 'Verified fixed' };
const center = [17.346, 78.305];
const colors = { fixed: '#047857', high: '#b91c1c', medium: '#b76c06', low: '#2563eb' };
const pinColor = (item) => item.status === 'verified_fixed' ? colors.fixed : item.priority >= 70 ? colors.high :
  item.priority >= 45 ? colors.medium : colors.low;
const values = (event) => Object.fromEntries(new FormData(event.currentTarget));

async function maintenanceRequest(path, { token, method = 'GET', body } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  let data = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    data = JSON.stringify(body);
  }
  const response = await fetch(apiRoot + path, { method, headers, body: data });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || 'GeoInfraVision could not complete the request.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function Field({ label, children, wide }) {
  return <label className={wide ? 'maint-wide' : ''}>{label}{children}</label>;
}

function CategorySelect({ categories, value }) {
  return <select name="category" defaultValue={value || Object.keys(categories)[0]} required>
    {Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select>;
}

function WardMap({ wards, tickets = [], selected, point, onPoint, onSelect, label = 'Maintenance ward map' }) {
  const element = useRef(null);
  const mapRef = useRef(null);
  const didFit = useRef(false);
  const events = useRef({ onPoint, onSelect });
  events.current = { onPoint, onSelect };
  useEffect(() => {
    const map = L.map(element.current, {
      scrollWheelZoom: false, attributionControl: false, trackResize: false,
      zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false,
    }).setView(center, 15);
    mapRef.current = map;
    map.on('click', ({ latlng }) => events.current.onPoint?.({
      latitude: latlng.lat.toFixed(6), longitude: latlng.lng.toFixed(6),
    }));
    const observer = new ResizeObserver(() => {
      if (mapRef.current === map) map.invalidateSize({ pan: false, animate: false });
    });
    observer.observe(element.current);
    return () => {
      mapRef.current = null;
      observer.disconnect();
      didFit.current = false;
      map.stop();
      map.remove();
    };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    const layers = L.featureGroup().addTo(map);
    for (const ward of wards) {
      const polygon = L.geoJSON(ward.geometry, {
        style: { color: '#0f766e', weight: 1.5, fillColor: '#99f6e4', fillOpacity: 0.22 },
      }).addTo(layers);
      const labelNode = document.createElement('span');
      labelNode.textContent = ward.name;
      polygon.bindTooltip(labelNode);
    }
    for (const ticket of tickets) {
      if (ticket.latitude == null || ticket.longitude == null) continue;
      const pin = L.circleMarker([ticket.latitude, ticket.longitude], {
        color: '#fff', weight: selected === ticket.id ? 3 : 2,
        radius: selected === ticket.id ? 10 : 7, fillColor: pinColor(ticket), fillOpacity: 1,
      }).addTo(layers);
      const labelNode = document.createElement('span');
      labelNode.textContent = `#${ticket.id} · ${statusLabels[ticket.status]}`;
      pin.bindTooltip(labelNode).on('click', () => events.current.onSelect?.(ticket.id));
    }
    const bounds = layers.getBounds();
    if (!didFit.current && bounds.isValid()) {
      map.fitBounds(bounds, { padding: [26, 26], maxZoom: 17, animate: false });
      didFit.current = true;
    }
    const latitude = Number(point?.latitude);
    const longitude = Number(point?.longitude);
    if (point?.latitude && point?.longitude && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      L.circleMarker([latitude, longitude], { radius: 6, color: '#111827', fillColor: '#fff', fillOpacity: 1 }).addTo(layers);
    }
    return () => layers.remove();
  }, [wards, tickets, selected, point]);
  return <div className="maintenance-map" ref={element} role="region" aria-label={label} />;
}

function CoordinateFields({ point, setPoint }) {
  return <>
    <Field label="Latitude"><input name="latitude" type="number" step="any" min="-85" max="85" value={point.latitude}
      onChange={(event) => setPoint({ ...point, latitude: event.target.value })} /></Field>
    <Field label="Longitude"><input name="longitude" type="number" step="any" min="-180" max="180" value={point.longitude}
      onChange={(event) => setPoint({ ...point, longitude: event.target.value })} /></Field>
  </>;
}

const emptyPoint = { latitude: '', longitude: '' };
const emptyDashboard = { wards: [], tickets: [], rates: [], complaints: [], categories: {} };

export function CitizenReports() {
  const [info, setInfo] = useState(emptyDashboard);
  const [point, setPoint] = useState(emptyPoint);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    maintenanceRequest('/public/map').then(setInfo).catch((err) => setError(err.message));
  }, []);
  async function submit(event, check = false) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = values(event);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (check) {
        const result = await maintenanceRequest(`/public/reports/${encodeURIComponent(input.reference.trim())}`);
        setMessage(result.status);
      } else {
        const result = await maintenanceRequest('/public/reports', { method: 'POST', body: input });
        setMessage(`Report received. Tracking reference ${result.reference}`);
        form.reset();
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="maintenance-shell">
    <a href="#" className="maintenance-back"><ArrowLeft size={16} /> Back to sign in</a>
    <h1>Report a street issue</h1>
    <div className="maintenance-columns">
      <section className="maint-card">
        <h2>Choose the issue location</h2>
        <WardMap wards={info.wards} point={point} onPoint={setPoint} label="Citizen issue pin map" />
        <p className="maint-help">Click the map to drop a pin or enter coordinates from the location.</p>
      </section>
      <section className="maint-card">
        <h2>Issue details</h2>
        <form className="maint-grid" onSubmit={submit}>
          <CoordinateFields point={point} setPoint={setPoint} />
          <Field label="Issue category" wide><CategorySelect categories={info.categories} /></Field>
          <Field label="What needs attention?" wide><textarea name="description" required maxLength={700} /></Field>
          <button className="survey-button survey-button-primary" disabled={busy}>Send issue report</button>
        </form>
        <h2>Check a report</h2>
        <form className="maint-inline" onSubmit={(event) => submit(event, true)}>
          <Field label="Tracking reference"><input name="reference" required /></Field>
          <button className="survey-button" disabled={busy}>Check status</button>
        </form>
        {message && <p className="survey-success" role="status">{message}</p>}
        {error && <p className="survey-error" role="alert">{error}</p>}
      </section>
    </div>
  </main>;
}

function IssueForm({ ticket, categories, point, setPoint, onSubmit, busy, context }) {
  const editable = Boolean(ticket);
  return <form className="maint-grid" onSubmit={(event) => {
    event.preventDefault();
    onSubmit(values(event));
  }}>
    <Field label="Issue category"><CategorySelect categories={categories} value={ticket?.category || context?.category} /></Field>
    <Field label="Severity">
      <select name="severity" defaultValue={ticket?.severity ?? 2}>
        <option value="1">1 · Minor</option><option value="2">2 · Low</option>
        <option value="3">3 · Moderate</option><option value="4">4 · Serious</option><option value="5">5 · Urgent</option>
      </select>
    </Field>
    <Field label="Issue description" wide><textarea name="description" required maxLength={1200} defaultValue={ticket?.description} /></Field>
    <CoordinateFields point={point} setPoint={setPoint} />
    <Field label="Ground location source" wide>
      <input name="location_source" defaultValue={ticket?.location_source} placeholder="Surveyed point or verified pin" />
    </Field>
    {editable && <>
      <Field label="Nearby school or hospital"><input name="facility" defaultValue={ticket.facility} /></Field>
      <Field label="Facility distance (m)"><input type="number" name="facility_distance" min="0" step="any" defaultValue={ticket.facility_distance ?? ''} /></Field>
      <Field label="Measured quantity"><input name="quantity" type="number" min="0" step="any" defaultValue={ticket.quantity ?? ''} /></Field>
      <Field label="Unit"><select name="quantity_unit" defaultValue={ticket.quantity_unit || 'm²'}>
        <option>m²</option><option>m³</option><option>each</option>
      </select></Field>
      <Field label="Measurement source" wide><input name="measurement_source" defaultValue={ticket.measurement_source || ''} /></Field>
      <details className="maint-wide"><summary>Estimate area from a calibrated image</summary>
        <div className="maint-grid">
          <Field label="Image rectangle width (px)"><input type="number" name="pixels_width" step="any" min="1" /></Field>
          <Field label="Image rectangle height (px)"><input type="number" name="pixels_height" step="any" min="1" /></Field>
          <Field label="Verified ground scale (m/px)"><input type="number" name="metres_per_pixel" step="any" min="0.00001" /></Field>
        </div>
      </details>
      <Field label="Repair assignee"><input name="assignee" defaultValue={ticket.assignee} /></Field>
      <Field label="Review outcome"><select name="status" defaultValue={ticket.status}>
        <option value="candidate">Candidate</option><option value="verified">Verified issue</option>
      </select></Field>
      <Field label="Review notes" wide><textarea name="review_note" defaultValue={ticket.review_note || ''} /></Field>
    </>}
    <button className="survey-button survey-button-primary" disabled={busy}>{editable ? 'Save review' : 'Add proposed issue'}</button>
  </form>;
}

function EvidenceAudit({ ticket, send, busy }) {
  const [privateView, setPrivateView] = useState(false);
  const before = ticket.evidence.find((item) => item.phase === 'before');
  const after = ticket.evidence.find((item) => item.phase === 'after');
  return <section className="maint-card">
    <div className="maint-inline maint-spread">
      <h2>Before and after audit</h2>
      <label><input type="checkbox" checked={privateView} onChange={(event) => setPrivateView(event.target.checked)} /> Officer view of originals</label>
    </div>
    <div className="maintenance-columns">
      {[['Before', before], ['After', after]].map(([label, evidence]) => <figure key={label} className="maint-photo">
        <figcaption>{label}</figcaption>
        {evidence ? <img key={`${evidence.id}-${privateView}`}
          src={`${apiRoot}/evidence/${evidence.id}${privateView ? '?private=1' : ''}`}
          onError={(event) => { if (event.currentTarget.src.endsWith('?private=1')) event.currentTarget.src = `${apiRoot}/evidence/${evidence.id}`; }}
          alt={`${label} evidence`} /> : <p>Awaiting evidence</p>}
        {evidence && <small>{evidence.source}</small>}
      </figure>)}
    </div>
    {ticket.status !== 'verified_fixed' && <form className="maint-grid" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      send(`/tickets/${ticket.id}/evidence`, { method: 'POST', body: new FormData(form) }, 'Evidence saved.').then((ok) => ok && form.reset());
    }}>
      <Field label="Evidence phase"><select name="phase"><option value="before">Before</option>
        {ticket.status === 'approved' && <option value="after">After</option>}</select></Field>
      <Field label="Photo"><input type="file" name="photo" accept="image/jpeg,image/png" required /></Field>
      <Field label="Evidence date or source" wide><input name="source" required maxLength={280} /></Field>
      <button className="survey-button" disabled={busy}>Save photo</button>
    </form>}
    {ticket.status === 'approved' && before && after && <form className="maint-grid" onSubmit={(event) => {
      event.preventDefault();
      const input = values(event);
      send(`/tickets/${ticket.id}/verify`, { method: 'POST', body: { notes: input.notes, same_site: input.same_site === 'on' } }, 'Repair verified fixed.');
    }}>
      <Field label="Repair verification notes" wide><textarea name="notes" required /></Field>
      <label className="maint-wide"><input name="same_site" type="checkbox" required /> I reviewed both photos and confirmed the same issue location and repair.</label>
      <button className="survey-button survey-button-primary" disabled={busy}>Verify fixed</button>
    </form>}
  </section>;
}

function BudgetPanel({ request, send, busy }) {
  const [amount, setAmount] = useState('');
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  const [calculating, setCalculating] = useState(false);
  return <section className="maint-card">
    <h2>Repair budget</h2>
    <p className="maint-help">The plan selects verified, costed ward tickets by priority within the available budget.</p>
    <form className="maint-inline" onSubmit={async (event) => {
      event.preventDefault();
      setCalculating(true);
      setError('');
      setPlan(null);
      try { setPlan(await request('/budget/plan', { method: 'POST', body: { amount } })); }
      catch (err) { setError(err.message); }
      finally { setCalculating(false); }
    }}>
      <Field label="Total available budget (₹)"><input required type="number" min="0.01" step="0.01" value={amount}
        onChange={(event) => { setAmount(event.target.value); setPlan(null); }} /></Field>
      <button className="survey-button survey-button-primary" disabled={calculating || busy}>Plan repairs</button>
    </form>
    {error && <p className="survey-error" role="alert">{error}</p>}
    {plan && (plan.selected.length ? <>
      <ul>{plan.selected.map((ticket) => <li key={ticket.id}>#{ticket.id} · {ticket.description} · {money(ticket.estimated_paise)}</li>)}</ul>
      <p><strong>Planned {money(plan.total)}</strong> · Remaining {money(plan.balance)}</p>
      <button className="survey-button survey-button-primary" disabled={busy}
        onClick={async () => { if (await send('/budget/approve', {
          method: 'POST', body: { amount, expected: { items: plan.selected.map(({ id }) => id), total: plan.total } },
        }, 'Budget approved for the selected verified repairs.')) setPlan(null); }}>
        Approve repair budget
      </button>
    </> : <p>No verified, costed ward tickets fit this budget.</p>)}
  </section>;
}

function SettingsPanel({ data, send, busy }) {
  const [error, setError] = useState('');
  return <div className="maintenance-columns">
    <section className="maint-card">
      <h2>Ward boundaries</h2>
      <p className="maint-help">{data.wards.length} wards loaded. Supply a WGS84 GeoJSON FeatureCollection.</p>
      <details><summary>Ward import fields</summary><p className="maint-help">Include <code>ward_id</code>, <code>name</code>, and <code>source</code>.
        Optional fields are <code>zone</code>, <code>officer</code>, <code>population</code>, and <code>equity</code> (0–100).</p></details>
      <form className="maint-grid" onSubmit={async (event) => {
        event.preventDefault();
        const file = new FormData(event.currentTarget).get('wards');
        setError('');
        try { await send('/wards', { method: 'POST', body: JSON.parse(await file.text()) }, 'Ward boundaries imported.'); }
        catch { setError('The selected file is not readable GeoJSON.'); }
      }}>
        <Field label="GeoJSON file" wide><input name="wards" type="file" accept=".geojson,.json" required /></Field>
        <button className="survey-button" disabled={busy}>Replace ward boundaries</button>
      </form>
      {error && <p className="survey-error">{error}</p>}
    </section>
    <section className="maint-card">
      <h2>Schedule of Rates</h2>
      <form className="maint-grid" onSubmit={(event) => { event.preventDefault(); send('/rates', { method: 'POST', body: values(event) }, 'Rate saved.'); }}>
        <Field label="Category"><CategorySelect categories={data.categories} /></Field>
        <Field label="Unit"><select name="unit"><option>m²</option><option>m³</option><option>each</option></select></Field>
        <Field label="Unit rate in rupees"><input name="rate" type="number" step="0.01" min="0.01" required /></Field>
        <Field label="Schedule and year"><input name="source" required placeholder="Schedule title, item and year" /></Field>
        <button className="survey-button" disabled={busy}>Save rate</button>
      </form>
      <ul>{data.rates.map((rate) => <li key={rate.category}>{data.categories[rate.category]} · {money(rate.paise)} / {rate.unit} · {rate.source}</li>)}</ul>
    </section>
  </div>;
}

function EdgePanel({ request, session, send, busy }) {
  const [data, setData] = useState({ packets: [], categories: {} });
  const [packetId, setPacketId] = useState('');
  const [frameIndex, setFrameIndex] = useState(0);
  const [point, setPoint] = useState(emptyPoint);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const syncActive = useRef(false);

  const refresh = useCallback(async () => {
    const payload = await request('/packets');
    setData(payload);
    setPacketId((value) => value || payload.packets[0]?.id || '');
  }, [request]);
  useEffect(() => { refresh().catch((err) => setError(err.message)); }, [refresh]);
  const sync = useCallback(async () => {
    if (syncActive.current) return;
    syncActive.current = true;
    try {
      const owner = session.username;
      const packets = await pendingPackets(owner);
      setPending(packets.length);
      let imported = 0;
      for (const record of packets) {
        try {
          await request('/packets/import', { method: 'POST', body: record.packet });
          await removePacket(record.key);
          imported += 1;
        } catch (err) {
          setError(err.status && err.status < 500 ? err.message : 'Connection unavailable. The packet is queued for retry.');
          break;
        }
      }
      setPending(packets.length - imported);
      if (imported) {
        await refresh();
        if (imported === packets.length) setError('');
      }
    } finally { syncActive.current = false; }
  }, [session.username, request, refresh]);
  useEffect(() => {
    const retry = () => sync().catch((err) => setError(err.message));
    retry();
    window.addEventListener('online', retry);
    const timer = setInterval(retry, 20000);
    return () => { clearInterval(timer); window.removeEventListener('online', retry); };
  }, [sync]);
  const packet = data.packets.find(({ id }) => id === packetId);
  const frame = packet?.frames.find(({ index }) => index === frameIndex) || packet?.frames[0];
  const candidates = packet?.candidates.filter((item) => item.frame === frame?.index) ?? [];
  return <div className="maintenance-columns">
    <section className="maint-card">
      <h2>Process drone footage locally</h2>
      <form className="maint-grid" onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = new FormData(form);
        if (!body.get('gps')?.size) body.delete('gps');
        const result = await send('/packets', { method: 'POST', body }, 'Privacy-masked keyframe packet is ready.');
        if (result) { form.reset(); setPacketId(result.id); setFrameIndex(0); await refresh(); }
      }}>
        <Field label="Packet title" wide><input name="label" maxLength={140} /></Field>
        <Field label="Drone video" wide><input type="file" name="video" accept="video/*,.mp4,.mov" required /></Field>
        <Field label="Synchronized GPS log (optional)" wide><input type="file" name="gps" accept=".csv,text/csv" /></Field>
        <p className="maint-help maint-wide">Use CSV columns <code>time_sec,latitude,longitude</code> referenced to the start of the video. GPS tags show the aircraft position.</p>
        <button className="survey-button survey-button-primary" disabled={busy}>{busy ? 'Processing…' : 'Create edge packet'}</button>
      </form>
      <hr />
      <h2>Transfer a masked packet</h2>
      <Field label="Queue packet JSON"><input type="file" accept=".json,application/json" onChange={async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
          const item = JSON.parse(await file.text());
          if (!/^[a-f0-9-]{36}$/i.test(item.id || '') || !Array.isArray(item.frames)) throw new Error('Choose a GeoInfraVision edge packet.');
          await queuePacket(session.username, item);
          await sync();
        } catch (err) { setError(err.message); }
        event.target.value = '';
      }} /></Field>
      {pending > 0 && <p className="maint-help">{pending} queued packet{pending > 1 ? 's' : ''}. Upload retries when the receiver is reachable.</p>}
      {error && <p className="survey-error" role="alert">{error}</p>}
    </section>
    <section className="maint-card">
      <h2>Review keyframes</h2>
      {data.packets.length ? <>
        <Field label="Packet"><select value={packetId} onChange={(event) => { setPacketId(event.target.value); setFrameIndex(0); setPoint(emptyPoint); }}>
          {data.packets.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select></Field>
        {packet && <div className="maint-inline">
          <a className="survey-button" href={`${apiRoot}/packets/${packet.id}/download`}>Download masked packet</a>
          <span className="maint-help">{packet.frames.length} frames · {packet.model}</span>
        </div>}
        {frame && <>
          <Field label="Frame"><select value={frame.index} onChange={(event) => { setFrameIndex(Number(event.target.value)); setPoint(emptyPoint); }}>
            {packet.frames.map((item) => <option value={item.index} key={item.index}>{item.time_sec.toFixed(1)} s</option>)}
          </select></Field>
          <img className="maint-frame" src={`${apiRoot}/packets/${packet.id}/frames/${frame.index}`} alt="Privacy-masked drone frame" />
          {frame.aircraft && <p className="maint-help">Aircraft GPS {frame.aircraft.latitude.toFixed(6)}, {frame.aircraft.longitude.toFixed(6)}</p>}
          <p className="maint-help">{candidates.length
            ? `Screening suggested ${candidates.map(({ category }) => data.categories[category]).join(', ')}. Confirm the issue from the original before adding it.`
            : 'No automatic candidate in this frame. Add a field observation if you saw an issue.'}</p>
          <IssueForm key={`${packet.id}-${frame.index}`} categories={data.categories} point={point} setPoint={setPoint}
            context={candidates[0]} busy={busy} onSubmit={async (input) => {
              await send(`/packets/${packet.id}/tickets`, { method: 'POST', body: { ...input, frame: frame.index } },
                'Frame linked to a proposed issue.');
            }} />
        </>}
      </> : <p>Processed packets will appear here.</p>}
    </section>
  </div>;
}

export default function MaintenanceWorkspace({ session, onBack, onSignOut }) {
  const officer = session.access === 'admin' && Boolean(session.username);
  const [tab, setTab] = useState(officer ? 'issues' : 'edge');
  const [data, setData] = useState(emptyDashboard);
  const [selected, setSelected] = useState(null);
  const [point, setPoint] = useState(emptyPoint);
  const [filter, setFilter] = useState('open');
  const [wardFilter, setWardFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const request = useCallback((path, options) => maintenanceRequest(path, { token: session.token, ...options }), [session.token]);
  const refresh = useCallback(() => officer ? request('/dashboard').then(setData) : Promise.resolve(), [officer, request]);
  useEffect(() => { refresh().catch((err) => setError(err.message)); }, [refresh]);
  const ticket = data.tickets.find(({ id }) => id === selected);
  const shown = data.tickets.filter((item) => (filter === 'all' || (filter === 'open' && item.status !== 'verified_fixed') ||
    item.status === filter) && (!wardFilter || item.ward?.id === wardFilter));
  const canWork = ['operator', 'admin'].includes(session.access) && session.username;

  function select(id) {
    setSelected(id);
    const item = data.tickets.find((row) => row.id === id);
    setPoint(item ? { latitude: item.latitude ?? '', longitude: item.longitude ?? '' } : emptyPoint);
  }

  async function send(path, options, success) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await request(path, options);
      setMessage(result.merged ? `Evidence merged into nearby ticket #${result.id}.` : success);
      await refresh();
      return result;
    } catch (err) { setError(err.message); return null; }
    finally { setBusy(false); }
  }

  return <main className="maintenance-shell">
    <header className="maint-header">
      <button className="survey-button" onClick={onBack}><ArrowLeft size={16} /> Survey workspace</button>
      <div className="maint-inline">
        <a className="survey-button" href="#report">Citizen report</a>
        <button className="survey-button" onClick={onSignOut}>Sign out</button>
      </div>
    </header>
    <h1><ClipboardList size={26} /> Municipal maintenance</h1>
    {canWork ? <>
      <nav className="survey-tabs" aria-label="Maintenance sections">
        {(officer ? [['issues', 'Issues & map'], ['budget', 'Budget'], ['config', 'Wards & rates'], ['edge', 'Edge processing']]
          : [['edge', 'Edge processing']]).map(([id, name]) =>
          <button key={id} onClick={() => setTab(id)} className={tab === id ? 'is-selected' : ''} aria-pressed={tab === id}>{name}</button>)}
      </nav>
    </> : <p className="maint-help">Use a named officer or drone operator account to access this workspace.</p>}
    {message && <p className="survey-success" role="status">{message}</p>}
    {error && <p className="survey-error" role="alert">{error}</p>}
    {canWork && tab === 'edge' && <EdgePanel request={request} session={session} send={send} busy={busy} />}
    {officer && tab === 'budget' && <BudgetPanel request={request} send={send} busy={busy} />}
    {officer && tab === 'config' && <SettingsPanel data={data} send={send} busy={busy} />}
    {officer && tab === 'issues' && <>
      <div className="maint-stats">
        <div><span>Open tickets</span><strong>{data.tickets.filter((item) => item.status !== 'verified_fixed').length}</strong></div>
        <div><span>Verified fixed</span><strong>{data.tickets.filter((item) => item.status === 'verified_fixed').length}</strong></div>
        <div><span>Citizen reports</span><strong>{data.complaints.length}</strong></div>
      </div>
      <div className="maintenance-columns">
        <section className="maint-card">
          <h2><MapPin size={18} /> Ward issues</h2>
          <div className="maint-inline">
            <Field label="Status filter"><select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="open">Open issues</option><option value="all">All statuses</option>
              {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></Field>
            <Field label="Ward filter"><select value={wardFilter} onChange={(event) => setWardFilter(event.target.value)}>
              <option value="">All wards</option>{data.wards.map((ward) => <option key={ward.id} value={ward.id}>{ward.name}</option>)}
            </select></Field>
          </div>
          <WardMap wards={data.wards} tickets={shown} selected={selected} point={point} onSelect={select} onPoint={setPoint} />
          <p className="maint-key"><span style={{ color: colors.high }}>● High</span><span style={{ color: colors.medium }}>● Medium</span>
            <span style={{ color: colors.low }}>● Lower</span><span style={{ color: colors.fixed }}>● Verified fixed</span></p>
          <button className="survey-button" onClick={() => select(null)}>New field issue</button>
          <div className="maint-list">
            {shown.map((item) => <button type="button" key={item.id} className={selected === item.id ? 'maint-selected' : ''} onClick={() => select(item.id)}>
              <span><strong>#{item.id} {data.categories[item.category]}</strong><small>{item.ward?.name || 'Unassigned ward'} · {statusLabels[item.status]}</small></span>
              <strong style={{ color: pinColor(item) }}>{item.status === 'verified_fixed' ? 'Fixed' : item.priority}</strong>
            </button>)}
            {!shown.length && <p className="maint-help">No tickets match these filters.</p>}
          </div>
        </section>
        <section className="maint-card">
          <div className="maint-inline maint-spread"><h2>{ticket ? `Ticket #${ticket.id}` : 'New field issue'}</h2>
            {ticket && <strong style={{ color: pinColor(ticket) }}>{statusLabels[ticket.status]}</strong>}
          </div>
          {ticket && <>
            <p className="maint-help">{ticket.ward ? [ticket.ward.name, ticket.ward.zone, ticket.ward.officer].filter(Boolean).join(' · ')
              : 'Ward assignment requires a ground point inside one boundary.'}</p>
            <p><strong>{money(ticket.estimated_paise)}</strong> {ticket.rate_source && <small>· {ticket.rate_source}</small>}</p>
            <details><summary>Priority {ticket.priority}/100 · {ticket.complaint_count} linked citizen reports · {ticket.observations} observations</summary>
              <p className="maint-help">{Object.entries(ticket.priority_parts).map(([label, points]) => `${label} +${points}`).join(' · ')}</p>
            </details>
          </>}
          {ticket && ['approved', 'verified_fixed'].includes(ticket.status) ? <>
            <p>{ticket.description}</p><p className="maint-help">Assignee {ticket.assignee || 'Unassigned'}</p>
            {ticket.review_note && <p>{ticket.review_note}</p>}
            {ticket.evidence.some(({ phase }) => phase === 'before')
              ? <a className="survey-button survey-button-primary" href={`${apiRoot}/tickets/${ticket.id}/work-order.pdf`}>Download work order PDF</a>
              : <p>Add a before photo to enable the work order.</p>}
          </> : <IssueForm key={ticket?.id || 'new'} ticket={ticket} categories={data.categories} point={point} setPoint={setPoint} busy={busy}
            onSubmit={async (input) => {
              if (ticket) await send(`/tickets/${ticket.id}`, { method: 'PATCH', body: input }, 'Issue review saved.');
              else {
                const result = await send('/tickets', { method: 'POST', body: input }, 'Proposed issue added.');
                if (result) setSelected(result.id);
              }
            }} />}
          {ticket?.status === 'candidate' && <details className="maint-merge"><summary>Merge duplicate ticket</summary>
            <form className="maint-inline" onSubmit={async (event) => {
              event.preventDefault();
              const result = await send(`/tickets/${ticket.id}/merge`, { method: 'POST', body: values(event) }, 'Ticket merged.');
              if (result) setSelected(result.id);
            }}>
              <Field label="Keep ticket number"><input name="into" min="1" type="number" required /></Field>
              <button className="survey-button" disabled={busy}>Merge evidence</button>
            </form>
          </details>}
        </section>
      </div>
      {ticket && <EvidenceAudit key={ticket.id} ticket={ticket} send={send} busy={busy} />}
      {data.complaints.length > 0 && <section className="maint-card">
        <h2>Citizen reports</h2>
        <ul className="maint-complaints">{data.complaints.map((item) => <li key={item.id}>
          <strong>{data.categories[item.category]}</strong> · {item.description}{' '}
          {item.ticket_id ? <button className="survey-button" onClick={() => select(item.ticket_id)}>Open linked ticket #{item.ticket_id}</button>
            : <small>Awaiting a nearby verified issue</small>}
        </li>)}</ul>
      </section>}
    </>}
  </main>;
}
