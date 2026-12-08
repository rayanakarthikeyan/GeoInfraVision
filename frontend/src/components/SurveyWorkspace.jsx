import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft, ArrowRight, ClipboardList, FileText, Film, FolderOpen, Layers, LogOut,
  MapPin, Plus, Radar, RefreshCw, ShieldCheck, UsersRound,
} from 'lucide-react';
import { AccountsPanel, Field, FlightPlanning, ProjectForm, ROLE_NAMES } from './SurveyForms.jsx';
import SurveyImagery from './SurveyImagery.jsx';
import { RoadComparison, Status, SurveyHistory, SurveyStats, Verification } from './SurveyReview.jsx';
import './survey.css';

const tabs = [
  ['planning', 'Flight planning', ClipboardList],
  ['imagery', 'Imagery & GIS', Layers],
  ['verification', 'AERIS & reports', ShieldCheck],
  ['history', 'History & requests', FileText],
];

function Dashboard({ projects, admin, viewer, onOpen, onNew }) {
  const waiting = projects.filter(({ latest }) => latest?.status === 'submitted').length;
  const uploads = projects.filter(({ latest }) => latest && ['draft', 'changes_requested'].includes(latest.status)).length;
  const summaries = viewer ? [
    [projects.length, 'Published projects', FolderOpen],
    [projects.filter((project) => project.latestApproved?.road).length, 'Projects with road assessments', ShieldCheck],
  ] : [
    [projects.length, admin ? 'Projects' : 'Assigned projects', FolderOpen],
    [uploads, 'Draft and returned surveys', ClipboardList],
    [waiting, 'Awaiting verification', ShieldCheck],
    [projects.reduce((sum, project) => sum + project.requests_open, 0), 'Open re-survey requests', RefreshCw],
  ];
  return (
    <>
      <section className="survey-metric-grid" aria-label="Survey dashboard totals">
        {summaries.map(([number, label, Icon]) => (
          <div className="survey-metric" key={label}>
            <Icon size={20} />
            <strong>{number}</strong>
            <span>{label}</span>
          </div>
        ))}
      </section>
      <section className="survey-surface">
        <div className="survey-heading-row">
          <h2>{viewer ? 'Published projects' : admin ? 'Survey projects' : 'Assigned projects'}</h2>
          {admin && <button className="survey-button survey-button-primary" onClick={onNew}><Plus size={16} /> New project</button>}
        </div>
        {projects.length === 0 ? (
          <div className="survey-empty">
            <FolderOpen size={28} />
            <h3>{viewer ? 'No published surveys yet' : admin ? 'No survey projects yet' : 'No assigned projects yet'}</h3>
            <p>{viewer ? 'Projects appear here once an administrator approves survey evidence.' :
              admin ? 'Create a project to set a survey boundary, assign an operator, and collect evidence.' :
                'Projects appear here when an administrator assigns them to you.'}</p>
          </div>
        ) : (
          <div className="survey-project-grid">
            {projects.map((project) => (
              <button className="survey-project-card" key={project.id} onClick={() => onOpen(project.id)}>
                <div className="survey-heading-row">
                  <span className="survey-project-icon"><MapPin size={19} /></span>
                  <Status value={project.latest?.status || 'draft'} />
                </div>
                <strong>{project.name}</strong>
                <span>{project.location}</span>
                <div className="survey-project-footer">
                  <span>{project.latest?.planned_on ? `Planned ${project.latest.planned_on}` :
                    project.latest?.captured_on ? `Captured ${project.latest.captured_on}` : viewer ? '' : project.operator_name || 'Unassigned'}</span>
                  <ArrowRight size={16} />
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

export default function SurveyWorkspace({ session, onSignOut, onOpenAnalyzer, onOpenMaintenance }) {
  const admin = session.access === 'admin';
  const viewer = session.access === 'viewer';
  const [screen, setScreen] = useState('dashboard');
  const [tab, setTab] = useState(viewer ? 'imagery' : 'planning');
  const [projects, setProjects] = useState(null);
  const [users, setUsers] = useState([]);
  const [checklist, setChecklist] = useState({});
  const [categories, setCategories] = useState([]);
  const [projectId, setProjectId] = useState(null);
  const [visitId, setVisitId] = useState(null);
  const [projectData, setProjectData] = useState(null);
  const [visitData, setVisitData] = useState(null);
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const request = useCallback(async (endpoint, { method = 'GET', body } = {}) => {
    const headers = { Authorization: `Bearer ${session.token}` };
    const json = body !== undefined && !(body instanceof FormData);
    if (json) headers['Content-Type'] = 'application/json';
    const response = await fetch(`/api/surveys${endpoint}`, { method, headers, body: json ? JSON.stringify(body) : body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Survey request failed (${response.status}).`);
    return data;
  }, [session.token]);

  useEffect(() => {
    let active = true;
    request('/projects').then((result) => {
      if (active) {
        setProjects(result.projects);
        setChecklist(result.checklist);
        setCategories(result.categories);
      }
    }).catch((err) => { if (active) setError(err.message); });
    if (admin) {
      request('/users').then((result) => { if (active) setUsers(result.users); })
        .catch((err) => { if (active) setError(err.message); });
    }
    return () => { active = false; };
  }, [request, admin, revision]);

  useEffect(() => {
    if (!projectId || screen !== 'project') return;
    let active = true;
    request(`/projects/${projectId}`).then((result) => {
      if (!active) return;
      setProjectData(result);
      setVisitId((current) => result.visits.some(({ id }) => id === current) ? current : result.visits[0]?.id || null);
    }).catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [request, projectId, screen, revision]);

  useEffect(() => {
    if (!visitId || screen !== 'project') return;
    let active = true;
    request(`/visits/${visitId}`).then((result) => { if (active) setVisitData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [request, visitId, screen, revision]);

  const detail = projectData?.project.id === projectId ? projectData : null;
  const visit = visitData?.id === visitId && visitData?.project_id === projectId ? visitData : null;
  const running = Boolean(visit?.jobs.some((job) => job.status === 'running'));

  useEffect(() => {
    if (!running || screen !== 'project') return;
    let active = true;
    const timer = setInterval(() => {
      request(`/visits/${visitId}`).then((result) => {
        if (!active) return;
        setVisitData(result);
        if (!result.jobs.some((job) => job.status === 'running')) refresh((value) => value + 1);
      }).catch((err) => { if (active) setError(err.message); });
    }, 2200);
    return () => { active = false; clearInterval(timer); };
  }, [request, screen, visitId, running, revision]);

  async function perform(work, success, after) {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await work();
      after?.(result);
      setNotice(typeof success === 'function' ? success(result) : success);
      refresh((value) => value + 1);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function navigate(target) {
    setScreen(target);
    setNotice('');
    setError('');
    if (target !== 'project') {
      setProjectId(null);
      setVisitId(null);
    }
  }

  function openProject(id, approvedVisitId) {
    navigate('project');
    setProjectId(id);
    setVisitId(approvedVisitId || null);
    setTab(approvedVisitId ? 'verification' : viewer ? 'imagery' : 'planning');
  }

  const editable = !!visit && !viewer && ['draft', 'changes_requested'].includes(visit.status);
  const currentProject = detail?.project;
  const path = `/visits/${visitId}`;

  return (
    <div className="survey-shell">
      <header className="survey-header">
        <button className="survey-brand" onClick={() => navigate('dashboard')} disabled={busy}>
          <span className="survey-brand-icon"><Radar size={21} /></span>
          <span><strong>GeoInfraVision</strong><small>{ROLE_NAMES[session.access]}</small></span>
        </button>
        <div className="survey-header-actions">
          {admin && <button className="survey-header-button" disabled={busy} onClick={onOpenAnalyzer}><Film size={16} /> Video analyzer</button>}
          {session.access !== 'viewer' && <button className="survey-header-button" disabled={busy} onClick={onOpenMaintenance}>Maintenance</button>}
          <span className="survey-user-name">{session.name}</span>
          <button className="survey-header-button" disabled={busy} onClick={onSignOut}><LogOut size={16} /> Sign out</button>
        </div>
      </header>

      <div className="survey-layout">
        <nav className="survey-nav" aria-label="Survey workspace">
          <button className={screen === 'dashboard' || screen === 'project' ? 'is-selected' : ''}
            disabled={busy} onClick={() => navigate('dashboard')}><FolderOpen size={17} /> Projects</button>
          <button className={screen === 'comparison' ? 'is-selected' : ''} disabled={busy}
            onClick={() => navigate('comparison')}><MapPin size={17} /> Road comparison</button>
          {admin && (
            <button className={screen === 'accounts' ? 'is-selected' : ''} disabled={busy}
              onClick={() => navigate('accounts')}><UsersRound size={17} /> Accounts</button>
          )}
        </nav>
        <main className="survey-content">
          <div className="survey-content-inner">
            <div className="survey-heading-row survey-page-heading">
              <div>
                {screen === 'project' && (
                  <button className="survey-link-button" onClick={() => navigate('dashboard')} disabled={busy}><ArrowLeft size={15} /> All projects</button>
                )}
                <h1>{screen === 'dashboard' ? 'Survey dashboard' : screen === 'comparison' ? 'Road comparison' :
                  screen === 'accounts' ? 'Account management' : screen === 'new' ? 'Project setup' : currentProject?.name || 'Survey project'}</h1>
                {currentProject && screen === 'project' && <p><MapPin size={15} /> {currentProject.location}</p>}
                {screen === 'dashboard' && <p>{admin ? 'Assign surveys and review aerial evidence.' :
                  viewer ? 'Explore approved surveys and infrastructure findings.' : 'Plan flights and import original IZI Mini media.'}</p>}
              </div>
              <button className="survey-icon-button" aria-label="Refresh workspace" disabled={busy} onClick={() => {
                setError('');
                refresh((value) => value + 1);
              }}><RefreshCw size={17} /></button>
            </div>

            {error && <p className="survey-error" role="alert">{error}</p>}
            {notice && <p className="survey-success" role="status">{notice}</p>}
            {!projects && !error && <p role="status">Loading surveys…</p>}

            {screen === 'dashboard' && projects && (
              <Dashboard projects={projects} admin={admin} viewer={viewer} onOpen={openProject} onNew={() => navigate('new')} />
            )}
            {screen === 'comparison' && projects && <RoadComparison projects={projects} onOpen={openProject} />}
            {screen === 'accounts' && admin && (
              <AccountsPanel users={users} busy={busy}
                onCreate={(body) => perform(() => request('/users', { method: 'POST', body }), 'Local account created.')}
                onChangeLocalPassword={session.localAdministrator ? (body) =>
                  perform(() => request('/local-password', { method: 'POST', body }), 'Local administrator password updated.') : undefined} />
            )}
            {screen === 'new' && admin && (
              <ProjectForm users={users} busy={busy} onCancel={() => navigate('dashboard')}
                onCreate={(body) => perform(() => request('/projects', { method: 'POST', body }),
                  'Project created with an initial survey.', ({ id }) => openProject(id))} />
            )}
            {screen === 'project' && !detail && !error && <p role="status">Loading project…</p>}
            {screen === 'project' && detail && (
              <>
                <section className="survey-surface survey-project-meta">
                  <div>
                    <h2>Survey brief</h2>
                    {currentProject.instructions && <p className="survey-note">{currentProject.instructions}</p>}
                    {!viewer && <p>{currentProject.priority} priority · {currentProject.operator_name || 'Operator unassigned'}</p>}
                  </div>
                  <div className="survey-project-controls">
                    {admin && (
                      <Field label="Assigned operator">
                        <select value={currentProject.operator_id ?? ''} disabled={busy}
                          onChange={(event) => {
                            const operator_id = event.target.value;
                            perform(() => request(`/projects/${projectId}`, { method: 'PATCH', body: { operator_id } }), 'Operator assignment saved.');
                          }}>
                          <option value="">Unassigned</option>
                          {users.filter((user) => user.role === 'operator').map((user) =>
                            <option value={user.id} key={user.id}>{user.display_name} ({user.username})</option>)}
                        </select>
                      </Field>
                    )}
                    <Field label="Survey">
                      <select value={visitId ?? ''} disabled={busy} onChange={(event) => setVisitId(Number(event.target.value))}>
                        {detail.visits.map((entry) => <option key={entry.id} value={entry.id}>
                          Survey {entry.id} · {entry.captured_on || entry.planned_on || entry.reason}
                        </option>)}
                      </select>
                    </Field>
                    {visit && <Status value={visit.status} />}
                  </div>
                </section>
                {visit && <SurveyStats visit={visit} />}
                <div className="survey-tabs" aria-label="Survey sections">
                  {tabs.filter(([id]) => id !== 'planning' || !viewer).map(([id, label, Icon]) => (
                    <button key={id} className={tab === id ? 'is-selected' : ''} aria-pressed={tab === id}
                      disabled={busy} onClick={() => setTab(id)}><Icon size={17} /> {label}</button>
                  ))}
                </div>
                {tab === 'history' && (
                  <SurveyHistory detail={detail} admin={admin} viewer={viewer} visitId={visitId}
                    onSelect={(id) => { setVisitId(id); setTab(viewer ? 'imagery' : 'planning'); }}
                    request={request} perform={perform} busy={busy} onNewVisit={(id) => { setVisitId(id); setTab('planning'); }} />
                )}
                {!visit && tab !== 'history' && !error && <p role="status">Loading survey…</p>}
                {visit && tab === 'planning' && (
                  <FlightPlanning key={visit.id} visit={visit} checklist={checklist} editable={editable} busy={busy}
                    onSave={(body) => perform(() => request(path, { method: 'PATCH', body }), 'Flight details saved.')}
                    onSubmit={() => perform(() => request(`${path}/submit`, { method: 'POST' }),
                      'Survey submitted for AERIS verification.', () => setTab('verification'))} />
                )}
                {visit && tab === 'imagery' && <SurveyImagery key={visit.id} project={currentProject} visit={visit}
                  editable={editable} busy={busy} request={request} perform={perform} />}
                {visit && tab === 'verification' && <Verification key={visit.id} visit={visit} admin={admin}
                  viewer={viewer} categories={categories} editable={editable} busy={busy} request={request} perform={perform} />}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
