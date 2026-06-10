import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import { useState } from 'react'
import UrlList from './pages/UrlList.jsx'
import ScreenshotTimeline from './pages/ScreenshotTimeline.jsx'
import ExportDialog from './components/ExportDialog.jsx'
import ExportProgressPanel from './components/ExportProgressPanel.jsx'

export default function App() {
  const [showExportDialog, setShowExportDialog] = useState(false)
  const [showProgressPanel, setShowProgressPanel] = useState(false)
  const [triggerTaskId, setTriggerTaskId] = useState(null)
  const [exportInitialUrlId, setExportInitialUrlId] = useState(null)

  const handleExportCreated = (task) => {
    setTriggerTaskId(task.id)
    setShowProgressPanel(true)
  }

  const openExportDialog = (urlId = null) => {
    setExportInitialUrlId(urlId)
    setShowExportDialog(true)
  }

  return (
    <Router>
      <div className="min-h-screen bg-gray-50">
        <header className="bg-white shadow-sm border-b border-gray-200">
          <div className="max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8 flex justify-between items-center">
            <h1 className="text-2xl font-bold text-gray-900">
              网页截图归档工具
            </h1>
            <div className="flex gap-2">
              <button
                onClick={() => openExportDialog()}
                className="bg-indigo-50 text-indigo-700 px-3 py-1.5 rounded-lg text-sm hover:bg-indigo-100 flex items-center gap-1.5"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
                批量导出
              </button>
              <button
                onClick={() => setShowProgressPanel(true)}
                className="bg-gray-100 text-gray-700 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-200 flex items-center gap-1.5"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clipRule="evenodd" />
                </svg>
                导出任务
              </button>
            </div>
          </div>
        </header>
        <main className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
          <Routes>
            <Route path="/" element={<UrlList onOpenExport={openExportDialog} />} />
            <Route path="/url/:id" element={<ScreenshotTimeline onOpenExport={openExportDialog} />} />
          </Routes>
        </main>

        <ExportDialog
          open={showExportDialog}
          onClose={() => setShowExportDialog(false)}
          initialUrlId={exportInitialUrlId}
          onCreated={handleExportCreated}
        />
        <ExportProgressPanel
          open={showProgressPanel}
          onClose={() => setShowProgressPanel(false)}
          triggerTaskId={triggerTaskId}
        />
      </div>
    </Router>
  )
}
