import React, { useState, useRef, useEffect } from 'react'
import useStore from '../store.js'
import { NODE_TYPE_META, NODE_CATALOG } from '../constants.js'

// ── Time helper ──────────────────────────────────────────────────
function timeAgo(dateStr) {
  if (!dateStr) return 'unknown'
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1)  return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}

// ── Category color lookup ────────────────────────────────────────
const CAT_COLOR = Object.entries(NODE_CATALOG).reduce((acc, [k, v]) => {
  acc[k] = v.color; return acc
}, {})

const CAT_ICON = {
  trigger: '⚡', llm: '✦', data: '⬡', flow: '⊕', doc: '◫', mcp: '⌘', memory: '◈'
}

// ─────────────────────────────────────────────────────────────────
export default function LibraryPage() {
  const flows               = useStore(s => s.flows)
  const flowsLoading        = useStore(s => s.flowsLoading)
  const flowsError          = useStore(s => s.flowsError)
  const fetchFlows          = useStore(s => s.fetchFlows)
  const observability       = useStore(s => s.observability)
  const observabilityLoading = useStore(s => s.observabilityLoading)
  const fetchObservability  = useStore(s => s.fetchObservability)
  const newFlow             = useStore(s => s.newFlow)
  const openFlow            = useStore(s => s.openFlow)
  const deleteFlow          = useStore(s => s.deleteFlow)
  const duplicateFlow       = useStore(s => s.duplicateFlow)
  const importFlow          = useStore(s => s.importFlow)
  const goToTester          = useStore(s => s.goToTester)
  const theme               = useStore(s => s.theme)
  const toggleTheme         = useStore(s => s.toggleTheme)

  useEffect(() => { fetchFlows(); fetchObservability() }, [])

  const [search, setSearch]   = useState('')
  const [filter, setFilter]   = useState('all')  // 'all' | 'recent' | 'active'
  const [sortBy, setSortBy]   = useState('updated')
  const [menuId, setMenuId]   = useState(null)   // flow ID with open context menu
  const fileInputRef = useRef(null)

  // ── Filter + sort ──────────────────────────────────────────────
  const filtered = flows
    .filter(f => {
      if (search) {
        const q = search.toLowerCase()
        return f.name.toLowerCase().includes(q) || (f.description || '').toLowerCase().includes(q)
      }
      return true
    })
    .sort((a, b) => {
      if (sortBy === 'updated') return new Date(b.updatedAt) - new Date(a.updatedAt)
      if (sortBy === 'name')    return a.name.localeCompare(b.name)
      if (sortBy === 'nodes')   return b.nodeCount - a.nodeCount
      return 0
    })

  const handleImport = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        importFlow(ev.target.result)
      } catch (err) {
        alert(err.message)
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  // ── Stats ──────────────────────────────────────────────────────
  const totalNodes = flows.reduce((s, f) => s + f.nodeCount, 0)
  const recentCount = flows.filter(f => {
    const diff = Date.now() - new Date(f.updatedAt).getTime()
    return diff < 7 * 24 * 60 * 60 * 1000
  }).length

  return (
    <div className="lib" onClick={() => setMenuId(null)}>

      {/* ── Top nav ─────────────────────────────────────────────── */}
      <header className="lib-nav">
        <div className="lib-nav__brand">
          <img src="/logo.png" className="lib-nav__logo-img" alt="logo" />
          <span className="lib-nav__name">Valogent</span>
        </div>

        <nav className="lib-nav__tabs">
          <button className="lib-nav__tab lib-nav__tab--active">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <rect x="1" y="1" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.4"/>
              <rect x="7.5" y="1" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.4"/>
              <rect x="1" y="7.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.4"/>
              <rect x="7.5" y="7.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.4"/>
            </svg>
            Flows
          </button>
          <button className="lib-nav__tab" onClick={goToTester}>
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M2 2h9M2 6.5h9M2 11h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
              <circle cx="10" cy="10" r="2.5" stroke="currentColor" strokeWidth="1.4"/>
              <path d="M10 9v2M9 10h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
            </svg>
            API Tester
          </button>
        </nav>

        <div className="lib-nav__right">
          <button
            className="lib-nav__icon-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? (
              <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                <circle cx="7.5" cy="7.5" r="2.5" stroke="currentColor" strokeWidth="1.5"/>
                <path d="M7.5 1.5v-1M7.5 14.5v-1M1.5 7.5h-1M14.5 7.5h-1M3.4 3.4l-.7-.7M12.3 12.3l-.7-.7M11.6 3.4l.7-.7M2.7 12.3l.7-.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path d="M12 8.5A5.5 5.5 0 0 1 5.5 2a5.5 5.5 0 1 0 6.5 6.5z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            )}
          </button>
          <button
            className="lib-nav__import"
            onClick={() => fileInputRef.current?.click()}
            title="Import a flow JSON"
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M1 4a1 1 0 0 1 1-1h3l1.5 2H11a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
            </svg>
            Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImport}
          />
          <button className="lib-nav__new" onClick={newFlow}>
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
              <path d="M6.5 2v9M2 6.5h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            New Flow
          </button>
        </div>
      </header>

      <div className="lib-body">

        {/* ── Hero ──────────────────────────────────────────────── */}
        <div className="lib-hero">
          <div className="lib-hero__text">
            <h1 className="lib-hero__title">Your Flows</h1>
            <p className="lib-hero__sub">
              Build, manage and run your AI agent workflows
            </p>
          </div>

          {/* Stats */}
          <div className="lib-stats">
            <StatCard value={flows.length} label="Total flows" icon="⬡" color="#6366f1" />
            <StatCard value={totalNodes}   label="Total nodes"  icon="◎"  color="#3b82f6" />
            <StatCard value={recentCount}  label="Updated this week" icon="⏱" color="#10b981" />
          </div>
        </div>

        {/* ── Toolbar ───────────────────────────────────────────── */}
        <div className="lib-toolbar">
          <div className="lib-search">
            <span className="lib-search__icon">⌕</span>
            <input
              className="lib-search__input"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search flows…"
            />
            {search && (
              <button className="lib-search__clear" onClick={() => setSearch('')}>×</button>
            )}
          </div>

          <div className="lib-toolbar__right">
            <span className="lib-toolbar__label">Sort:</span>
            <select
              className="lib-select"
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
            >
              <option value="updated">Last updated</option>
              <option value="name">Name</option>
              <option value="nodes">Node count</option>
            </select>
          </div>
        </div>

        {/* ── Grid ──────────────────────────────────────────────── */}
        {flowsLoading ? (
          <div className="lib-loading">Loading flows from DocumentDB…</div>
        ) : flowsError ? (
          <div className="lib-error">
            <strong>Could not load flows:</strong> {flowsError}
            <button className="btn btn--sm btn--ghost" style={{ marginLeft: 12 }} onClick={fetchFlows}>Retry</button>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState hasFlows={flows.length > 0} onNew={newFlow} />
        ) : (
          <div className="lib-grid">
            {/* "New Flow" card always first */}
            <NewFlowCard onClick={newFlow} />

            {filtered.map(flow => (
              <FlowCard
                key={flow.id}
                flow={flow}
                menuOpen={menuId === flow.id}
                onMenuToggle={(e) => {
                  e.stopPropagation()
                  setMenuId(menuId === flow.id ? null : flow.id)
                }}
                onOpen={() => openFlow(flow.id)}
                onDuplicate={() => { duplicateFlow(flow.id); setMenuId(null) }}
                onDelete={() => {
                  if (confirm(`Delete "${flow.name}"?`)) { deleteFlow(flow.id); setMenuId(null) }
                }}
              />
            ))}
          </div>
        )}

        {/* ── Observability ─────────────────────────────────────── */}
        <ObservabilitySection data={observability} loading={observabilityLoading} onRefresh={fetchObservability} />

      </div>
    </div>
  )
}

