import React, { useEffect } from 'react'
import useStore from './store.js'
import LibraryPage from './pages/LibraryPage.jsx'
import TopBar from './components/TopBar.jsx'
import NodePalette from './components/NodePalette.jsx'
import FlowCanvas from './components/FlowCanvas.jsx'
import PropertiesPanel from './components/PropertiesPanel.jsx'
import BottomPanel from './components/BottomPanel.jsx'
import AIChat from './components/AIChat.jsx'
import FlowJsonPanel from './components/FlowJsonPanel.jsx'
import APITesterPage from './pages/APITesterPage.jsx'

export default function App() {
  const currentPage      = useStore(s => s.currentPage)
  const theme            = useStore(s => s.theme)
  const paletteCollapsed = useStore(s => s.paletteCollapsed)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  if (currentPage === 'library') {
    return (
      <>
        <LibraryPage />
        <AIChat />
      </>
    )
  }

  if (currentPage === 'tester') {
    return <APITesterPage />
  }

  return (
    <div className="app">
      <TopBar />
      <div className="app__body">
        <div className={`app__palette-area${paletteCollapsed ? ' app__palette-area--collapsed' : ''}`}>
          <NodePalette />
        </div>
        <div className="app__main">
          <div className="app__canvas-row">
            <FlowCanvas />
            <PropertiesPanel />
            <FlowJsonPanel />
          </div>
          <BottomPanel />
        </div>
      </div>
      <AIChat />
    </div>
  )
}
