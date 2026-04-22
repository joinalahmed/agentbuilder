import React, { useRef, useState } from 'react'
import useStore from '../store.js'

// ── SVG Icons ────────────────────────────────────────────────────
const ChevronLeft = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <path d="M10 12L6 8L10 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)
const ChevronRight = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
    <path d="M4.5 2.5L7.5 6L4.5 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)
const SunIcon = () => (
  <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
    <circle cx="7.5" cy="7.5" r="2.5" stroke="currentColor" strokeWidth="1.5"/>
    <path d="M7.5 1.5v-1M7.5 14.5v-1M1.5 7.5h-1M14.5 7.5h-1M3.4 3.4l-.7-.7M12.3 12.3l-.7-.7M11.6 3.4l.7-.7M2.7 12.3l.7-.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
  </svg>
)
const MoonIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <path d="M12 8.5A5.5 5.5 0 0 1 5.5 2a5.5 5.5 0 1 0 6.5 6.5z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)
const FolderOpenIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <path d="M1 4a1 1 0 0 1 1-1h3l1.5 2H12a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V4z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
  </svg>
)
const DownloadIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <path d="M7 1.5v7M4.5 6L7 8.5 9.5 6M2 10.5v1a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5v-1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)
const GridIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <rect x="1.5" y="1.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4"/>
    <rect x="8" y="1.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4"/>
    <rect x="1.5" y="8" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4"/>
    <rect x="8" y="8" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4"/>
  </svg>
)
const PlayIcon = () => (
  <svg width="11" height="13" viewBox="0 0 11 13" fill="currentColor">
    <path d="M1 1.5L10 6.5L1 11.5V1.5Z" strokeWidth="1.5" stroke="currentColor" strokeLinejoin="round"/>
  </svg>
)
const SaveIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <path d="M2 3a1 1 0 0 1 1-1h6.5L12 4.5V11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3z" stroke="currentColor" strokeWidth="1.4"/>
    <rect x="4" y="2" width="4" height="3.5" rx="0.5" stroke="currentColor" strokeWidth="1.4"/>
    <rect x="3.5" y="8" width="7" height="3.5" rx="1" stroke="currentColor" strokeWidth="1.4"/>
  </svg>
)
const RocketIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
    <path d="M7 1.5C5.2 3.2 4 5.5 4 8c0 .4.03.8.08 1.2L2 11l2.8-1.1C5.5 10.6 6.2 11 7 11c2.5 0 4.8-1.2 6.5-2.9C13 8 12 4.5 9.5 2.5L7 1.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
    <circle cx="9" cy="5" r="1.2" fill="currentColor"/>
    <path d="M2 12l2.1-2.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/>
  </svg>
)

// Per-platform config — label, endpoint, accent colour
const PLATFORMS = {
  agentcore:   { label: 'AWS AgentCore',       endpoint: '/ai/deploy/agentcore',   color: '#f97316' },
  agentengine: { label: 'Google Agent Engine', endpoint: '/ai/deploy/agentengine', color: '#4285f4' },
}

function useDeployState() {
  const [open,     setOpen]     = useState(false)
  const [logs,     setLogs]     = useState([])
  const [info,     setInfo]     = useState(null)   // done event payload
  const [error,    setError]    = useState(null)
  const [deploying,setDeploying]= useState(false)
  return { open, setOpen, logs, setLogs, info, setInfo, error, setError, deploying, setDeploying }
}

