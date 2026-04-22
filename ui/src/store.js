import { create } from 'zustand'
import { applyNodeChanges, applyEdgeChanges } from 'reactflow'
import { agentJsonToFlow, flowToAgentJson, getLayoutedElements, deepClone } from './utils.js'
import { EMPTY_AGENT } from './constants.js'

// ── API helpers ──────────────────────────────────────────────────
function makeFlowRecord(json, existing = null) {
  return {
    flow_id:        json.agent_id || `ag_${Math.random().toString(36).slice(2, 8)}`,
    // keep legacy 'id' alias so LibraryPage doesn't need changes
    id:             json.agent_id || `ag_${Math.random().toString(36).slice(2, 8)}`,
    name:           json.name || 'Untitled Flow',
    description:    json.description || '',
    nodeCount:      (json.nodes || []).length,
    edgeCount:      (json.edges || []).length,
    nodeCategories: [...new Set((json.nodes || []).map(n => n.type?.split('.')[0]).filter(Boolean))],
    nodeTypes:      [...new Set((json.nodes || []).map(n => n.type).filter(Boolean))],
    json:           deepClone(json),
    updatedAt:      new Date().toISOString(),
    createdAt:      existing?.createdAt || new Date().toISOString()
  }
}

async function apiSaveFlow(record) {
  try {
    await fetch('/api/library', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record)
    })
  } catch (err) {
    console.warn('[store] library save failed:', err.message)
  }
}

async function apiDeleteFlow(flowId) {
  try {
    await fetch(`/api/library/${flowId}`, { method: 'DELETE' })
  } catch (err) {
    console.warn('[store] library delete failed:', err.message)
  }
}

