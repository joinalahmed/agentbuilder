import React, { useState, useEffect, useRef } from 'react'
import useStore from '../store.js'

const BASE = window.location.origin

export default function APITesterPage() {
  const goToLibrary = useStore(s => s.goToLibrary)
  const theme       = useStore(s => s.theme)

  const [flows,       setFlows]       = useState([])
  const [loadingFlows,setLoadingFlows]= useState(true)
  const [selected,    setSelected]    = useState(null)   // flow object
  const [body,        setBody]        = useState('{\n  "payload": {}\n}')
  const [bodyError,   setBodyError]   = useState(null)
  const [sending,     setSending]     = useState(false)
  const [response,    setResponse]    = useState(null)   // { status, ms, data, error }
  const [genLoading,  setGenLoading]  = useState(false)
  const [headers,     setHeaders]     = useState([{ key: 'Content-Type', value: 'application/json', enabled: true }])
  const [activeTab,   setActiveTab]   = useState('body') // 'body' | 'headers'
  const [copied,      setCopied]      = useState(false)
  const [curlCopied,  setCurlCopied]  = useState(false)

  const bodyRef = useRef(null)

  // ── Load deployed flows ─────────────────────────────────────────
  const fetchFlows = async () => {
    setLoadingFlows(true)
    try {
      const res  = await fetch('/api/flows')
      const data = await res.json()
      setFlows(data)
      if (data.length > 0 && !selected) setSelected(data[0])
    } catch {
      setFlows([])
    } finally {
      setLoadingFlows(false)
    }
  }

  useEffect(() => { fetchFlows() }, [])

  // ── AI-generate payload ─────────────────────────────────────────
  const handleGenPayload = async () => {
    if (!selected || genLoading) return
    setGenLoading(true)
    try {
      // fetch the registered flow JSON so AI can see the structure
      const regRes  = await fetch('/api/flows')
      const regData = await regRes.json()
      const entry   = regData.find(f => f.flow_id === selected.flow_id)

      const res  = await fetch('/ai/generate-payload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flow: entry?.flow_json || { nodes: [], edges: [] } })
      })
      const data = await res.json()
      if (data.payload) {
        setBody(JSON.stringify({ payload: data.payload }, null, 2))
        setBodyError(null)
      }
    } catch (err) {
      setBodyError(err.message)
    } finally {
      setGenLoading(false)
    }
  }

  // ── Send request ────────────────────────────────────────────────
  const handleSend = async () => {
    if (!selected || sending) return

    let parsed
    try {
      parsed = JSON.parse(body)
      setBodyError(null)
    } catch {
      setBodyError('Invalid JSON body')
      return
    }

    setSending(true)
    setResponse(null)
    const t0 = performance.now()

    try {
      const activeHeaders = headers
        .filter(h => h.enabled && h.key.trim())
        .reduce((acc, h) => { acc[h.key.trim()] = h.value; return acc }, {})

      const res = await fetch(selected.endpoint_url, {
        method: 'POST',
        headers: activeHeaders,
        body: JSON.stringify(parsed)
      })

      const ms   = Math.round(performance.now() - t0)
      const text = await res.text()
      let data
      try { data = JSON.parse(text) } catch { data = text }

      setResponse({ status: res.status, ok: res.ok, ms, data, raw: text })
    } catch (err) {
      const ms = Math.round(performance.now() - t0)
      setResponse({ status: 0, ok: false, ms, error: err.message })
    } finally {
      setSending(false)
    }
  }

  // ── Copy helpers ─────────────────────────────────────────────────
  const copyResponse = () => {
    navigator.clipboard.writeText(response?.raw || '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const copyCurl = () => {
    if (!selected) return
    const url = `${BASE}${selected.endpoint_url}`
    const curl = `curl -X POST ${url} \\\n  -H 'Content-Type: application/json' \\\n  -d '${body.replace(/\n/g, ' ')}'`
    navigator.clipboard.writeText(curl)
    setCurlCopied(true)
    setTimeout(() => setCurlCopied(false), 1500)
  }

  const url = selected ? `${BASE}${selected.endpoint_url}` : '—'

  return (
    <div className="tester-page">
      {/* ── Top bar ──────────────────────────────────────────────── */}
      <header className="tester-topbar">
        <button className="tester-topbar__back" onClick={goToLibrary} title="Back to library">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M10 12L6 8L10 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
        <span className="tester-topbar__title">API Tester</span>
        <span className="tester-topbar__subtitle">Test deployed flows</span>
      </header>

      <div className="tester-body">
        {/* ── Left: flow list ───────────────────────────────────── */}
        <aside className="tester-sidebar">
          <div className="tester-sidebar__header">
            <span className="tester-sidebar__title">Deployed Flows</span>
            <button className="tester-sidebar__refresh" onClick={fetchFlows} title="Refresh">
              ↻
            </button>
          </div>

          {loadingFlows && (
            <div className="tester-sidebar__loading">Loading…</div>
          )}

          {!loadingFlows && flows.length === 0 && (
            <div className="tester-sidebar__empty">
              No deployed flows yet.<br />
              Use <strong>⬆ Deploy</strong> in the builder to register a flow.
            </div>
          )}

          <div className="tester-sidebar__list">
            {flows.map(f => (
              <button
                key={f.flow_id}
                className={`tester-flow-item${selected?.flow_id === f.flow_id ? ' tester-flow-item--active' : ''}`}
                onClick={() => { setSelected(f); setResponse(null) }}
              >
                <div className="tester-flow-item__name">{f.flow_name || f.flow_id}</div>
                <div className="tester-flow-item__id">{f.flow_id}</div>
                {f.deployed_at && (
                  <div className="tester-flow-item__time">{timeAgo(f.deployed_at)}</div>
                )}
              </button>
            ))}
          </div>
        </aside>

        {/* ── Right: request + response ─────────────────────────── */}
        <main className="tester-main">
          {/* URL bar */}
          <div className="tester-url-bar">
            <span className="tester-url-bar__method">POST</span>
            <div className="tester-url-bar__url">{url}</div>
            <button
              className="tester-url-bar__curl"
              onClick={copyCurl}
              disabled={!selected}
              title="Copy as cURL"
            >
              {curlCopied ? '✓ Copied' : '⎘ cURL'}
            </button>
            <button
              className={`tester-url-bar__send${sending ? ' tester-url-bar__send--loading' : ''}`}
              onClick={handleSend}
              disabled={!selected || sending}
            >
              {sending ? '⏳ Sending…' : '▶ Send'}
            </button>
          </div>

          {/* Request tabs */}
          <div className="tester-tabs">
            <button
              className={`tester-tab${activeTab === 'body' ? ' tester-tab--active' : ''}`}
              onClick={() => setActiveTab('body')}
            >
              Body <span className="tester-tab__badge">JSON</span>
            </button>
            <button
              className={`tester-tab${activeTab === 'headers' ? ' tester-tab--active' : ''}`}
              onClick={() => setActiveTab('headers')}
            >
              Headers <span className="tester-tab__badge">{headers.filter(h => h.enabled && h.key).length}</span>
            </button>

            {activeTab === 'body' && (
              <button
                className={`tester-ai-btn${genLoading ? ' tester-ai-btn--loading' : ''}`}
                onClick={handleGenPayload}
                disabled={!selected || genLoading}
                title="Generate sample payload using AI"
              >
                {genLoading ? '…' : '✦ AI payload'}
              </button>
            )}
          </div>

          {/* Body editor */}
          {activeTab === 'body' && (
            <div className="tester-editor-wrap">
              <textarea
                ref={bodyRef}
                className={`tester-editor${bodyError ? ' tester-editor--error' : ''}`}
                value={body}
                onChange={e => { setBody(e.target.value); setBodyError(null) }}
                spellCheck={false}
              />
              {bodyError && <div className="tester-editor-error">{bodyError}</div>}
            </div>
          )}

          {/* Headers editor */}
          {activeTab === 'headers' && (
            <div className="tester-headers">
              {headers.map((h, i) => (
                <div key={i} className="tester-header-row">
                  <input
                    type="checkbox"
                    className="tester-header-row__check"
                    checked={h.enabled}
                    onChange={e => {
                      const next = [...headers]
                      next[i] = { ...h, enabled: e.target.checked }
                      setHeaders(next)
                    }}
                  />
                  <input
                    className="tester-header-row__key"
                    value={h.key}
                    onChange={e => {
                      const next = [...headers]
                      next[i] = { ...h, key: e.target.value }
                      setHeaders(next)
                    }}
                    placeholder="Header name"
                    spellCheck={false}
                  />
                  <input
                    className="tester-header-row__value"
                    value={h.value}
                    onChange={e => {
                      const next = [...headers]
                      next[i] = { ...h, value: e.target.value }
                      setHeaders(next)
                    }}
                    placeholder="Value"
                    spellCheck={false}
                  />
                  <button
                    className="tester-header-row__remove"
                    onClick={() => setHeaders(headers.filter((_, j) => j !== i))}
                  >×</button>
                </div>
              ))}
              <button
                className="tester-headers__add"
                onClick={() => setHeaders([...headers, { key: '', value: '', enabled: true }])}
              >
                + Add header
              </button>
            </div>
          )}

          {/* Response */}
          <div className="tester-response">
            <div className="tester-response__header">
              <span className="tester-response__label">Response</span>
              {response && (
                <>
                  <span className={`tester-response__status${response.ok ? ' tester-response__status--ok' : ' tester-response__status--err'}`}>
                    {response.status === 0 ? 'Network error' : `${response.status} ${statusText(response.status)}`}
                  </span>
                  <span className="tester-response__ms">{response.ms}ms</span>
                  <button className="tester-response__copy" onClick={copyResponse}>
                    {copied ? '✓' : '⎘ Copy'}
                  </button>
                </>
              )}
            </div>

            <div className="tester-response__body">
              {!response && !sending && (
                <div className="tester-response__empty">
                  Hit <strong>▶ Send</strong> to see the response
                </div>
              )}
              {sending && (
                <div className="tester-response__loading">
                  <div className="tester-spinner" />
                  Waiting for response…
                </div>
              )}
              {response?.error && (
                <div className="tester-response__error">{response.error}</div>
              )}
              {response && !response.error && (
                <pre className="tester-response__pre">
                  {typeof response.data === 'string'
                    ? response.data
                    : JSON.stringify(response.data, null, 2)}
                </pre>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

function statusText(code) {
  const map = { 200:'OK', 201:'Created', 204:'No Content', 400:'Bad Request', 401:'Unauthorized', 403:'Forbidden', 404:'Not Found', 422:'Unprocessable', 500:'Server Error', 502:'Bad Gateway', 503:'Service Unavailable' }
  return map[code] || ''
}

function timeAgo(dateStr) {
  if (!dateStr) return ''
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1)  return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}