export default function TopBar() {
  const agentId          = useStore(s => s.agentId)
  const agentName        = useStore(s => s.agentName)
  const updateAgentMeta  = useStore(s => s.updateAgentMeta)
  const autoLayout       = useStore(s => s.autoLayout)
  const loadFromJson     = useStore(s => s.loadFromJson)
  const exportJson       = useStore(s => s.exportJson)
  const saveCurrentFlow  = useStore(s => s.saveCurrentFlow)
  const goToLibrary      = useStore(s => s.goToLibrary)
  const nodes            = useStore(s => s.nodes)
  const setBottomTab     = useStore(s => s.setBottomTab)
  const setBottomOpen    = useStore(s => s.setBottomOpen)
  const runStatus        = useStore(s => s.runStatus)
  const theme            = useStore(s => s.theme)
  const toggleTheme      = useStore(s => s.toggleTheme)

  const fileInputRef = useRef(null)
  const ac  = useDeployState()   // agentcore deploy state
  const age = useDeployState()   // agent engine deploy state

  const handleDownload = () => {
    const json = exportJson()
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${agentId || 'agent'}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleFileLoad = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      try { loadFromJson(ev.target.result) }
      catch (err) { alert(`Invalid JSON: ${err.message}`) }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const handleDeploy = async (platformId) => {
    const s = platformId === 'agentcore' ? ac : age
    if (nodes.length === 0 || s.deploying) return
    const { endpoint } = PLATFORMS[platformId]

    s.setDeploying(true)
    s.setError(null)
    s.setInfo(null)
    s.setLogs([])
    s.setOpen(true)

    try {
      const flow = exportJson()
      const res  = await fetch(endpoint, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ flow }),
      })

      if (!res.ok) {
        const text = await res.text()
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`)
      }

      const reader  = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop()
        let ev = null
        for (const line of lines) {
          if (line.startsWith('event: ')) { ev = line.slice(7).trim(); continue }
          if (!line.startsWith('data: '))  continue
          try {
            const data = JSON.parse(line.slice(6))
            if (ev === 'log')   s.setLogs(prev => [...prev, data.text])
            if (ev === 'done')  s.setInfo(data)
            if (ev === 'error') s.setError(data.message)
          } catch { /* skip */ }
        }
      }
    } catch (err) {
      s.setError(err.message)
    } finally {
      s.setDeploying(false)
    }
  }

  const isRunning = runStatus === 'running'

  return (
    <header className="topbar">
      {/* Left — logo + back + breadcrumb */}
      <div className="topbar__left">
        <img src="/logo.png" className="topbar__logo" alt="logo" />
        <div className="topbar__vsep" />
        <button className="topbar__back" onClick={goToLibrary} title="Back to library">
          <ChevronLeft />
        </button>
        <div className="topbar__vsep" />
        <div className="topbar__breadcrumb">
          <span className="topbar__breadcrumb-root">Flows</span>
          <span className="topbar__breadcrumb-arrow"><ChevronRight /></span>
          <input
            className="topbar__name-input"
            value={agentName}
            onChange={e => updateAgentMeta('agentName', e.target.value)}
            spellCheck={false}
            placeholder="Flow name"
          />
        </div>
        <div className="topbar__badge">Draft</div>
      </div>

      {/* Center — agent id pill */}
      <div className="topbar__center">
        <div className="topbar__id-pill">
          <span className="topbar__id-label">id</span>
          <input
            className="topbar__id-input"
            value={agentId}
            onChange={e => updateAgentMeta('agentId', e.target.value)}
            spellCheck={false}
            placeholder="ag_001"
          />
        </div>
      </div>

      {/* Right — actions */}
      <div className="topbar__right">
        {/* Icon-only utility group */}
        <div className="topbar__icon-group">
          <button
            className="topbar__icon-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          <button
            className="topbar__icon-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Load JSON"
          >
            <FolderOpenIcon />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleFileLoad}
          />
          <button className="topbar__icon-btn" onClick={handleDownload} title="Export JSON">
            <DownloadIcon />
          </button>
          <button className="topbar__icon-btn" onClick={autoLayout} title="Auto layout">
            <GridIcon />
          </button>
        </div>

        <div className="topbar__divider" />

        <button
          className={`topbar__action topbar__action--run${isRunning ? ' topbar__action--run-active' : ''}`}
          onClick={() => { setBottomTab('run'); setBottomOpen(true) }}
          title="Test the flow"
          disabled={nodes.length === 0}
        >
          {isRunning
            ? <><span className="topbar__spin" /> Running</>
            : <><PlayIcon /> Run</>
          }
        </button>

        <div className="topbar__divider" />

        <button
          className="topbar__action topbar__action--publish"
          onClick={saveCurrentFlow}
          title="Save to library"
        >
          <SaveIcon />
          Save
        </button>

        <button
          className={`topbar__action topbar__action--deploy topbar__action--deploy-ac${ac.deploying ? ' topbar__action--deploying' : ''}`}
          onClick={() => handleDeploy('agentcore')}
          disabled={nodes.length === 0 || ac.deploying || age.deploying}
          title="Deploy to AWS AgentCore"
        >
          {ac.deploying
            ? <><span className="topbar__spin" /> Deploying…</>
            : <><RocketIcon /> AgentCore</>
          }
        </button>

        <button
          className={`topbar__action topbar__action--deploy topbar__action--deploy-age${age.deploying ? ' topbar__action--deploying' : ''}`}
          onClick={() => handleDeploy('agentengine')}
          disabled={nodes.length === 0 || ac.deploying || age.deploying}
          title="Deploy to Google Agent Engine"
        >
          {age.deploying
            ? <><span className="topbar__spin" /> Deploying…</>
            : <><RocketIcon /> Agent Engine</>
          }
        </button>
      </div>

      {ac.open && (
        <DeployModal
          platform={PLATFORMS.agentcore}
          deploying={ac.deploying}
          logs={ac.logs}
          info={ac.info}
          error={ac.error}
          onClose={() => ac.setOpen(false)}
        />
      )}
      {age.open && (
        <DeployModal
          platform={PLATFORMS.agentengine}
          deploying={age.deploying}
          logs={age.logs}
          info={age.info}
          error={age.error}
          onClose={() => age.setOpen(false)}
        />
      )}
    </header>
  )
}

function DeployModal({ platform, deploying, logs, info, error, onClose }) {
  const [copiedUrl,  setCopiedUrl]  = useState(false)
  const [copiedCurl, setCopiedCurl] = useState(false)
  const logEndRef = useRef(null)

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  const copy = (text, setter) => {
    navigator.clipboard.writeText(text)
    setter(true)
    setTimeout(() => setter(false), 1800)
  }

  const fullUrl  = info ? `http://localhost:3001${info.endpoint_url}` : ''
  const curlCmd  = info?.curl ?? `curl -X POST ${fullUrl} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"payload": {}}'`

  const title = deploying
    ? `Deploying to ${platform.label}…`
    : info
      ? `Deployed to ${platform.label}`
      : `Deploy to ${platform.label} failed`

  return (
    <div className="deploy-overlay" onClick={onClose}>
      <div className="deploy-modal" onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div className="deploy-modal__header">
          <div className="deploy-modal__title-row">
            {deploying && <div className="deploy-modal__spinner" />}
            {!deploying && info   && <span className="deploy-modal__badge deploy-modal__badge--ok">✓</span>}
            {!deploying && error  && <span className="deploy-modal__badge deploy-modal__badge--err">✕</span>}
            <span className="deploy-modal__title">{title}</span>
          </div>
          <button className="deploy-modal__close" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
            </svg>
          </button>
        </div>

        {/* Streaming log */}
        {(logs.length > 0 || deploying) && (
          <div className="deploy-modal__log">
            {logs.map((line, i) => (
              <span key={i} className="deploy-modal__log-line">{line}</span>
            ))}
            {deploying && <span className="deploy-modal__log-cursor">▌</span>}
            <div ref={logEndRef} />
          </div>
        )}

        {/* Error */}
        {error && <div className="deploy-modal__error">{error}</div>}

        {/* Success details */}
        {info && (
          <div className="deploy-modal__body">
            <div className="deploy-modal__row">
              <span className="deploy-modal__label">Flow ID</span>
              <code className="deploy-modal__value">{info.flow_id}</code>
            </div>

            {info.runtime_arn && (
              <div className="deploy-modal__row">
                <span className="deploy-modal__label">Runtime ARN</span>
                <code className="deploy-modal__value deploy-modal__value--small">{info.runtime_arn}</code>
              </div>
            )}
            {info.resource_name && (
              <div className="deploy-modal__row">
                <span className="deploy-modal__label">Resource</span>
                <code className="deploy-modal__value deploy-modal__value--small">{info.resource_name}</code>
              </div>
            )}

            <div className="deploy-modal__row">
              <span className="deploy-modal__label">Endpoint</span>
              <div className="deploy-modal__url-row">
                <code className="deploy-modal__value deploy-modal__value--url">{fullUrl}</code>
                <button className="deploy-modal__copy" onClick={() => copy(fullUrl, setCopiedUrl)}>
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="deploy-modal__section-label">
              Example request
              {info.sample_payload && Object.keys(info.sample_payload).length > 0 && (
                <span className="deploy-modal__ai-badge">AI generated</span>
              )}
            </div>
            <div className="deploy-modal__curl-wrap">
              <pre className="deploy-modal__curl">{curlCmd}</pre>
              <button
                className="deploy-modal__copy deploy-modal__copy--curl"
                onClick={() => copy(curlCmd, setCopiedCurl)}
              >
                {copiedCurl ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="deploy-modal__note">
              Send any JSON as <code>payload</code>. The flow runs on{' '}
              <strong>{platform.label}</strong> and returns the final state.
            </div>
          </div>
        )}

      </div>
    </div>
  )
}
