import React, { useState, useEffect, useRef } from 'react'
import useStore from '../store.js'
import { NODE_TYPE_META } from '../constants.js'

const MIN_HEIGHT = 120
const MAX_HEIGHT = 600
const DEFAULT_HEIGHT = 260

export default function BottomPanel() {
  const bottomTab = useStore(s => s.bottomTab)
  const bottomOpen = useStore(s => s.bottomOpen)
  const setBottomTab = useStore(s => s.setBottomTab)
  const setBottomOpen = useStore(s => s.setBottomOpen)
  const runStatus = useStore(s => s.runStatus)

  const [height, setHeight] = useState(DEFAULT_HEIGHT)
  const dragging = useRef(false)
  const startY = useRef(0)
  const startH = useRef(0)

  const onDragStart = (e) => {
    if (!bottomOpen) return
    dragging.current = true
    startY.current = e.clientY
    startH.current = height
    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'
  }

  useEffect(() => {
    const onMove = (e) => {
      if (!dragging.current) return
      const delta = startY.current - e.clientY
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, startH.current + delta)))
    }
    const onUp = () => {
      if (!dragging.current) return
      dragging.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  const tabs = [
    { id: 'run',       label: '▶ Run' },
    { id: 'prompts',   label: '📝 Prompts' },
    { id: 'scenarios', label: '🧪 Scenarios' },
    { id: 'mock',      label: '🎭 Mock LLM' }
  ]

  return (
    <div
      className={`bottom-panel${bottomOpen ? ' bottom-panel--open' : ''}`}
      style={bottomOpen ? { height } : undefined}
    >
      {/* Drag handle */}
      <div
        className={`bottom-panel__resize${bottomOpen ? '' : ' bottom-panel__resize--hidden'}`}
        onMouseDown={onDragStart}
        title="Drag to resize"
      />

      <div className="bottom-panel__bar">
        <div className="bottom-panel__tabs">
          {tabs.map(t => (
            <button
              key={t.id}
              className={`bottom-panel__tab${bottomTab === t.id ? ' bottom-panel__tab--active' : ''}${t.id === 'run' ? ' bottom-panel__tab--run' : ''}${t.id === 'run' && runStatus === 'running' ? ' bottom-panel__tab--running' : ''}`}
              onClick={() => { setBottomTab(t.id); setBottomOpen(true) }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          className="bottom-panel__toggle"
          onClick={() => setBottomOpen(!bottomOpen)}
          title={bottomOpen ? 'Collapse panel' : 'Expand panel'}
        >
          {bottomOpen ? '⌄' : '⌃'}
        </button>
      </div>

      {bottomOpen && (
        <div className="bottom-panel__content">
          {bottomTab === 'run'       && <RunTab />}
          {bottomTab === 'prompts'   && <PromptsTab />}
          {bottomTab === 'scenarios' && <ScenariosTab />}
          {bottomTab === 'mock'      && <MockLLMTab />}
        </div>
      )}
    </div>
  )
}

// ── Run Tab ───────────────────────────────────────────────────────
function RunTab() {
  const exportJson       = useStore(s => s.exportJson)
  const runStatus        = useStore(s => s.runStatus)
  const runLog           = useStore(s => s.runLog)
  const runFinalState    = useStore(s => s.runFinalState)
  const setRunStatus     = useStore(s => s.setRunStatus)
  const setNodeStatus    = useStore(s => s.setNodeStatus)
  const appendRunLog     = useStore(s => s.appendRunLog)
  const clearRun         = useStore(s => s.clearRun)
  const setRunFinalState = useStore(s => s.setRunFinalState)
  const nodes            = useStore(s => s.nodes)

  const [inputText, setInputText]     = useState('{\n  "body": {}\n}')
  const [inputError, setInputError]   = useState(null)
  const [generating, setGenerating]   = useState(false)
  const [runTarget, setRunTarget]     = useState('agentcore')
  const logEndRef = useRef(null)

  const handleGenerate = async () => {
    if (nodes.length === 0 || generating) return
    setGenerating(true)
    setInputError(null)
    try {
      const flow = exportJson()
      const res = await fetch('/ai/generate-payload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flow })
      })
      const text = await res.text()
      let data
      try {
        data = JSON.parse(text)
      } catch {
        if (res.status === 404) throw new Error('Route not found — restart the server (npm run dev)')
        if (!res.ok) throw new Error(`Server error ${res.status} — check the terminal for details`)
        throw new Error('Server returned invalid JSON')
      }
      if (data.error) throw new Error(data.error)
      setInputText(JSON.stringify(data.payload, null, 2))
    } catch (err) {
      setInputError(err.message)
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [runLog])

  const handleRun = async () => {
    if (nodes.length === 0) return

    let input
    try {
      input = JSON.parse(inputText)
      setInputError(null)
    } catch {
      setInputError('Invalid JSON input')
      return
    }

    clearRun()
    setRunStatus('running')

    const flow = exportJson()
    const endpoint = runTarget === 'google' ? '/ai/run-google' : '/ai/run-server'
    const targetLabel = runTarget === 'google' ? 'Google Agent Engine' : 'AWS AgentCore'

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flow, input })
      })

      if (!res.ok) {
        setRunStatus('error')
        appendRunLog({ type: 'error', message: `${targetLabel} run failed (${res.status}) — check terminal for details` })
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })

        const lines = buf.split('\n')
        buf = lines.pop()

        let currentEvent = null
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            currentEvent = line.slice(7).trim()
          } else if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6))
              handleRunEvent(currentEvent, data, { setNodeStatus, appendRunLog, setRunStatus, setRunFinalState })
            } catch { /* skip malformed */ }
          }
        }
      }
    } catch (err) {
      setRunStatus('error')
      appendRunLog({ type: 'error', message: err.message })
    }
  }

  return (
    <div className="run-tab">
      {/* ── Left: input + controls ─────────────────────────── */}
      <div className="run-tab__left">
        <div className="run-tab__section-label">
          Trigger input
          <button
            className={`run-tab__gen-btn${generating ? ' run-tab__gen-btn--loading' : ''}`}
            onClick={handleGenerate}
            disabled={generating || nodes.length === 0 || runStatus === 'running'}
            title="Generate a sample payload using AI"
          >
            {generating ? '…' : '✦ AI'}
          </button>
        </div>

        <div className="run-tab__engine-row">
          <button
            className={`run-tab__engine-btn${runTarget === 'agentcore' ? ' run-tab__engine-btn--active' : ''}`}
            onClick={() => setRunTarget('agentcore')}
            disabled={runStatus === 'running'}
          >⚙ AWS AgentCore</button>
          <button
            className={`run-tab__engine-btn${runTarget === 'google' ? ' run-tab__engine-btn--active' : ''}`}
            onClick={() => setRunTarget('google')}
            disabled={runStatus === 'running'}
          >◈ Google Agent Engine</button>
        </div>

        <textarea
          className={`run-tab__input${inputError ? ' run-tab__input--error' : ''}`}
          value={inputText}
          onChange={e => { setInputText(e.target.value); setInputError(null) }}
          spellCheck={false}
          disabled={runStatus === 'running' || generating}
        />
        {inputError && <div className="run-tab__input-error">{inputError}</div>}

        <div className="run-tab__controls">
          <button
            className={`run-tab__run-btn${runStatus === 'running' ? ' run-tab__run-btn--loading' : ''}`}
            onClick={handleRun}
            disabled={runStatus === 'running' || nodes.length === 0}
          >
            {runStatus === 'running' ? '⏳ Running…' : '▶ Run Flow'}
          </button>
          {runStatus !== 'idle' && (
            <button className="btn btn--sm btn--ghost" onClick={clearRun}>Reset</button>
          )}
        </div>
        {nodes.length === 0 && (
          <div className="run-tab__hint">Add nodes to the canvas to run the flow.</div>
        )}
      </div>

      {/* ── Centre: execution trace ────────────────────────── */}
      <div className="run-tab__trace">
        <div className="run-tab__section-label">
          Execution trace
          {runStatus === 'done' && (
            <span className="run-tab__status-badge run-tab__status-badge--done">✓ Done</span>
          )}
          {runStatus === 'error' && (
            <span className="run-tab__status-badge run-tab__status-badge--error">✕ Error</span>
          )}
          {runStatus === 'running' && (
            <span className="run-tab__status-badge run-tab__status-badge--running">◌ Running</span>
          )}
        </div>

        <div className="trace-list">
          {runLog.length === 0 && runStatus === 'idle' && (
            <div className="trace-empty">
              <span className="trace-empty__icon">▷</span>
              Hit Run Flow to see the execution trace
            </div>
          )}
          {runLog.map((entry, i) => (
            <TraceEntry key={i} entry={entry} />
          ))}
          <div ref={logEndRef} />
        </div>
      </div>

    </div>
  )
}