// ── Stat card ────────────────────────────────────────────────────
function StatCard({ value, label, icon, color }) {
  return (
    <div className="lib-stat">
      <div className="lib-stat__icon" style={{ '--stat-color': color }}>{icon}</div>
      <div>
        <div className="lib-stat__value">{value}</div>
        <div className="lib-stat__label">{label}</div>
      </div>
    </div>
  )
}

// ── New flow card ─────────────────────────────────────────────────
function NewFlowCard({ onClick }) {
  return (
    <div className="flow-card flow-card--new" onClick={onClick}>
      <div className="flow-card-new__inner">
        <div className="flow-card-new__plus">+</div>
        <div className="flow-card-new__label">New Flow</div>
        <div className="flow-card-new__hint">Start from scratch</div>
      </div>
    </div>
  )
}

// ── Flow card ────────────────────────────────────────────────────
function FlowCard({ flow, menuOpen, onMenuToggle, onOpen, onDuplicate, onDelete }) {
  const categories = (flow.nodeCategories || []).slice(0, 6)

  return (
    <div className="flow-card" onClick={onOpen}>

      {/* Visual header — colored category pills */}
      <div className="flow-card__visual">
        <div className="flow-card__cats">
          {categories.map(cat => (
            <div
              key={cat}
              className="flow-card__cat-chip"
              style={{ '--chip-color': CAT_COLOR[cat] || '#6b7280' }}
              title={cat}
            >
              <span className="flow-card__cat-icon">{CAT_ICON[cat] || '●'}</span>
            </div>
          ))}
          {categories.length === 0 && (
            <span className="flow-card__empty-hint">No nodes yet</span>
          )}
        </div>

        {/* Mini flow preview — node count dots */}
        <div className="flow-card__preview-dots">
          {Array.from({ length: Math.min(flow.nodeCount, 8) }).map((_, i) => {
            const type = flow.nodeTypes?.[i]
            const cat = type?.split('.')[0]
            return (
              <div
                key={i}
                className="flow-card__dot"
                style={{ background: CAT_COLOR[cat] || 'rgba(255,255,255,0.15)' }}
              />
            )
          })}
          {flow.nodeCount > 8 && (
            <span className="flow-card__dot-more">+{flow.nodeCount - 8}</span>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flow-card__body">
        <div className="flow-card__name" title={flow.name}>{flow.name}</div>
        {flow.description && (
          <div className="flow-card__desc" title={flow.description}>{flow.description}</div>
        )}
      </div>

      {/* Stats row */}
      <div className="flow-card__meta">
        <span className="flow-card__badge flow-card__badge--nodes">
          ◎ {flow.nodeCount} nodes
        </span>
        <span className="flow-card__badge flow-card__badge--edges">
          ⟶ {flow.edgeCount} edges
        </span>
      </div>

      {/* Footer */}
      <div className="flow-card__footer">
        <span className="flow-card__time">{timeAgo(flow.updatedAt)}</span>

        <div className="flow-card__actions" onClick={e => e.stopPropagation()}>
          <button className="flow-card__open-btn" onClick={onOpen}>Open →</button>

          <div className="flow-card__menu-wrap">
            <button className="flow-card__menu-btn" onClick={onMenuToggle}>⋯</button>
            {menuOpen && (
              <div className="flow-card__menu" onClick={e => e.stopPropagation()}>
                <button className="flow-card__menu-item" onClick={onOpen}>
                  <span>↗</span> Open
                </button>
                <button className="flow-card__menu-item" onClick={onDuplicate}>
                  <span>⧉</span> Duplicate
                </button>
                <div className="flow-card__menu-divider" />
                <button className="flow-card__menu-item flow-card__menu-item--danger" onClick={onDelete}>
                  <span>⊗</span> Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Observability section ─────────────────────────────────────────
function fmtDuration(ms) {
  if (ms == null || ms === 0) return '—'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function fmtNum(n, decimals = 0) {
  if (n == null) return '—'
  return decimals > 0 ? n.toFixed(decimals) : n.toLocaleString()
}

function ObservabilitySection({ data, loading, onRefresh }) {
  const s   = data?.summary
  const cw  = data?.cloudwatch
  const runtime = data?.runtime
  const [logsExpanded, setLogsExpanded] = React.useState(false)
  const [selectedInv, setSelectedInv]   = React.useState(null)

  return (
    <div className="obs-section">
      <div className="obs-header">
        <div className="obs-header__left">
          <div className="obs-header__title">
            <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
              <path d="M1 11L5 7L8 10L14 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Runtime Observability
          </div>
          <div className={`obs-runtime-badge${runtime?.status === 'deployed' ? ' obs-runtime-badge--live' : ' obs-runtime-badge--none'}`}>
            <span className="obs-runtime-badge__dot" />
            {runtime?.status === 'deployed' ? 'AgentCore Live' : 'No Runtime'}
          </div>
          {runtime?.arn && (
            <span className="obs-runtime-arn" title={runtime.arn}>
              {runtime.region} · {runtime.arn.split('/').pop()}
            </span>
          )}
          {cw?.available && (
            <span className="obs-cw-badge">
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <circle cx="5" cy="5" r="4" stroke="currentColor" strokeWidth="1.2"/>
                <path d="M3 5.5l1.2 1.2L7 3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              CloudWatch
            </span>
          )}
        </div>
        <button className="obs-refresh-btn" onClick={onRefresh} title="Refresh metrics" disabled={loading}>
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none" style={{ animation: loading ? 'obs-spin 1s linear infinite' : 'none' }}>
            <path d="M11.5 6.5A5 5 0 1 1 6.5 1.5M6.5 1.5L9 4M6.5 1.5L9 -1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          Refresh
        </button>
      </div>

      {loading && !data ? (
        <div className="obs-loading">Loading observability data…</div>
      ) : !data ? (
        <div className="obs-empty">No invocation data yet. Run a flow to see metrics here.</div>
      ) : (
        <>
          {/* ── Local summary metrics ────────────────────────────── */}
          <div className="obs-group-label">Local tracking</div>
          <div className="obs-metrics">
            <ObsMetric
              label="Total Invocations"
              value={s.total_invocations}
              sub={`${s.today_invocations} today`}
              color="#6366f1"
              icon={
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M8 1v14M1 8h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".3"/>
                  <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.5"/>
                </svg>
              }
            />
            <ObsMetric
              label="Success Rate"
              value={s.success_rate != null ? `${s.success_rate}%` : '—'}
              sub={`${s.total_success} ok · ${s.total_errors} err`}
              color={s.success_rate >= 90 ? '#22c55e' : s.success_rate >= 70 ? '#f59e0b' : '#ef4444'}
              icon={
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5"/>
                  <path d="M5 8l2 2 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              }
            />
            <ObsMetric
              label="Avg Duration"
              value={fmtDuration(s.avg_duration_ms)}
              sub="per invocation"
              color="#3b82f6"
              icon={
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5"/>
                  <path d="M8 4.5V8l2.5 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
                </svg>
              }
            />
            <ObsMetric
              label="Active Flows"
              value={s.active_flows}
              sub="with invocations"
              color="#10b981"
              icon={
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <path d="M2 12L6 8L9 11L14 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              }
            />
          </div>

          {/* ── CloudWatch metrics (last 24 h) ───────────────────── */}
          {cw && (
            <>
              <div className="obs-group-label obs-group-label--cw">
                <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
                  <path d="M1.5 7.5L4 5l2 2.5L9.5 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                AWS CloudWatch — last 24 h
                {cw.namespace && <span className="obs-cw-ns">{cw.namespace}</span>}
                {!cw.available && <span className="obs-cw-unavail">(no data)</span>}
              </div>
              <div className="obs-metrics obs-metrics--cw">
                <ObsMetric
                  label="Invocations"
                  value={fmtNum(cw.invocations)}
                  sub="AgentCore runtime"
                  color="#818cf8"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M3 8h10M8 3l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Throttles"
                  value={fmtNum(cw.throttles)}
                  sub="rate-limited calls"
                  color={cw.throttles > 0 ? '#f59e0b' : '#6b7280'}
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M8 2v6M8 11v1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" opacity=".4"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Error Rate"
                  value={cw.error_rate != null ? `${cw.error_rate}%` : fmtNum(cw.system_errors != null ? (cw.system_errors + (cw.user_errors ?? 0)) : null)}
                  sub={cw.error_rate != null ? `${fmtNum(cw.system_errors ?? 0)} sys · ${fmtNum(cw.user_errors ?? 0)} usr` : 'system + user errors'}
                  color={(cw.error_rate ?? 0) > 10 ? '#ef4444' : (cw.error_rate ?? 0) > 0 ? '#f97316' : '#6b7280'}
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M8 5v4M8 11.5v.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                      <path d="M2 13L8 2l6 11H2z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Throttle Rate"
                  value={cw.throttle_rate != null ? `${cw.throttle_rate}%` : fmtNum(cw.throttles)}
                  sub={cw.throttle_rate != null ? `${fmtNum(cw.throttles)} throttled` : 'rate-limited calls'}
                  color={(cw.throttle_rate ?? 0) > 10 ? '#f59e0b' : (cw.throttle_rate ?? 0) > 0 ? '#fbbf24' : '#6b7280'}
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M8 2v6M8 11v1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" opacity=".4"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Avg Latency"
                  value={fmtDuration(cw.avg_latency_ms)}
                  sub="runtime latency"
                  color="#38bdf8"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5"/>
                      <path d="M8 4.5V8l2.5 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Session Count"
                  value={fmtNum(cw.session_count)}
                  sub="unique sessions"
                  color="#a78bfa"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <circle cx="6" cy="5.5" r="2.5" stroke="currentColor" strokeWidth="1.4"/>
                      <path d="M2 13c0-2.2 1.8-4 4-4s4 1.8 4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                      <path d="M11 7c1.1 0 2 .9 2 2s-.9 2-2 2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                      <path d="M13 13c0-1.1-.9-2-2-2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="CPU (vCPU-hr)"
                  value={fmtNum(cw.cpu_vcpu_hours, 4)}
                  sub="compute used"
                  color="#34d399"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <rect x="4" y="4" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4"/>
                      <path d="M6 1v2M10 1v2M6 13v2M10 13v2M1 6h2M1 10h2M13 6h2M13 10h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                    </svg>
                  }
                />
                <ObsMetric
                  label="Memory (GB-hr)"
                  value={fmtNum(cw.memory_gb_hours, 4)}
                  sub="memory used"
                  color="#fb7185"
                  icon={
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="M3 4h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.4"/>
                      <path d="M5 7h6M5 9h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
                    </svg>
                  }
                />
              </div>
            </>
          )}

          <div className="obs-panels">
            {/* Per-flow stats table */}
            {data.flow_stats?.length > 0 && (
              <div className="obs-table-wrap">
                <div className="obs-panel-title">Per-flow stats</div>
                <table className="obs-table">
                  <thead>
                    <tr>
                      <th>Flow</th>
                      <th>Invocations</th>
                      <th>Success rate</th>
                      <th>Avg duration</th>
                      <th>Last run</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.flow_stats.map(f => (
                      <tr key={f.flow_id}>
                        <td className="obs-table__name">{f.flow_name}</td>
                        <td>{f.total}</td>
                        <td>
                          <div className="obs-rate-cell">
                            <div
                              className="obs-rate-bar"
                              style={{
                                width: `${f.success_rate ?? 0}%`,
                                background: f.success_rate >= 90 ? '#22c55e' : f.success_rate >= 70 ? '#f59e0b' : '#ef4444'
                              }}
                            />
                            <span>{f.success_rate != null ? `${f.success_rate}%` : '—'}</span>
                          </div>
                        </td>
                        <td>{fmtDuration(f.avg_duration_ms)}</td>
                        <td className="obs-table__time">{timeAgo(f.last_invoked)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Recent invocations */}
            {data.recent?.length > 0 && (
              <div className="obs-recent-wrap">
                <div className="obs-panel-title">Recent invocations</div>
                <div className="obs-recent">
                  {data.recent.slice(0, 20).map((inv, i) => (
                    <div
                      key={i}
                      className={`obs-inv obs-inv--${inv.status} obs-inv--clickable${selectedInv === inv ? ' obs-inv--selected' : ''}`}
                      onClick={() => setSelectedInv(selectedInv === inv ? null : inv)}
                    >
                      <div className={`obs-inv__dot obs-inv__dot--${inv.status}`} />
                      <div className="obs-inv__body">
                        <span className="obs-inv__name">{inv.flow_name}</span>
                        {inv.error && <span className="obs-inv__error" title={inv.error}>{inv.error.slice(0, 60)}</span>}
                      </div>
                      <div className="obs-inv__meta">
                        <span className="obs-inv__dur">{fmtDuration(inv.duration_ms)}</span>
                        <span className="obs-inv__time">{timeAgo(inv.invoked_at)}</span>
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" className="obs-inv__chevron"
                          style={{ transform: selectedInv === inv ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }}>
                          <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      </div>

                      {/* Inline detail drawer */}
                      {selectedInv === inv && (
                        <div className="obs-inv__detail" onClick={e => e.stopPropagation()}>
                          <div className="obs-inv__detail-grid">
                            <DetailRow label="Status">
                              <span className={`obs-inv__status-pill obs-inv__status-pill--${inv.status}`}>
                                {inv.status}
                              </span>
                            </DetailRow>
                            <DetailRow label="Flow ID"><code>{inv.flow_id}</code></DetailRow>
                            {inv.session_id && <DetailRow label="Session ID"><code>{inv.session_id}</code></DetailRow>}
                            <DetailRow label="Duration">{fmtDuration(inv.duration_ms)}</DetailRow>
                            <DetailRow label="Invoked at">
                              {inv.invoked_at ? new Date(inv.invoked_at).toLocaleString() : '—'}
                            </DetailRow>
                            {inv.nodes_executed != null && (
                              <DetailRow label="Nodes executed">{inv.nodes_executed}</DetailRow>
                            )}
                            {inv.node_count != null && (
                              <DetailRow label="Total nodes">{inv.node_count}</DetailRow>
                            )}
                            {inv.trigger && <DetailRow label="Trigger">{inv.trigger}</DetailRow>}
                          </div>
                          {inv.error && (
                            <div className="obs-inv__detail-error">
                              <div className="obs-inv__detail-error-label">Error</div>
                              <pre className="obs-inv__detail-error-msg">{inv.error}</pre>
                            </div>
                          )}
                          {inv.input != null && (
                            <div className="obs-inv__detail-section">
                              <div className="obs-inv__detail-section-label">Input</div>
                              <pre className="obs-inv__detail-pre">{JSON.stringify(inv.input, null, 2)}</pre>
                            </div>
                          )}
                          {inv.output != null && (
                            <div className="obs-inv__detail-section">
                              <div className="obs-inv__detail-section-label">Output</div>
                              <pre className="obs-inv__detail-pre">{JSON.stringify(inv.output, null, 2)}</pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ── CloudWatch Logs ──────────────────────────────────── */}
          {cw?.logs?.length > 0 && (
            <div className="obs-logs-wrap">
              <div className="obs-logs-header" onClick={() => setLogsExpanded(e => !e)}>
                <div className="obs-panel-title">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    <rect x="1" y="1" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
                    <path d="M3 4h6M3 6h4M3 8h5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                  </svg>
                  Runtime Logs ({cw.logs.length})
                </div>
                <svg
                  width="12" height="12" viewBox="0 0 12 12" fill="none"
                  style={{ transform: logsExpanded ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}
                >
                  <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
              {logsExpanded && (
                <div className="obs-logs">
                  {cw.logs.map((log, i) => (
                    <div key={i} className="obs-log-entry">
                      <span className="obs-log-ts">{new Date(log.timestamp).toLocaleTimeString()}</span>
                      <span className="obs-log-stream">{log.logStreamName?.split('/').pop()}</span>
                      <span className="obs-log-msg">{log.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function DetailRow({ label, children }) {
  return (
    <div className="obs-detail-row">
      <span className="obs-detail-row__label">{label}</span>
      <span className="obs-detail-row__value">{children}</span>
    </div>
  )
}

function ObsMetric({ label, value, sub, color, icon }) {
  return (
    <div className="obs-metric" style={{ '--obs-color': color }}>
      <div className="obs-metric__icon">{icon}</div>
      <div className="obs-metric__body">
        <div className="obs-metric__value">{value}</div>
        <div className="obs-metric__label">{label}</div>
        {sub && <div className="obs-metric__sub">{sub}</div>}
      </div>
    </div>
  )
}

// ── Empty state ───────────────────────────────────────────────────
function EmptyState({ hasFlows, onNew }) {
  return (
    <div className="lib-empty">
      <div className="lib-empty__orb">
        <span className="lib-empty__icon">⬡</span>
      </div>
      <div className="lib-empty__title">
        {hasFlows ? 'No flows match your search' : 'No flows yet'}
      </div>
      <div className="lib-empty__body">
        {hasFlows
          ? 'Try a different search term or clear the filter.'
          : 'Create your first AI agent flow to get started.'}
      </div>
      {!hasFlows && (
        <button className="lib-empty__cta" onClick={onNew}>
          + Create your first flow
        </button>
      )}
    </div>
  )
}
