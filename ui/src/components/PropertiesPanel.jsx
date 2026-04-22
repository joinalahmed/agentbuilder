import React, { useState, useEffect } from 'react'
import useStore from '../store.js'
import { NODE_TYPE_META, CONFIG_FIELDS } from '../constants.js'
import { getByPath, setByPath, deepClone } from '../utils.js'

export default function PropertiesPanel() {
  const selectedNodeId = useStore(s => s.selectedNodeId)
  const nodes = useStore(s => s.nodes)
  const edges = useStore(s => s.edges)
  const updateNodeConfig = useStore(s => s.updateNodeConfig)
  const updateNodeId = useStore(s => s.updateNodeId)
  const deleteNode = useStore(s => s.deleteNode)
  const updateEdgeLabel = useStore(s => s.updateEdgeLabel)

  const node = nodes.find(n => n.id === selectedNodeId)

  if (!node) return null

  return (
    <div className="props-panel">
      <NodeConfig
        node={node}
        edges={edges}
        updateNodeConfig={updateNodeConfig}
        updateNodeId={updateNodeId}
        deleteNode={deleteNode}
        updateEdgeLabel={updateEdgeLabel}
      />
    </div>
  )
}

function NodeConfig({ node, edges, updateNodeConfig, updateNodeId, deleteNode, updateEdgeLabel }) {
  const meta = NODE_TYPE_META[node.data.nodeType] || { label: node.data.nodeType, icon: '📦', color: '#6b7280' }
  const fields = CONFIG_FIELDS[node.data.nodeType] || []

  const [localId, setLocalId] = useState(node.id)
  const [config, setConfig] = useState(() => deepClone(node.data.config || {}))

  useEffect(() => {
    setLocalId(node.id)
    setConfig(deepClone(node.data.config || {}))
  }, [node.id, node.data.nodeType])

  const handleIdBlur = () => {
    if (localId !== node.id && localId.trim()) updateNodeId(node.id, localId.trim())
  }

  const updateField = (path, value) => {
    const next = setByPath(config, path, value)
    setConfig(next)
    updateNodeConfig(node.id, next)
  }

  const outgoingEdges = edges.filter(e => e.source === node.id)

  return (
    <>
      {/* Panel header */}
      <div className="props-header">
        <div className="props-header__icon-box" style={{ '--icon-color': meta.color }}>
          <span>{meta.icon}</span>
        </div>
        <div className="props-header__text">
          <div className="props-header__type" style={{ color: meta.color }}>{meta.label}</div>
          <div className="props-header__cat">{meta.categoryLabel}</div>
        </div>
        <button className="props-header__del" onClick={() => deleteNode(node.id)} title="Delete node">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M2 2L12 12M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
          </svg>
        </button>
      </div>

      {/* Scrollable body */}
      <div className="props-body">
        {/* Node ID */}
        <Field label="Node ID">
          <input
            className="pf-input"
            value={localId}
            onChange={e => setLocalId(e.target.value)}
            onBlur={handleIdBlur}
            spellCheck={false}
          />
        </Field>

        {/* Trigger info */}
        {fields.length === 0 && node.data.nodeType === 'trigger.http' && (
          <div className="props-info">
            This is the entry node. The HTTP request body lands in <code>state.input</code>.
          </div>
        )}

        {/* Config fields */}
        {fields.map(field => (
          <ConfigField
            key={field.key}
            field={field}
            value={getByPath(config, field.key)}
            onChange={updateField}
          />
        ))}

        {/* Outgoing edge labels */}
        {outgoingEdges.length > 0 && (
          <div className="props-section">
            <div className="props-section__title">Outgoing edges</div>
            {outgoingEdges.map(edge => (
              <div key={edge.id} className="props-edge-row">
                <span className="props-edge-arrow">→</span>
                <code className="props-edge-target">{edge.target}</code>
                <input
                  className="pf-input pf-input--sm"
                  value={edge.label || ''}
                  onChange={e => updateEdgeLabel(edge.id, e.target.value)}
                  placeholder="condition label"
                  spellCheck={false}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}

/* ── Field wrapper ──────────────────────────────────────────────── */
function Field({ label, children, error }) {
  return (
    <div className="pf">
      <label className="pf-label">
        {label}
        {error && <span className="pf-error"> — {error}</span>}
      </label>
      {children}
    </div>
  )
}

/* ── Field renderers ─────────────────────────────────────────────  */
function ConfigField({ field, value, onChange }) {
  switch (field.type) {
    case 'text':
      return (
        <Field label={field.label}>
          <input
            className="pf-input"
            value={value || ''}
            onChange={e => onChange(field.key, e.target.value)}
            placeholder={field.placeholder || ''}
            spellCheck={false}
          />
        </Field>
      )
    case 'number':
      return (
        <Field label={field.label}>
          <input
            className="pf-input pf-input--sm"
            type="number"
            value={value || ''}
            onChange={e => onChange(field.key, e.target.value ? Number(e.target.value) : '')}
            placeholder={field.placeholder || ''}
          />
        </Field>
      )
    case 'tags':    return <TagsField    field={field} value={value} onChange={onChange} />
    case 'kvmap':   return <KVMapField   field={field} value={value} onChange={onChange} />
    case 'json':    return <JsonField    field={field} value={value} onChange={onChange} />
    case 'conditions': return <ConditionsField field={field} value={value} onChange={onChange} />
    default: return null
  }
}

function TagsField({ field, value, onChange }) {
  const tags = Array.isArray(value) ? value : []
  const [input, setInput] = useState('')
  const add = () => {
    const t = input.trim()
    if (t && !tags.includes(t)) { onChange(field.key, [...tags, t]); setInput('') }
  }
  return (
    <Field label={field.label}>
      <div className="pf-tags">
        {tags.map(t => (
          <span key={t} className="pf-tag">
            {t}
            <button onClick={() => onChange(field.key, tags.filter(x => x !== t))}>×</button>
          </span>
        ))}
        <input
          className="pf-tags__input"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => (e.key === 'Enter' || e.key === ',') && (e.preventDefault(), add())}
          placeholder={field.placeholder || 'Add, press Enter'}
        />
      </div>
    </Field>
  )
}

function KVMapField({ field, value, onChange }) {
  const map = value && typeof value === 'object' ? value : {}
  const entries = Object.entries(map)

  const updateKey = (old, nk) => {
    const next = {}
    Object.entries(map).forEach(([k, v]) => { next[k === old ? nk : k] = v })
    onChange(field.key, next)
  }
  const updateVal = (k, v) => onChange(field.key, { ...map, [k]: v })
  const remove = (k) => { const n = { ...map }; delete n[k]; onChange(field.key, n) }
  const add = () => {
    let name = 'key'; let i = 1
    while (map[name]) name = `key${i++}`
    onChange(field.key, { ...map, [name]: '' })
  }

  return (
    <Field label={field.label}>
      <div className="pf-kv">
        {entries.map(([k, v]) => (
          <div key={k} className="pf-kv__row">
            <input className="pf-kv__key" value={k} onChange={e => updateKey(k, e.target.value)} placeholder="key" spellCheck={false} />
            <input className="pf-kv__val" value={v || ''} onChange={e => updateVal(k, e.target.value)} placeholder="{{state.x}}" spellCheck={false} />
            <button className="pf-kv__rm" onClick={() => remove(k)}>×</button>
          </div>
        ))}
        <button className="pf-add-btn" onClick={add}>+ Add entry</button>
      </div>
    </Field>
  )
}

function JsonField({ field, value, onChange }) {
  const [text, setText] = useState(() =>
    value != null ? JSON.stringify(value, null, 2) : ''
  )
  const [error, setError] = useState(null)

  useEffect(() => {
    setText(value != null ? JSON.stringify(value, null, 2) : '')
    setError(null)
  }, [JSON.stringify(value)])

  const handleChange = (e) => {
    const raw = e.target.value
    setText(raw)
    if (!raw.trim()) { setError(null); onChange(field.key, undefined); return }
    try { onChange(field.key, JSON.parse(raw)); setError(null) }
    catch { setError('Invalid JSON') }
  }

  return (
    <Field label={field.label} error={error}>
      <textarea
        className={`pf-textarea${error ? ' pf-textarea--err' : ''}`}
        value={text}
        onChange={handleChange}
        rows={5}
        spellCheck={false}
        placeholder='{"key": "value"}'
      />
    </Field>
  )
}

function ConditionsField({ field, value, onChange }) {
  const conditions = Array.isArray(value) ? value : []
  const update = (i, k, v) => onChange(field.key, conditions.map((c, j) => j === i ? { ...c, [k]: v } : c))
  const add = () => onChange(field.key, [...conditions, { if: "status == 'value'", goto: 'node_id' }])
  const remove = (i) => onChange(field.key, conditions.filter((_, j) => j !== i))

  return (
    <Field label={field.label}>
      <div className="pf-conds">
        {conditions.map((c, i) => (
          <div key={i} className="pf-cond-row">
            <span className="pf-cond-if">if</span>
            <input className="pf-cond-expr" value={c.if || ''} onChange={e => update(i, 'if', e.target.value)} placeholder="status == 'x'" spellCheck={false} />
            <span className="pf-cond-arr">→</span>
            <input className="pf-cond-goto" value={c.goto || ''} onChange={e => update(i, 'goto', e.target.value)} placeholder="node_id" spellCheck={false} />
            <button className="pf-cond-rm" onClick={() => remove(i)}>×</button>
          </div>
        ))}
        <button className="pf-add-btn" onClick={add}>+ Add condition</button>
      </div>
    </Field>
  )
}