function handleRunEvent(event, data, { setNodeStatus, appendRunLog, setRunStatus, setRunFinalState }) {
  switch (event) {
    case 'flow_start':
      appendRunLog({ type: 'flow_start', nodeCount: data.nodeCount })
      break
    case 'node_start':
      setNodeStatus(data.nodeId, 'running')
      appendRunLog({ type: 'node_start', nodeId: data.nodeId, nodeType: data.nodeType })
      break
    case 'node_done':
      setNodeStatus(data.nodeId, 'done')
      appendRunLog({ type: 'node_done', nodeId: data.nodeId, output: data.output, duration: data.duration })
      break
    case 'node_error':
      setNodeStatus(data.nodeId, 'error')
      appendRunLog({ type: 'node_error', nodeId: data.nodeId, error: data.error })
      break
    case 'node_skip':
      setNodeStatus(data.nodeId, 'skip')
      appendRunLog({ type: 'node_skip', nodeId: data.nodeId, reason: data.reason })
      break
    case 'flow_done':
      setRunStatus('done')
      setRunFinalState(data.state)
      appendRunLog({ type: 'flow_done', duration: data.duration })
      break
    case 'flow_error':
      setRunStatus('error')
      appendRunLog({ type: 'error', message: data.error })
      break
  }
}

