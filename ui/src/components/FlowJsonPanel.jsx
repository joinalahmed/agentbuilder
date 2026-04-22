import React, { useState, useEffect, useCallback } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { linter } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import useStore from '../store.js'
import { flowToAgentJson } from '../utils.js'

// ── CodeMirror theme ──────────────────────────────────────────────
const appTheme = EditorView.theme({
  '&': {
    fontSize: '11.5px',
    fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
    background: 'transparent',
    height: '100%',
  },
  '.cm-scroller': { overflow: 'auto', lineHeight: '1.7' },
  '.cm-content': { padding: '10px 12px', caretColor: '#a5b4fc' },
  '.cm-gutters': {
    background: 'transparent',
    border: 'none',
    color: 'rgba(255,255,255,0.15)',
    minWidth: '32px',
  },
  '.cm-activeLineGutter': { background: 'rgba(99,102,241,0.07)' },
  '.cm-activeLine':       { background: 'rgba(99,102,241,0.04)' },
  '.cm-selectionBackground': { background: 'rgba(99,102,241,0.22) !important' },
  '.cm-cursor': { borderLeftColor: '#a5b4fc' },
  '.cm-foldGutter': { width: '14px' },
  '.cm-tooltip': {
    background: '#1c1c26',
    border: '1px solid rgba(255,255,255,0.11)',
    borderRadius: '6px',
    color: 'rgba(255,255,255,0.8)',
    fontSize: '11px',
  },
  '.cm-property':    { color: '#a5b4fc' },
  '.cm-string':      { color: '#86efac' },
  '.cm-number':      { color: '#fbbf24' },
  '.cm-atom':        { color: '#f472b6' },
  '.cm-punctuation': { color: 'rgba(255,255,255,0.3)' },
  '.cm-lintRange-error':   { backgroundImage: 'none', borderBottom: '2px solid #ef4444' },
  '.cm-lintRange-warning': { backgroundImage: 'none', borderBottom: '2px solid #f59e0b' },
  '&.cm-editor': { height: '100%' },
}, { dark: true })

// Larger font for the edit modal
const modalTheme = EditorView.theme({
  '&': {
    fontSize: '12.5px',
    fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
    background: 'transparent',
    height: '100%',
  },
  '.cm-scroller': { overflow: 'auto', lineHeight: '1.75' },
  '.cm-content': { padding: '20px 24px', caretColor: '#a5b4fc' },
  '.cm-gutters': {
    background: 'rgba(0,0,0,0.2)',
    border: 'none',
    color: 'rgba(255,255,255,0.18)',
    minWidth: '44px',
  },
  '.cm-activeLineGutter': { background: 'rgba(99,102,241,0.08)' },
  '.cm-activeLine':       { background: 'rgba(99,102,241,0.05)' },
  '.cm-selectionBackground': { background: 'rgba(99,102,241,0.25) !important' },
  '.cm-cursor': { borderLeftColor: '#a5b4fc' },
  '.cm-foldGutter': { width: '16px' },
  '.cm-tooltip': {
    background: '#1c1c26',
    border: '1px solid rgba(255,255,255,0.11)',
    borderRadius: '6px',
    color: 'rgba(255,255,255,0.8)',
    fontSize: '11.5px',
  },
  '.cm-property':    { color: '#a5b4fc' },
  '.cm-string':      { color: '#86efac' },
  '.cm-number':      { color: '#fbbf24' },
  '.cm-atom':        { color: '#f472b6' },
  '.cm-punctuation': { color: 'rgba(255,255,255,0.35)' },
  '.cm-lintRange-error':   { backgroundImage: 'none', borderBottom: '2px solid #ef4444' },
  '.cm-lintRange-warning': { backgroundImage: 'none', borderBottom: '2px solid #f59e0b' },
  '&.cm-editor': { height: '100%' },
}, { dark: true })

const viewExtensions = [json(), appTheme]
const editExtensions = [json(), linter(jsonParseLinter()), modalTheme]

