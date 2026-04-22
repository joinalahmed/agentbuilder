import dagre from 'dagre'

const NODE_WIDTH = 210
const NODE_HEIGHT = 72

// Auto-layout nodes top-to-bottom using dagre
export function getLayoutedElements(nodes, edges, direction = 'TB') {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: direction, nodesep: 70, ranksep: 90 })

  nodes.forEach(node => {
    g.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  })
  edges.forEach(edge => {
    g.setEdge(edge.source, edge.target)
  })

  dagre.layout(g)

  return {
    nodes: nodes.map(node => {
      const n = g.node(node.id)
      return { ...node, position: { x: n.x - NODE_WIDTH / 2, y: n.y - NODE_HEIGHT / 2 } }
    }),
    edges
  }
}

// Convert agent definition JSON → ReactFlow nodes + edges
export function agentJsonToFlow(json) {
  const rfNodes = (json.nodes || []).map(n => ({
    id: n.id,
    type: 'agentNode',
    position: { x: 0, y: 0 },
    data: {
      nodeType: n.type,
      label: n.id,
      config: n.config ? deepClone(n.config) : {}
    }
  }))

  const rfEdges = (json.edges || []).map(e => ({
    id: `e-${e.from}-${e.to}-${e.condition || 'default'}`,
    source: e.from,
    target: e.to,
    type: 'smoothstep',
    animated: !!e.condition,
    label: e.condition || undefined,
    style: e.condition ? { stroke: '#6366f1', strokeWidth: 2 } : { stroke: '#4b5563', strokeWidth: 1.5 },
    labelStyle: { fill: '#c4b5fd', fontWeight: 600, fontSize: 11 },
    labelBgStyle: { fill: '#1e1b4b', fillOpacity: 0.9 },
    labelBgPadding: [4, 6],
    labelBgBorderRadius: 4
  }))

  if (rfNodes.length === 0) return { nodes: rfNodes, edges: rfEdges }
  return getLayoutedElements(rfNodes, rfEdges)
}

// Convert ReactFlow state → agent definition JSON
export function flowToAgentJson(rfNodes, rfEdges, meta, prompts, scenarios, mockLLM) {
  return {
    agent_id: meta.agentId,
    name: meta.agentName,
    description: meta.agentDescription,
    nodes: rfNodes.map(n => ({
      id: n.id,
      type: n.data.nodeType,
      config: n.data.config || {}
    })),
    edges: rfEdges.map(e => {
      const edge = { from: e.source, to: e.target }
      if (e.label) edge.condition = e.label
      return edge
    }),
    prompt_templates: prompts || {},
    test_scenarios: scenarios || {},
    mock_llm_responses: mockLLM || {}
  }
}

// Deep clone utility
export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj))
}

// Get/set nested value by dot path (e.g. "input_map.files")
export function getByPath(obj, path) {
  if (!path) return obj
  return path.split('.').reduce((cur, key) => (cur && cur[key] !== undefined ? cur[key] : undefined), obj)
}

export function setByPath(obj, path, value) {
  const clone = deepClone(obj || {})
  const parts = path.split('.')
  let cur = clone
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === undefined || typeof cur[parts[i]] !== 'object') {
      cur[parts[i]] = {}
    }
    cur = cur[parts[i]]
  }
  cur[parts[parts.length - 1]] = value
  return clone
}

// Generate a unique node ID given a type and existing IDs
export function generateNodeId(nodeType, existingIds) {
  const prefix = nodeType.replace('.', '_')
  let counter = 1
  while (existingIds.has(`${prefix}_${counter}`)) counter++
  return `${prefix}_${counter}`
}

// Validate JSON string
export function isValidJson(str) {
  try {
    JSON.parse(str)
    return true
  } catch {
    return false
  }
}
