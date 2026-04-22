import React, { useState, useRef, useEffect, useCallback } from 'react'
import useStore from '../store.js'

// ── Streaming SSE fetch ──────────────────────────────────────────
async function streamChat({ messages, currentFlow, onText, onToolCall, onDone, onError }) {
  try {
    const res = await fetch('/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, currentFlow })
    })

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }))
      onError(err.error || 'Server error')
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
            if (currentEvent === 'text') onText(data.delta)
            else if (currentEvent === 'tool_call') onToolCall(data)
            else if (currentEvent === 'done') onDone()
            else if (currentEvent === 'error') onError(data.message)
          } catch { /* skip malformed */ }
        }
      }
    }
    onDone()
  } catch (err) {
    onError(err.message)
  }
}

// ── Tool call chip ───────────────────────────────────────────────
function ToolChip({ name, status }) {
  const labels = {
    load_full_flow: '⬡ Created flow',
    add_node: '◎ Added node',
    add_edge: '⟶ Added edge',
    update_node_config: '✎ Updated node',
    set_flow_metadata: '✦ Updated metadata'
  }
  return (
    <div className={`ai-tool-chip ai-tool-chip--${status}`}>
      {labels[name] || name}
    </div>
  )
}

// ── Message bubble ───────────────────────────────────────────────
function Message({ msg }) {
  if (msg.role === 'user') {
    return <div className="ai-msg ai-msg--user"><span>{msg.text}</span></div>
  }

  return (
    <div className="ai-msg ai-msg--assistant">
      {msg.toolCalls?.map((tc, i) => (
        <ToolChip key={i} name={tc.name} status="done" />
      ))}
      {msg.text && (
        <span className="ai-msg__text">{msg.text}</span>
      )}
      {msg.streaming && !msg.text && (
        <span className="ai-typing"><span /><span /><span /></span>
      )}
    </div>
  )
}