export default function FlowJsonPanel() {
  const nodes            = useStore(s => s.nodes)
  const edges            = useStore(s => s.edges)
  const agentId          = useStore(s => s.agentId)
  const agentName        = useStore(s => s.agentName)
  const agentDescription = useStore(s => s.agentDescription)
  const promptTemplates  = useStore(s => s.promptTemplates)
  const testScenarios    = useStore(s => s.testScenarios)
  const mockLLMResponses = useStore(s => s.mockLLMResponses)
  const loadFromJson     = useStore(s => s.loadFromJson)

  const [panelOpen, setPanelOpen] = useState(false)
  const [editOpen,  setEditOpen]  = useState(false)
  const [copied,    setCopied]    = useState(false)
  const [editText,  setEditText]  = useState('')
  const [parseError, setParseError] = useState(null)
  const [hasError,   setHasError]   = useState(false)

  const flow      = flowToAgentJson(
    nodes, edges,
    { agentId, agentName, agentDescription },
    promptTemplates, testScenarios, mockLLMResponses
  )
  const formatted = JSON.stringify(flow, null, 2)

  // Escape closes the edit modal first, then the panel
  useEffect(() => {
    const handler = (e) => {
      if (e.key !== 'Escape') return
      if (editOpen) { closeEditModal(); return }
      if (panelOpen) setPanelOpen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [editOpen, panelOpen])

  const closeEditModal = () => {
    setEditOpen(false)
    setParseError(null)
    setHasError(false)
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(formatted)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const handleEditOpen = () => {
    setEditText(formatted)
    setParseError(null)
    setHasError(false)
    setEditOpen(true)
  }

  const handleEditorChange = useCallback((value) => {
    setEditText(value)
    try { JSON.parse(value); setHasError(false); setParseError(null) }
    catch { setHasError(true) }
  }, [])

  const handleApply = () => {
    try {
      loadFromJson(editText)
      closeEditModal()
    } catch (err) {
      setParseError(err.message)
    }
  }

  return (
    <>
      {/* ── Right-edge sliding panel ─────────────────────────────── */}
      <div className={`flow-json-panel${panelOpen ? ' flow-json-panel--open' : ''}`}>

        {/* Toggle strip */}
        <button
          className="flow-json-panel__toggle"
          onClick={() => { setPanelOpen(v => !v) }}
          title={panelOpen ? 'Hide flow JSON' : 'View flow JSON'}
        >
          <span className="flow-json-panel__toggle-icon">{'{}'}</span>
          <span className="flow-json-panel__toggle-label">Flow JSON</span>
          <span className="flow-json-panel__toggle-arrow">{panelOpen ? '›' : '‹'}</span>
        </button>

        {panelOpen && (
          <div className="flow-json-panel__body">
            <div className="flow-json-panel__toolbar">
              <span className="flow-json-panel__meta">
                {nodes.length} nodes · {edges.length} edges
              </span>
              <div className="flow-json-panel__actions">
                <button className="btn btn--xs btn--ghost" onClick={handleEditOpen}>Edit</button>
                <button className="btn btn--xs btn--ghost" onClick={handleCopy}>
                  {copied ? '✓' : 'Copy'}
                </button>
              </div>
            </div>
            <div className="flow-json-panel__viewer">
              <CodeMirror
                value={formatted}
                extensions={viewExtensions}
                readOnly
                className="flow-json-panel__codemirror"
                basicSetup={{
                  lineNumbers: true,
                  foldGutter: true,
                  highlightActiveLine: false,
                  autocompletion: false,
                  searchKeymap: false,
                  bracketMatching: true,
                  syntaxHighlighting: true,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ── Full-screen edit modal ───────────────────────────────── */}
      {editOpen && (
        <div className="flow-json-modal" onClick={closeEditModal}>
          <div className="flow-json-modal__panel" onClick={e => e.stopPropagation()}>

            <div className="flow-json-modal__header">
              <div className="flow-json-modal__title">
                <span className="flow-json-modal__title-icon">{'{}'}</span>
                Edit Flow JSON
              </div>
              <span className="flow-json-modal__meta">
                {nodes.length} nodes · {edges.length} edges
              </span>
              <div className="flow-json-modal__actions">
                <button
                  className={`flow-json-modal__btn flow-json-modal__btn--primary${hasError ? ' flow-json-modal__btn--disabled' : ''}`}
                  onClick={handleApply}
                  disabled={hasError}
                  title={hasError ? 'Fix JSON errors before applying' : 'Apply changes to the flow'}
                >
                  Apply changes
                </button>
                <button className="flow-json-modal__btn" onClick={closeEditModal}>
                  Cancel
                </button>
              </div>

              {/* Live validity badge */}
              <div className={`flow-json-modal__validity${hasError ? ' flow-json-modal__validity--error' : ' flow-json-modal__validity--ok'}`}>
                {hasError ? (
                  <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><circle cx="5.5" cy="5.5" r="4.5" stroke="currentColor" strokeWidth="1.4"/><path d="M5.5 3.5v2.5M5.5 7.5v.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg> Invalid</>
                ) : (
                  <><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><circle cx="5.5" cy="5.5" r="4.5" stroke="currentColor" strokeWidth="1.4"/><path d="M3.5 5.5l1.5 1.5 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg> Valid</>
                )}
              </div>

              <button className="flow-json-modal__close" onClick={closeEditModal} title="Close (Esc)">
                <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                  <path d="M2 2l11 11M13 2L2 13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                </svg>
              </button>
            </div>

            {parseError && (
              <div className="flow-json-modal__error">
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                  <circle cx="6.5" cy="6.5" r="5.5" stroke="currentColor" strokeWidth="1.4"/>
                  <path d="M6.5 4v3M6.5 9v.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
                </svg>
                {parseError}
              </div>
            )}

            <div className="flow-json-modal__body">
              <CodeMirror
                value={editText}
                extensions={editExtensions}
                onChange={handleEditorChange}
                className="flow-json-modal__codemirror"
                autoFocus
                basicSetup={{
                  lineNumbers: true,
                  foldGutter: true,
                  highlightActiveLine: true,
                  autocompletion: false,
                  searchKeymap: false,
                  bracketMatching: true,
                  indentOnInput: true,
                  syntaxHighlighting: true,
                }}
              />
            </div>

          </div>
        </div>
      )}
    </>
  )
}
