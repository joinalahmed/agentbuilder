import React, { useState, useRef, useEffect } from 'react'
import { NODE_CATALOG } from '../constants.js'
import useStore from '../store.js'

const CATEGORY_ICONS = {
  trigger: '⚡',
  llm:     '✦',
  data:    '⬡',
  flow:    '⊕',
  doc:     '◫',
  mcp:     '⌘',
  memory:  '◈'
}

export default function NodePalette() {
  const paletteCollapsed = useStore(s => s.paletteCollapsed)
  const togglePalette    = useStore(s => s.togglePalette)

  const [activeCategory, setActiveCategory] = useState(null)
  const flyoutRef  = useRef(null)
  const sidebarRef = useRef(null)

  // Close flyout when clicking outside
  useEffect(() => {
    const handler = (e) => {
      if (
        flyoutRef.current && !flyoutRef.current.contains(e.target) &&
        sidebarRef.current && !sidebarRef.current.contains(e.target)
      ) {
        setActiveCategory(null)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Close flyout when panel collapses
  useEffect(() => {
    if (paletteCollapsed) setActiveCategory(null)
  }, [paletteCollapsed])

  const onDragStart = (e, nodeType) => {
    e.dataTransfer.setData('application/reactflow-nodetype', nodeType)
    e.dataTransfer.effectAllowed = 'move'
    setActiveCategory(null)
  }

  const activeCat = activeCategory ? NODE_CATALOG[activeCategory] : null

  return (
    <>
      {/* Narrow icon rail */}
      <aside
        className={`palette-rail${paletteCollapsed ? ' palette-rail--collapsed' : ''}`}
        ref={sidebarRef}
      >
        {!paletteCollapsed && (
          <>
            <div className="palette-rail__cats">
              {Object.entries(NODE_CATALOG).map(([key, cat]) => (
                <button
                  key={key}
                  className={`palette-rail__cat${activeCategory === key ? ' palette-rail__cat--active' : ''}`}
                  style={{ '--cat-color': cat.color }}
                  onClick={() => setActiveCategory(activeCategory === key ? null : key)}
                  title={cat.label}
                >
                  <span className="palette-rail__cat-icon">
                    {CATEGORY_ICONS[key] || '●'}
                  </span>
                  <span className="palette-rail__cat-tooltip">{cat.label}</span>
                </button>
              ))}
            </div>

            <div className="palette-rail__divider" />

            <div className="palette-rail__util">
              <button className="palette-rail__util-btn" title="Keyboard shortcuts">
                <span>⌨</span>
              </button>
              <button className="palette-rail__util-btn" title="Help">
                <span>?</span>
              </button>
            </div>
          </>
        )}

        {/* Collapse / expand toggle */}
        <button
          className="palette-rail__collapse-btn"
          onClick={togglePalette}
          title={paletteCollapsed ? 'Expand panel' : 'Collapse panel'}
        >
          <svg
            width="14" height="14" viewBox="0 0 14 14" fill="none"
            style={{ transform: paletteCollapsed ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s ease' }}
          >
            <path d="M9 2L4 7L9 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
      </aside>

      {/* Flyout panel */}
      {activeCat && !paletteCollapsed && (
        <div className="palette-flyout" ref={flyoutRef}>
          <div className="palette-flyout__header">
            <span
              className="palette-flyout__cat-dot"
              style={{ background: activeCat.color }}
            />
            <span className="palette-flyout__cat-title">{activeCat.label}</span>
            <button
              className="palette-flyout__close"
              onClick={() => setActiveCategory(null)}
            >×</button>
          </div>

          <div className="palette-flyout__nodes">
            {activeCat.nodes.map(node => (
              <div
                key={node.type}
                className="palette-node"
                draggable
                onDragStart={e => onDragStart(e, node.type)}
                title={`Drag to add: ${node.description}`}
              >
                <div
                  className="palette-node__icon"
                  style={{ '--node-color': activeCat.color }}
                >
                  {node.icon}
                </div>
                <div className="palette-node__text">
                  <span className="palette-node__name">{node.label}</span>
                  <span className="palette-node__desc">{node.description}</span>
                </div>
                <span className="palette-node__drag">⠿</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
