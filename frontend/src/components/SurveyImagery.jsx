import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Download, Film, Image, Layers, MapPin, Upload, X } from 'lucide-react';
import { Field } from './SurveyForms.jsx';

const imageExtension = /\.(jpe?g|png)$/i;
const videoExtension = /\.(mp4|mov)$/i;

function pointTooltip(text) {
  const label = document.createElement('span');
  label.textContent = text;
  return label;
}

function SurveyMap({ boundary, media, findings, onSelectMedia }) {
  const mount = useRef(null);
  const overlay = media.find((item) => item.kind === 'orthomosaic');
  const points = media.filter(({ metadata }) => Number.isFinite(metadata.latitude) && Number.isFinite(metadata.longitude));
  const mappedFindings = findings.filter(({ latitude, longitude }) => Number.isFinite(latitude) && Number.isFinite(longitude));
  const hasMap = Boolean(boundary || points.length || overlay || mappedFindings.length);

  useEffect(() => {
    if (!mount.current) return;
    const map = L.map(mount.current, { maxZoom: 22, attributionControl: false, scrollWheelZoom: false });
    const layers = {};
    const bounds = L.latLngBounds([]);
    const include = (layer) => {
      layer.addTo(map);
      const extent = layer.getBounds();
      if (extent.isValid()) bounds.extend(extent);
    };
    if (overlay) {
      layers.Orthomosaic = L.imageOverlay(overlay.url, overlay.metadata.bounds, { opacity: 0.85, alt: overlay.name });
      include(layers.Orthomosaic);
    }
    if (boundary) {
      layers.Boundary = L.geoJSON(boundary, { style: { color: '#0f766e', fillOpacity: 0.07, weight: 2, dashArray: '5 4' } });
      include(layers.Boundary);
    }
    if (points.length) {
      layers['Photo capture points'] = L.featureGroup(points.map((item) => (
        L.circleMarker([item.metadata.latitude, item.metadata.longitude], {
          color: '#ffffff', fillColor: '#0c6477', fillOpacity: 1, weight: 1.5, radius: 5,
        })
          .bindTooltip(pointTooltip(item.name))
          .on('click', () => onSelectMedia(item.id))
      )));
      include(layers['Photo capture points']);
    }
    if (mappedFindings.length) {
      layers.Findings = L.featureGroup(mappedFindings.map((item) => (
        L.circleMarker([item.latitude, item.longitude], {
          color: '#ffffff', fillColor: item.status === 'accepted' ? '#168650' : '#ac600e',
          fillOpacity: 1, weight: 1.5, radius: 7,
        }).bindTooltip(pointTooltip(`${item.title} (${item.status})`))
      )));
      include(layers.Findings);
    }
    const initial = layers.Boundary?.getBounds() || bounds;
    map.fitBounds(initial, { padding: [28, 28], maxZoom: 19 });
    L.control.layers(null, layers, { position: 'topright' }).addTo(map);
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(mount.current);
    return () => { observer.disconnect(); map.remove(); };
  }, [boundary, media, findings, onSelectMedia]);

  return (
    <section className="survey-surface survey-map-panel">
      <h2><MapPin size={19} /> Survey map</h2>
      {hasMap ? (
        <>
          <div ref={mount} className="survey-map" aria-label="Project boundary, survey imagery and recorded locations" />
          <p className="survey-caption">GPS dots mark where photos were taken. The dotted outline marks the project boundary.</p>
        </>
      ) : (
        <div className="survey-map survey-map-empty">
          <MapPin size={30} />
          <p>Add a project boundary, geotagged JPEGs, a mapped finding, or an orthomosaic to locate this survey.</p>
        </div>
      )}
    </section>
  );
}

async function sendFile(request, visitId, kind, file, bounds) {
  const body = new FormData();
  body.append('file', file);
  if (bounds) {
    for (const [key, value] of Object.entries(bounds)) body.append(key, value);
  }
  return request(`/visits/${visitId}/media/${kind}`, { method: 'POST', body });
}

function MediaImport({ visitId, busy, request, perform }) {
  const [progress, setProgress] = useState('');
  const [results, setResults] = useState([]);

  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const files = [...form.elements.files.files];
    if (!files.length) return;
    setResults([]);
    await perform(async () => {
      let succeeded = 0;
      const failures = [];
      for (const [index, file] of files.entries()) {
        setProgress(`Importing ${index + 1} of ${files.length} · ${file.name}`);
        try {
          const kind = imageExtension.test(file.name) ? 'photo' : videoExtension.test(file.name) ? 'video' : null;
          if (!kind) throw new Error('Choose JPEG, PNG, MP4, or MOV files.');
          await sendFile(request, visitId, kind, file);
          succeeded += 1;
        } catch (error) {
          failures.push({ index, name: file.name, message: error.message });
        }
      }
      setResults(failures);
      return { succeeded, failures: failures.length };
    }, ({ succeeded, failures }) =>
      `${succeeded} ${succeeded === 1 ? 'file imported' : 'files imported'}${failures ? `, ${failures} skipped. See the import results.` : '.'}`);
    setProgress('');
    form.reset();
  }

  function addOrthomosaic(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { file, ...bounds } = Object.fromEntries(new FormData(form));
    perform(() => sendFile(request, visitId, 'orthomosaic', file, bounds), 'Orthomosaic added to the survey map.')
      .then((success) => { if (success) form.reset(); });
  }

  return (
    <section className="survey-surface survey-form-surface">
      <h2><Upload size={19} /> Import survey media</h2>
      <p>Choose original files from the IZI Mini’s microSD card or a local copy. JPEG originals retain any GPS tags recorded by the camera.</p>
      <form className="survey-form" onSubmit={upload}>
        <Field label="JPEG, PNG, MP4 or MOV files" full>
          <input type="file" name="files" accept=".jpg,.jpeg,.png,.mp4,.mov" multiple required disabled={busy} />
        </Field>
        <div className="survey-actions survey-field-full">
          <button className="survey-button survey-button-primary" disabled={busy}><Upload size={16} /> Import selected files</button>
        </div>
      </form>
      {progress && <p role="status">{progress}</p>}
      {!!results.length && (
        <ul className="survey-import-results">
          {results.map((row) => <li key={row.index}><strong>{row.name}</strong> · {row.message}</li>)}
        </ul>
      )}
      <details className="survey-form-group">
        <summary>Import a prepared orthomosaic</summary>
        <p>Use a north-up JPEG or PNG exported in Web Mercator (EPSG:3857). Enter its geographic edges in WGS84 degrees.</p>
        <form className="survey-form" onSubmit={addOrthomosaic}>
          <Field label="Orthomosaic image" full><input name="file" type="file" accept=".jpg,.jpeg,.png" required disabled={busy} /></Field>
          {['South', 'West', 'North', 'East'].map((edge) => (
            <Field key={edge} label={`Orthomosaic ${edge.toLowerCase()} edge (°)`}>
              <input name={edge.toLowerCase()} type="number" step="any" required />
            </Field>
          ))}
          <div className="survey-actions survey-field-full">
            <button className="survey-button" disabled={busy}><Layers size={16} /> Add to survey map</button>
          </div>
        </form>
      </details>
    </section>
  );
}

