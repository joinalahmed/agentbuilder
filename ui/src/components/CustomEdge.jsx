import React, { useState } from 'react'
import { getBezierPath, EdgeLabelRenderer, BaseEdge } from 'reactflow'
import useStore from '../store.js'

export default function CustomEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition, targetPosition,
  label, style = {}, markerEnd
}) {
  const [hovered, setHovered] = useState(false)
  const setBottomOpen = useStore(s => s.setBottomOpen)

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX, sourceY, sourcePosition,
    targetX, targetY, targetPosition
  })

  // midpoint for the "+" button
  const midX = (sourceX + targetX) / 2
  const midY = (sourceY + targetY) / 2

  return (
    <>
      {/* Invisible wide hit area for hover */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={20}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{ cursor: 'default' }}
      />

      {/* Visible edge line */}
      <BaseEdge
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          stroke: hovered ? 'var(--edge-hover)' : 'var(--edge-default)',
          strokeWidth: 1.5,
          transition: 'stroke 0.15s',
          ...style
        }}
      />

      {/* Condition label */}
      {label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none'
            }}
            className="edge-label"
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}

      {/* "+" insert button — shows on hover */}
      {hovered && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${midX}px, ${midY}px)`,
              pointerEvents: 'all',
              zIndex: 10
            }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="edge-insert-btn"
            title="Insert node here"
            onClick={() => {
              // Focus the palette to add a node
              setBottomOpen(false)
            }}
          >
            +
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