// derive labels directly from the catalog so this stays in sync automatically
const NODE_LABEL = Object.fromEntries(
  Object.entries(NODE_TYPE_META).map(([type, meta]) => [type, meta.label])
)
const CAT_ICON  = { trigger:'⚡', llm:'✦', doc:'◫', data:'⬡', flow:'⊕', mcp:'⌘', memory:'◈', code:'⟨⟩' }
const CAT_COLOR = {
  trigger:'#10b981', llm:'#8b5cf6', doc:'#f59e0b', data:'#3b82f6',
  flow:'#ef4444', mcp:'#ec4899', memory:'#f97316', code:'#06b6d4'
}

function TraceEntry({ entry }) {
  const [expanded, setExpanded] = useState(false)

  // ── Flow-level events ────────────────────────────────────────
  if (entry.type === 'flow_start') {
    return (
      <div className="trace-row trace-row--flow">
        <div className="trace-row__dot trace-row__dot--flow">⬡</div>
        <span className="trace-row__label">Flow started</span>
        <span className="trace-row__meta">{entry.nodeCount} nodes</span>
      </div>
    )
  }
  if (entry.type === 'flow_done') {
    return (
      <div className="trace-row trace-row--flow trace-row--done">
        <div className="trace-row__dot trace-row__dot--done">✓</div>
        <span className="trace-row__label">Completed</span>
        <span className="trace-row__dur">{entry.duration}ms total</span>
      </div>
    )
  }
  if (entry.type === 'error') {
    return (
      <div className="trace-row trace-row--error">
        <div className="trace-row__dot trace-row__dot--error">✕</div>
        <span className="trace-row__label trace-row__label--error">{entry.message}</span>
      </div>
    )
  }

  // ── Node events ───────────────────────────────────────────────
  const cat   = entry.nodeType?.split('.')[0]
  const icon  = CAT_ICON[cat]  || '●'
  const color = CAT_COLOR[cat] || '#6b7280'
  const label = NODE_LABEL[entry.nodeType] || entry.nodeType || ''

  if (entry.type === 'node_start') {
    return (
      <div className="trace-node trace-node--running">
        <div className="trace-node__line" />
        <div className="trace-node__icon" style={{ '--nc': color }}>{icon}</div>
        <div className="trace-node__body">
          <span className="trace-node__id">{entry.nodeId}</span>
          <span className="trace-node__type">{label}</span>
        </div>
        <div className="trace-node__spinner" />
      </div>
    )
  }
  if (entry.type === 'node_done') {
    const hasOutput = entry.output && Object.keys(entry.output).length > 0
    return (
      <div
        className={`trace-node trace-node--done${expanded ? ' trace-node--expanded' : ''}`}
        onClick={() => hasOutput && setExpanded(v => !v)}
        style={{ cursor: hasOutput ? 'pointer' : 'default' }}
      >
        <div className="trace-node__line" />
        <div className="trace-node__icon" style={{ '--nc': color }}>{icon}</div>
        <div className="trace-node__body">
          <span className="trace-node__id">{entry.nodeId}</span>
          <span className="trace-node__type">{label}</span>
        </div>
        <div className="trace-node__right">
          {entry.duration > 0 && (
            <span className="trace-node__dur">{entry.duration}ms</span>
          )}
          <span className="trace-node__status">✓</span>
          {hasOutput && (
            <span className="trace-node__chevron">{expanded ? '▲' : '▼'}</span>
          )}
        </div>
        {expanded && hasOutput && (
          <pre className="trace-node__output">{JSON.stringify(entry.output, null, 2)}</pre>
        )}
      </div>
    )
  }
  if (entry.type === 'node_error') {
    return (
      <div className="trace-node trace-node--error">
        <div className="trace-node__line" />
        <div className="trace-node__icon" style={{ '--nc': '#ef4444' }}>{icon}</div>
        <div className="trace-node__body">
          <span className="trace-node__id">{entry.nodeId}</span>
          <span className="trace-node__err">{entry.error}</span>
        </div>
        <span className="trace-node__status trace-node__status--error">✕</span>
      </div>
    )
  }
  if (entry.type === 'node_skip') {
    return (
      <div className="trace-node trace-node--skip">
        <div className="trace-node__line trace-node__line--skip" />
        <div className="trace-node__icon trace-node__icon--skip">⊘</div>
        <div className="trace-node__body">
          <span className="trace-node__id">{entry.nodeId}</span>
          <span className="trace-node__type">skipped</span>
        </div>
      </div>
    )
  }
  return null
}