function describeMedia(item) {
  const { metadata } = item;
  const description = [`${metadata.width} × ${metadata.height} px`];
  if (item.kind === 'photo' && Number.isFinite(metadata.latitude)) {
    description.push(`GPS ${metadata.latitude.toFixed(5)}, ${metadata.longitude.toFixed(5)}`);
  }
  if (item.kind === 'orthomosaic') description.push('Web Mercator');
  if (metadata.camera) description.push(metadata.camera);
  if (metadata.captured_at) description.push(`Camera date ${metadata.captured_at}`);
  if (metadata.duration_seconds != null) description.push(`${metadata.duration_seconds} s`);
  return description.join(' · ');
}

export default function SurveyImagery({ project, visit, editable, busy, request, perform }) {
  const [mediaId, selectMedia] = useState(null);
  const selected = visit.media.find((item) => item.id === mediaId);
  const running = visit.jobs.some((job) => job.status === 'running');
  const jobsByMedia = new Map(visit.jobs.slice().reverse().map((job) => [job.media_id, job]));
  const mappedFindings = useMemo(() => visit.findings.filter((item) => item.status !== 'rejected'), [visit.findings]);

  return (
    <>
      <div className="survey-columns">
        <SurveyMap boundary={project.boundary} media={visit.media}
          findings={mappedFindings} onSelectMedia={selectMedia} />
        {editable && <MediaImport visitId={visit.id} busy={busy} request={request} perform={perform} />}
      </div>
      <section className="survey-surface">
        <h2><Image size={19} /> Survey imagery</h2>
        {selected && (
          <div className="survey-media-preview" key={selected.id}>
            <div>
              <strong>{selected.name}</strong>
              <button type="button" className="survey-icon-button" onClick={() => selectMedia(null)} aria-label="Close media preview"><X size={17} /></button>
            </div>
            {selected.kind === 'video' ? (
              <video controls preload="metadata" src={selected.url} />
            ) : (
              <img src={selected.url} alt={selected.name} />
            )}
          </div>
        )}
        <div className="survey-records">
          {!visit.media.length && <p>No survey media uploaded.</p>}
          {visit.media.map((item) => {
            const Icon = item.kind === 'video' ? Film : item.kind === 'orthomosaic' ? Layers : Image;
            const job = jobsByMedia.get(item.id);
            return (
              <div className="survey-record" key={item.id}>
                <div className="survey-record-title">
                  <Icon size={18} />
                  <div>
                    <strong>{item.name}</strong>
                    <span>{describeMedia(item)}</span>
                    {!!item.metadata.warnings?.length && <small className="survey-warnings">{item.metadata.warnings.join(' · ')}</small>}
                    {job?.status === 'failed' && <small className="survey-warnings">{job.message}</small>}
                    {job?.status === 'running' && <small>Processing video preview…</small>}
                    {job?.status === 'completed' && <small>{job.result.frames} keyframes · {job.result.method} · pixel coordinates</small>}
                  </div>
                </div>
                <div className="survey-actions">
                  <button className="survey-button" onClick={() => selectMedia(item.id)}>Preview</button>
                  <a className="survey-button" href={`${item.url}?download=1`}><Download size={15} /> Original</a>
                  {job?.preview_url && <a className="survey-button" href={job.preview_url} target="_blank" rel="noreferrer">Screening preview</a>}
                  {editable && item.kind === 'video' && job?.status !== 'completed' && (
                    <button className="survey-button" disabled={busy || running}
                      onClick={() => perform(() => request(`/visits/${visit.id}/jobs`, { method: 'POST', body: { media_id: item.id } }), 'Local video screening started.')}>
                      {job?.status === 'failed' ? 'Retry screening' : 'Screen video'}
                    </button>
                  )}
                  {editable && !job && !visit.findings.some(({ media_id }) => media_id === item.id) && (
                    <button className="survey-button survey-button-danger" disabled={busy}
                      onClick={() => perform(() => request(item.url.replace('/api/surveys', ''), { method: 'DELETE' }), 'File removed from this draft.')}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