// ── Store ────────────────────────────────────────────────────────
const useStore = create((set, get) => ({
  // ── Page routing ────────────────────────────────────────────────
  currentPage: 'library',   // 'library' | 'builder' | 'tester'

  goToLibrary: () => set({ currentPage: 'library', selectedNodeId: null }),
  goToBuilder: () => set({ currentPage: 'builder' }),
  goToTester:  () => set({ currentPage: 'tester' }),

  // ── Flow library ─────────────────────────────────────────────────
  flows:        [],
  flowsLoading: true,
  flowsError:   null,

  fetchFlows: async () => {
    set({ flowsLoading: true, flowsError: null })
    try {
      const res   = await fetch('/api/library')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data  = await res.json()
      // normalise: ensure each record has both id and flow_id
      const flows = data.map(r => ({ ...r, id: r.flow_id ?? r.id }))
      set({ flows, flowsLoading: false })
    } catch (err) {
      set({ flowsError: err.message, flowsLoading: false })
    }
  },

  // ── Observability ─────────────────────────────────────────────────
  observability:        null,
  observabilityLoading: false,
  observabilityError:   null,

  fetchObservability: async () => {
    set({ observabilityLoading: true, observabilityError: null })
    try {
      const res  = await fetch('/api/observability')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      set({ observability: data, observabilityLoading: false })
    } catch (err) {
      set({ observabilityError: err.message, observabilityLoading: false })
    }
  },

  saveCurrentFlow: async () => {
    const s = get()
    const json     = s.exportJson()
    const existing = s.flows.find(f => f.id === json.agent_id)
    const record   = makeFlowRecord(json, existing)

    // Optimistic update
    const newFlows = existing
      ? s.flows.map(f => f.id === record.id ? record : f)
      : [...s.flows, record]
    set({ flows: newFlows, currentPage: 'library' })

    // Persist to DocumentDB
    await apiSaveFlow(record)
  },

  openFlow: (flowId) => {
    const flow = get().flows.find(f => f.id === flowId)
    if (!flow) return
    get().loadFromJson(flow.json)
    set({ currentPage: 'builder' })
  },

  duplicateFlow: async (flowId) => {
    const s    = get()
    const flow = s.flows.find(f => f.id === flowId)
    if (!flow) return
    const cloned       = deepClone(flow.json)
    cloned.agent_id    = `${cloned.agent_id}_copy_${Date.now().toString(36)}`
    cloned.name        = `${cloned.name} (copy)`
    const record       = makeFlowRecord(cloned)
    const newFlows     = [...s.flows, record]
    set({ flows: newFlows })
    await apiSaveFlow(record)
  },

  deleteFlow: async (flowId) => {
    set({ flows: get().flows.filter(f => f.id !== flowId) })
    await apiDeleteFlow(flowId)
  },

  newFlow: () => {
    get().resetToNew()
    set({ currentPage: 'builder' })
  },

  importFlow: async (jsonString) => {
    try {
      const json     = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString
      const s        = get()
      const existing = s.flows.find(f => f.id === json.agent_id)
      const record   = makeFlowRecord(json, existing)
      const newFlows = existing
        ? s.flows.map(f => f.id === record.id ? record : f)
        : [...s.flows, record]
      set({ flows: newFlows })
      await apiSaveFlow(record)
      return record
    } catch (err) {
      throw new Error(`Invalid JSON: ${err.message}`)
    }
  },

  // ── Agent metadata ───────────────────────────────────────────────
  agentId:          `ag_${Math.random().toString(36).slice(2, 8)}`,
  agentName:        EMPTY_AGENT.name,
  agentDescription: EMPTY_AGENT.description,

  updateAgentMeta: (field, value) => set({ [field]: value }),

  // ── ReactFlow state ──────────────────────────────────────────────
  nodes: [],
  edges: [],

  onNodesChange: (changes) =>
    set(state => ({ nodes: applyNodeChanges(changes, state.nodes) })),
  onEdgesChange: (changes) =>
    set(state => ({ edges: applyEdgeChanges(changes, state.edges) })),
  onConnect: (connection) =>
    set(state => ({
      edges: [
        ...state.edges,
        {
          ...connection,
          id: `e-${connection.source}-${connection.target}-${Date.now()}`,
          type: 'custom'
        }
      ]
    })),

  // ── Node management ──────────────────────────────────────────────
  addNode: (nodeType, position) => {
    const { nodes } = get()
    const existingIds = new Set(nodes.map(n => n.id))
    const prefix = nodeType.replace(/\./g, '_')
    const short = prefix.split('_').slice(1).join('_') || prefix
    let i = 1
    while (existingIds.has(`n${i}_${short}`)) i++
    const id = `n${i}_${short}`

    set(state => ({
      nodes: [...state.nodes, {
        id, type: 'agentNode', position,
        data: { nodeType, label: id, config: {} }
      }],
      selectedNodeId: id
    }))
  },

  updateNodeConfig: (nodeId, config) =>
    set(state => ({
      nodes: state.nodes.map(n =>
        n.id === nodeId ? { ...n, data: { ...n.data, config } } : n
      )
    })),

  updateNodeId: (oldId, newId) => {
    if (!newId || newId === oldId) return
    set(state => ({
      nodes: state.nodes.map(n =>
        n.id === oldId ? { ...n, id: newId, data: { ...n.data, label: newId } } : n
      ),
      edges: state.edges.map(e => ({
        ...e,
        source: e.source === oldId ? newId : e.source,
        target: e.target === oldId ? newId : e.target
      })),
      selectedNodeId: state.selectedNodeId === oldId ? newId : state.selectedNodeId
    }))
  },

  deleteNode: (nodeId) =>
    set(state => ({
      nodes: state.nodes.filter(n => n.id !== nodeId),
      edges: state.edges.filter(e => e.source !== nodeId && e.target !== nodeId),
      selectedNodeId: state.selectedNodeId === nodeId ? null : state.selectedNodeId
    })),

  // Direct add (used by AI tool executor — bypasses position auto-calc)
  addNodeDirect: ({ id, type, config }) =>
    set(state => {
      if (state.nodes.find(n => n.id === id)) return state // skip dupes
      // Spread nodes in a rough grid
      const x = 100 + (state.nodes.length % 4) * 260
      const y = 100 + Math.floor(state.nodes.length / 4) * 130
      return {
        nodes: [...state.nodes, {
          id, type: 'agentNode', position: { x, y },
          data: { nodeType: type, label: id, config: config || {} }
        }]
      }
    }),

  addEdgeDirect: ({ from, to, condition }) =>
    set(state => {
      const id = `e-${from}-${to}-${Date.now()}`
      const hasLabel = !!condition
      return {
        edges: [...state.edges, {
          id, source: from, target: to,
          type: 'custom',
          label: condition || undefined,
          animated: hasLabel,
          style: hasLabel ? { stroke: '#6366f1', strokeWidth: 2 } : undefined
        }]
      }
    }),

  setSelectedNode: (nodeId) => set({ selectedNodeId: nodeId }),

  // ── Edge management ──────────────────────────────────────────────
  setEdges: (edges) => set({ edges }),

  updateEdgeLabel: (edgeId, label) =>
    set(state => ({
      edges: state.edges.map(e =>
        e.id === edgeId
          ? { ...e, label: label || undefined, animated: !!label,
              style: label ? { stroke: '#6366f1', strokeWidth: 2 } : undefined }
          : e
      )
    })),

  // ── Layout ───────────────────────────────────────────────────────
  autoLayout: () => {
    const { nodes, edges } = get()
    const { nodes: laid } = getLayoutedElements(nodes, edges)
    set({ nodes: laid })
  },

  // ── Extras ───────────────────────────────────────────────────────
  promptTemplates:  {},
  testScenarios:    {},
  mockLLMResponses: {},

  setPromptTemplates:  (v) => set({ promptTemplates: v }),
  setTestScenarios:    (v) => set({ testScenarios: v }),
  setMockLLMResponses: (v) => set({ mockLLMResponses: v }),

  // ── UI state ─────────────────────────────────────────────────────
  selectedNodeId: null,
  bottomTab:        'run',
  bottomOpen:       true,
  paletteCollapsed: false,
  theme: (() => { try { return localStorage.getItem('ab-theme') || 'dark' } catch { return 'dark' } })(),

  setBottomTab:      (tab)  => set({ bottomTab: tab }),
  setBottomOpen:     (open) => set({ bottomOpen: open }),
  togglePalette:     ()     => set(s => ({ paletteCollapsed: !s.paletteCollapsed })),
  toggleTheme: () => set(s => {
    const next = s.theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('ab-theme', next) } catch {}
    return { theme: next }
  }),

  // ── Run / test state ─────────────────────────────────────────────
  runStatus:     'idle',   // 'idle' | 'running' | 'done' | 'error'
  nodeStatuses:  {},       // { [nodeId]: 'running' | 'done' | 'error' | 'skip' }
  runLog:        [],       // array of { type, nodeId, ... }
  runFinalState: null,

  setRunStatus:    (status) => set({ runStatus: status }),
  setNodeStatus:   (nodeId, status) =>
    set(state => ({ nodeStatuses: { ...state.nodeStatuses, [nodeId]: status } })),
  appendRunLog:    (entry) =>
    set(state => ({ runLog: [...state.runLog, entry] })),
  clearRun: () => set({ runStatus: 'idle', nodeStatuses: {}, runLog: [], runFinalState: null }),
  setRunFinalState: (s) => set({ runFinalState: s }),

  // ── Load / Reset ─────────────────────────────────────────────────
  loadFromJson: (json) => {
    const parsed = typeof json === 'string' ? JSON.parse(json) : json
    const { nodes, edges } = agentJsonToFlow(parsed)
    set({
      agentId:          parsed.agent_id || 'ag_001',
      agentName:        parsed.name || 'My Agent',
      agentDescription: parsed.description || '',
      nodes, edges,
      promptTemplates:  deepClone(parsed.prompt_templates  || {}),
      testScenarios:    deepClone(parsed.test_scenarios    || {}),
      mockLLMResponses: deepClone(parsed.mock_llm_responses || {}),
      selectedNodeId:   null
    })
  },

  resetToNew: () =>
    set({
      agentId:          `ag_${Math.random().toString(36).slice(2, 8)}`,
      agentName:        'My Agent',
      agentDescription: '',
      nodes: [], edges: [],
      promptTemplates:  {},
      testScenarios:    {},
      mockLLMResponses: {},
      selectedNodeId:   null
    }),

  exportJson: () => {
    const s = get()
    return flowToAgentJson(
      s.nodes, s.edges,
      { agentId: s.agentId, agentName: s.agentName, agentDescription: s.agentDescription },
      s.promptTemplates, s.testScenarios, s.mockLLMResponses
    )
  }
}))

export default useStore