// ── JSON Tab ──────────────────────────────────────────────────────

function JsonTab() {
  const exportJson = useStore(s => s.exportJson)
  const loadFromJson = useStore(s => s.loadFromJson)
  const [copied, setCopied] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [editText, setEditText] = useState('')
  const [parseError, setParseError] = useState(null)

  const json = exportJson()
  const formatted = JSON.stringify(json, null, 2)

  const handleCopy = () => {
    navigator.clipboard.writeText(formatted)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleEditStart = () => {
    setEditText(formatted)
    setParseError(null)
    setEditMode(true)
  }

  const handleApply = () => {
    try {
      loadFromJson(editText)
      setEditMode(false)
      setParseError(null)
    } catch (err) {
      setParseError(err.message)
    }
  }

  return (
    <div className="tab-content">
      <div className="tab-content__toolbar">
        <span className="tab-content__info">{json.nodes?.length || 0} nodes · {json.edges?.length || 0} edges</span>
        <div className="tab-content__actions">
          {editMode ? (
            <>
              <button className="btn btn--sm btn--primary" onClick={handleApply}>Apply</button>
              <button className="btn btn--sm btn--ghost" onClick={() => { setEditMode(false); setParseError(null) }}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn btn--sm btn--ghost" onClick={handleEditStart}>Edit</button>
              <button className="btn btn--sm btn--ghost" onClick={handleCopy}>
                {copied ? '✓ Copied' : 'Copy'}
              </button>
            </>
          )}
        </div>
      </div>
      {parseError && <div className="tab-content__error">{parseError}</div>}
      {editMode ? (
        <textarea
          className="tab-content__editor"
          value={editText}
          onChange={e => setEditText(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <pre className="tab-content__pre">{formatted}</pre>
      )}
    </div>
  )
}

// ── Prompts Tab ───────────────────────────────────────────────────

function PromptsTab() {
  const promptTemplates = useStore(s => s.promptTemplates)
  const setPromptTemplates = useStore(s => s.setPromptTemplates)
  const [newKey, setNewKey] = useState('')

  const updateTemplate = (key, value) => {
    setPromptTemplates({ ...promptTemplates, [key]: value })
  }

  const removeTemplate = (key) => {
    const next = { ...promptTemplates }
    delete next[key]
    setPromptTemplates(next)
  }

  const addTemplate = () => {
    const k = newKey.trim()
    if (!k) return
    setPromptTemplates({ ...promptTemplates, [k]: '' })
    setNewKey('')
  }

  const keys = Object.keys(promptTemplates)

  return (
    <div className="tab-content">
      <div className="tab-content__toolbar">
        <span className="tab-content__info">{keys.length} template{keys.length !== 1 ? 's' : ''}</span>
        <div className="tab-content__add-row">
          <input
            className="tab-content__key-input"
            value={newKey}
            onChange={e => setNewKey(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addTemplate()}
            placeholder="tmpl_key_name"
            spellCheck={false}
          />
          <button className="btn btn--sm btn--primary" onClick={addTemplate}>+ Add</button>
        </div>
      </div>

      {keys.length === 0 && (
        <div className="tab-content__empty">
          No prompt templates yet. Add one above, then reference it in LLM node config as the template key.
        </div>
      )}

      <div className="prompts-list">
        {keys.map(key => (
          <div key={key} className="prompt-item">
            <div className="prompt-item__header">
              <code className="prompt-item__key">{key}</code>
              <button className="prompt-item__remove" onClick={() => removeTemplate(key)}>×</button>
            </div>
            <textarea
              className="prompt-item__body"
              value={promptTemplates[key] || ''}
              onChange={e => updateTemplate(key, e.target.value)}
              rows={6}
              spellCheck={false}
              placeholder="You are a ... Use {variable} for template substitution."
            />
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Scenarios Tab ─────────────────────────────────────────────────

function ScenariosTab() {
  const testScenarios = useStore(s => s.testScenarios)
  const setTestScenarios = useStore(s => s.setTestScenarios)
  const [newKey, setNewKey] = useState('')

  const keys = Object.keys(testScenarios)

  const addScenario = () => {
    const k = newKey.trim()
    if (!k) return
    setTestScenarios({ ...testScenarios, [k]: {} })
    setNewKey('')
  }

  const removeScenario = (key) => {
    const next = { ...testScenarios }
    delete next[key]
    setTestScenarios(next)
  }

  return (
    <div className="tab-content">
      <div className="tab-content__toolbar">
        <span className="tab-content__info">{keys.length} scenario{keys.length !== 1 ? 's' : ''}</span>
        <div className="tab-content__add-row">
          <input
            className="tab-content__key-input"
            value={newKey}
            onChange={e => setNewKey(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addScenario()}
            placeholder="scenario_name"
            spellCheck={false}
          />
          <button className="btn btn--sm btn--primary" onClick={addScenario}>+ Add</button>
        </div>
      </div>

      {keys.length === 0 && (
        <div className="tab-content__empty">
          No test scenarios. Add one above — each scenario provides the initial{' '}
          <code>state.input</code> for a test run.
        </div>
      )}

      <div className="prompts-list">
        {keys.map(key => (
          <ScenarioItem
            key={key}
            name={key}
            value={testScenarios[key]}
            onRemove={() => removeScenario(key)}
            onChange={val => setTestScenarios({ ...testScenarios, [key]: val })}
          />
        ))}
      </div>
    </div>
  )
}

function ScenarioItem({ name, value, onRemove, onChange }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2))
  const [error, setError] = useState(null)

  useEffect(() => { setText(JSON.stringify(value, null, 2)); setError(null) }, [JSON.stringify(value)])

  const handleChange = (e) => {
    setText(e.target.value)
    try {
      onChange(JSON.parse(e.target.value))
      setError(null)
    } catch {
      setError('Invalid JSON')
    }
  }

  return (
    <div className="prompt-item">
      <div className="prompt-item__header">
        <code className="prompt-item__key">{name}</code>
        {error && <span style={{ color: '#ef4444', fontSize: 11 }}>{error}</span>}
        <button className="prompt-item__remove" onClick={onRemove}>×</button>
      </div>
      <textarea
        className={`prompt-item__body${error ? ' prompt-item__body--error' : ''}`}
        value={text}
        onChange={handleChange}
        rows={5}
        spellCheck={false}
        placeholder='{"claim_id": "CLM_001", "patient_id": "PT_001"}'
      />
    </div>
  )
}

// ── Mock LLM Tab ──────────────────────────────────────────────────

function MockLLMTab() {
  const mockLLMResponses = useStore(s => s.mockLLMResponses)
  const setMockLLMResponses = useStore(s => s.setMockLLMResponses)
  const [newKey, setNewKey] = useState('')

  const keys = Object.keys(mockLLMResponses)

  const addScenario = () => {
    const k = newKey.trim()
    if (!k) return
    setMockLLMResponses({ ...mockLLMResponses, [k]: ['{"status": "ok"}'] })
    setNewKey('')
  }

  const removeScenario = (key) => {
    const next = { ...mockLLMResponses }
    delete next[key]
    setMockLLMResponses(next)
  }

  const updateResponse = (key, idx, val) => {
    const arr = [...(mockLLMResponses[key] || [])]
    arr[idx] = val
    setMockLLMResponses({ ...mockLLMResponses, [key]: arr })
  }

  const addResponse = (key) => {
    const arr = [...(mockLLMResponses[key] || []), '{"status": "ok"}']
    setMockLLMResponses({ ...mockLLMResponses, [key]: arr })
  }

  const removeResponse = (key, idx) => {
    const arr = (mockLLMResponses[key] || []).filter((_, i) => i !== idx)
    setMockLLMResponses({ ...mockLLMResponses, [key]: arr })
  }

  return (
    <div className="tab-content">
      <div className="tab-content__toolbar">
        <span className="tab-content__info">{keys.length} scenario{keys.length !== 1 ? 's' : ''}</span>
        <div className="tab-content__add-row">
          <input
            className="tab-content__key-input"
            value={newKey}
            onChange={e => setNewKey(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addScenario()}
            placeholder="scenario_name"
            spellCheck={false}
          />
          <button className="btn btn--sm btn--primary" onClick={addScenario}>+ Add</button>
        </div>
      </div>

      {keys.length === 0 && (
        <div className="tab-content__empty">
          No mock LLM responses. Add a scenario that matches a test scenario name. Each entry in the array is
          returned in order for sequential LLM nodes.
        </div>
      )}

      <div className="prompts-list">
        {keys.map(key => (
          <div key={key} className="prompt-item">
            <div className="prompt-item__header">
              <code className="prompt-item__key">{key}</code>
              <button className="prompt-item__remove" onClick={() => removeScenario(key)}>×</button>
            </div>
            {(mockLLMResponses[key] || []).map((resp, idx) => (
              <div key={idx} className="mock-response-row">
                <span className="mock-response-row__idx">#{idx + 1}</span>
                <textarea
                  className="prompt-item__body"
                  value={resp}
                  onChange={e => updateResponse(key, idx, e.target.value)}
                  rows={3}
                  spellCheck={false}
                />
                <button className="mock-response-row__remove" onClick={() => removeResponse(key, idx)}>×</button>
              </div>
            ))}
            <button className="btn btn--xs btn--ghost" style={{ marginTop: 4 }}
              onClick={() => addResponse(key)}>
              + Add response
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
