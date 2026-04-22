import React, { memo } from 'react'
import { Handle, Position } from 'reactflow'
import { NODE_TYPE_META } from '../constants.js'
import useStore from '../store.js'

const AgentNode = memo(({ id, data, selected }) => {
  const meta = NODE_TYPE_META[data.nodeType] || {
    label: data.nodeType,
    icon: '📦',
    color: '#6b7280',
    categoryLabel: 'Unknown'
  }

  const runStatus   = useStore(s => s.nodeStatuses[id])
  const subtitle    = getSubtitle(data.nodeType, data.config)
  const isRouter    = data.nodeType === 'flow.router'
  const isTrigger   = data.nodeType?.startsWith('trigger.')

  return (
    <div className={`anode${selected ? ' anode--selected' : ''}${isTrigger ? ' anode--trigger' : ''}${runStatus ? ` anode--run-${runStatus}` : ''}`}>
      {runStatus === 'running' && <div className="anode__run-ring" />}
      <Handle
        type="target"
        position={Position.Top}
        className="anode__handle anode__handle--top"
        isConnectable={!isTrigger}
      />

      <div className="anode__icon-col">
        <div className="anode__icon-box" style={{ '--icon-color': meta.color }}>
          <span className="anode__icon">{meta.icon}</span>
        </div>
        {isRouter && <div className="anode__router-badge">router</div>}
      </div>

      <div className="anode__content">
        <div className="anode__name">{data.label}</div>
        <div className="anode__type">{meta.label}</div>
        {subtitle && <div className="anode__sub">{subtitle}</div>}
      </div>

      <div className="anode__actions">
        {runStatus === 'done'    && <span className="anode__run-icon anode__run-icon--done">✓</span>}
        {runStatus === 'error'   && <span className="anode__run-icon anode__run-icon--error">✕</span>}
        {runStatus === 'skip'    && <span className="anode__run-icon anode__run-icon--skip">⊘</span>}
        {runStatus === 'running' && <span className="anode__run-icon anode__run-icon--running">…</span>}
        {!runStatus && <div className="anode__status-dot" />}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="anode__handle anode__handle--bottom"
      />
    </div>
  )
})

function getSubtitle(nodeType, config) {
  if (!config) return null
  switch (nodeType) {
    case 'data.rest_api':    return config.service || null
    case 'data.db_write':
    case 'data.db_read':     return config.table || null
    case 'llm.bedrock':      return config.model_id ? config.model_id.split('/').pop()?.slice(0, 26) : config.prompt_template || null
    case 'llm.openai':       return config.model || null
    case 'flow.router':      return config.branch_on ? String(config.branch_on).slice(0, 26) : null
    case 'flow.loop':        return config.max_iterations ? `${config.max_iterations} iterations` : null
    case 'flow.sub_agent':   return config.agent_id || null
    case 'mcp.slack':
    case 'mcp.notion':
    case 'mcp.github':       return config.tool || null
    case 'memory.vector_write':
    case 'memory.vector_read': return config.collection || null
    default:                 return null
  }
}

AgentNode.displayName = 'AgentNode'
export default AgentNode
