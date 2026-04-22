import React, { useCallback, useRef } from 'react'
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  BackgroundVariant
} from 'reactflow'
import 'reactflow/dist/style.css'
import useStore from '../store.js'
import AgentNode from '../nodes/AgentNode.jsx'
import CustomEdge from './CustomEdge.jsx'
import { NODE_TYPE_META } from '../constants.js'

const nodeTypes = { agentNode: AgentNode }
const edgeTypes = { custom: CustomEdge }

const defaultEdgeOptions = { type: 'custom' }

export default function FlowCanvas() {
  const nodes = useStore(s => s.nodes)
  const edges = useStore(s => s.edges)
  const onNodesChange = useStore(s => s.onNodesChange)
  const onEdgesChange = useStore(s => s.onEdgesChange)
  const onConnect = useStore(s => s.onConnect)
  const addNode = useStore(s => s.addNode)
  const setSelectedNode = useStore(s => s.setSelectedNode)
  const theme = useStore(s => s.theme)

  const isLight = theme === 'light'

  const wrapperRef = useRef(null)
  const rfInstance = useRef(null)

  const onInit = useCallback((instance) => { rfInstance.current = instance }, [])

  const onDragOver = useCallback((e) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }, [])

  const onDrop = useCallback((e) => {
    e.preventDefault()
    const nodeType = e.dataTransfer.getData('application/reactflow-nodetype')
    if (!nodeType || !rfInstance.current) return
    const bounds = wrapperRef.current?.getBoundingClientRect()
    if (!bounds) return
    const position = rfInstance.current.project({
      x: e.clientX - bounds.left,
      y: e.clientY - bounds.top
    })
    addNode(nodeType, position)
  }, [addNode])

  const onNodeClick = useCallback((_, node) => {
    setSelectedNode(node.id)
  }, [setSelectedNode])

  const onPaneClick = useCallback(() => {
    setSelectedNode(null)
  }, [setSelectedNode])

  return (
    <div className="canvas-wrap" ref={wrapperRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onInit={onInit}
        onDrop={onDrop}
        onDragOver={onDragOver}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={defaultEdgeOptions}
        fitView
        fitViewOptions={{ padding: 0.25 }}
        deleteKeyCode={['Backspace', 'Delete']}
        snapToGrid
        snapGrid={[16, 16]}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Lines}
          color={isLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.04)'}
          gap={24}
          lineWidth={1}
        />
        <Controls
          className="rf-controls"
          showInteractive={false}
        />
        <MiniMap
          className="rf-minimap"
          nodeColor={node => NODE_TYPE_META[node.data?.nodeType]?.color || (isLight ? '#94a3b8' : '#333')}
          maskColor={isLight ? 'rgba(240,242,247,0.8)' : 'rgba(8,8,12,0.75)'}
          style={{
            background: isLight ? '#f0f2f7' : '#111116',
            border: `1px solid ${isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)'}`
          }}
        />
      </ReactFlow>

      {nodes.length === 0 && (
        <div className="canvas-empty">
          <div className="canvas-empty__ring">
            <span className="canvas-empty__icon">⬡</span>
          </div>
          <div className="canvas-empty__title">Build your agent flow</div>
          <div className="canvas-empty__body">
            Select a node type from the left sidebar<br />
            and drag it onto the canvas to start.
          </div>
          <div className="canvas-empty__tips">
            <span className="canvas-tip">⌘ Drag to pan</span>
            <span className="canvas-tip">Scroll to zoom</span>
            <span className="canvas-tip">Del to delete</span>
          </div>
        </div>
      )}
    </div>
  )
}