// ── Main component ───────────────────────────────────────────────
export default function AIChat() {
  const [open, setOpen]         = useState(false)
  const [input, setInput]       = useState('')
  const [messages, setMessages] = useState([])
  const [loading, setLoading]   = useState(false)
  const messagesEndRef           = useRef(null)
  const inputRef                 = useRef(null)

  const exportJson        = useStore(s => s.exportJson)
  const loadFromJson      = useStore(s => s.loadFromJson)
  const addNodeDirect     = useStore(s => s.addNodeDirect)
  const addEdgeDirect     = useStore(s => s.addEdgeDirect)
  const updateNodeConfig  = useStore(s => s.updateNodeConfig)
  const updateAgentMeta   = useStore(s => s.updateAgentMeta)
  const currentPage       = useStore(s => s.currentPage)
  const goToBuilder       = useStore(s => s.goToBuilder)

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Focus input when opened
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 150)
  }, [open])

  // ── Execute tool calls from Claude ──────────────────────────────
  const executeTool = useCallback((name, input) => {
    try {
      if (name === 'load_full_flow') {
        const json = {
          agent_id: input.agent_id,
          name: input.name,
          description: input.description || '',
          nodes: (input.nodes || []).map(n => ({
            id: n.id,
            type: n.type,
            config: n.config || {}
          })),
          edges: (input.edges || []).map(e => ({
            source: e.from,
            target: e.to,
            condition: e.condition
          }))
        }
        loadFromJson(json)
        // Always navigate to builder so the user sees the created flow
        goToBuilder()
      } else if (name === 'add_node') {
        addNodeDirect({ id: input.id, type: input.type, config: input.config || {} })
      } else if (name === 'add_edge') {
        addEdgeDirect({ from: input.from, to: input.to, condition: input.condition })
      } else if (name === 'update_node_config') {
        updateNodeConfig(input.id, input.config)
      } else if (name === 'set_flow_metadata') {
        if (input.agent_id)   updateAgentMeta('agentId', input.agent_id)
        if (input.name)       updateAgentMeta('agentName', input.name)
        if (input.description) updateAgentMeta('agentDescription', input.description)
      }
    } catch (err) {
      console.error('Tool execution error:', name, err)
    }
  }, [loadFromJson, goToBuilder, addNodeDirect, addEdgeDirect, updateNodeConfig, updateAgentMeta])

  // ── Send message ─────────────────────────────────────────────────
  const sendMessage = useCallback(async (text) => {
    if (!text.trim() || loading) return

    const userMsg = { role: 'user', text: text.trim() }
    const assistantMsg = { role: 'assistant', text: '', toolCalls: [], streaming: true }

    setMessages(prev => [...prev, userMsg, assistantMsg])
    setInput('')
    setLoading(true)

    // Build conversation history for the API
    const history = [...messages, userMsg].map(m => ({
      role: m.role,
      content: m.text
    }))

    // Current flow context (only send if on builder page to save tokens)
    const currentFlow = currentPage === 'builder' ? exportJson() : null

    let toolCallsAccumulated = []

    await streamChat({
      messages: history,
      currentFlow,
      onText: (delta) => {
        setMessages(prev => {
          const updated = [...prev]
          const last = { ...updated[updated.length - 1] }
          last.text = (last.text || '') + delta
          last.streaming = true
          updated[updated.length - 1] = last
          return updated
        })
      },
      onToolCall: (tc) => {
        toolCallsAccumulated.push(tc)
        executeTool(tc.name, tc.input)
        setMessages(prev => {
          const updated = [...prev]
          const last = { ...updated[updated.length - 1] }
          last.toolCalls = [...(last.toolCalls || []), tc]
          updated[updated.length - 1] = last
          return updated
        })
      },
      onDone: () => {
        setMessages(prev => {
          const updated = [...prev]
          const last = { ...updated[updated.length - 1] }
          last.streaming = false
          updated[updated.length - 1] = last
          return updated
        })
        setLoading(false)
      },
      onError: (msg) => {
        setMessages(prev => {
          const updated = [...prev]
          const last = { ...updated[updated.length - 1] }
          last.text = `Error: ${msg}`
          last.streaming = false
          last.error = true
          updated[updated.length - 1] = last
          return updated
        })
        setLoading(false)
      }
    })
  }, [messages, loading, currentPage, exportJson, executeTool])

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage(input)
    }
  }

  const clearChat = () => setMessages([])

  return (
    <>
      {/* ── Panel ──────────────────────────────────────────────── */}
      {open && (
        <div className="ai-panel">
          <div className="ai-panel__header">
            <div className="ai-panel__header-left">
              <div className="ai-panel__avatar">✦</div>
              <div>
                <div className="ai-panel__title">AI Flow Builder</div>
                <div className="ai-panel__subtitle">Powered by Claude</div>
              </div>
            </div>
            <div className="ai-panel__header-right">
              {messages.length > 0 && (
                <button className="ai-panel__clear" onClick={clearChat} title="Clear chat">
                  ↺
                </button>
              )}
              <button className="ai-panel__close" onClick={() => setOpen(false)} title="Close">
                ×
              </button>
            </div>
          </div>

          <div className="ai-panel__messages">
            {messages.length === 0 && (
              <div className="ai-welcome">
                <div className="ai-welcome__icon">✦</div>
                <div className="ai-welcome__title">How can I help you build?</div>
                <div className="ai-welcome__tips">
                  {[
                    'Create a RAG pipeline with Bedrock',
                    'Add a Slack notification node',
                    'Build a document processing flow'
                  ].map(tip => (
                    <button
                      key={tip}
                      className="ai-welcome__tip"
                      onClick={() => sendMessage(tip)}
                    >
                      {tip}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((msg, i) => <Message key={i} msg={msg} />)}
            <div ref={messagesEndRef} />
          </div>

          <div className="ai-panel__footer">
            <textarea
              ref={inputRef}
              className="ai-panel__input"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Describe what you want to build…"
              rows={1}
              disabled={loading}
            />
            <button
              className={`ai-panel__send${loading ? ' ai-panel__send--loading' : ''}`}
              onClick={() => sendMessage(input)}
              disabled={loading || !input.trim()}
            >
              {loading ? '…' : '↑'}
            </button>
          </div>
        </div>
      )}

      {/* ── Trigger button ─────────────────────────────────────── */}
      <button
        className={`ai-fab${open ? ' ai-fab--open' : ''}`}
        onClick={() => setOpen(v => !v)}
        title="AI Flow Builder"
      >
        <span className="ai-fab__icon">{open ? '×' : '✦'}</span>
        {!open && messages.length > 0 && (
          <span className="ai-fab__badge">{messages.filter(m => m.role === 'assistant').length}</span>
        )}
      </button>
    </>
  )
}
