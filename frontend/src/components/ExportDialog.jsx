import { useState, useEffect } from 'react'
import dayjs from 'dayjs'
import { getUrls, createExport } from '../api.js'

export default function ExportDialog({ open, onClose, initialUrlId, onCreated }) {
  const [urls, setUrls] = useState([])
  const [selectedUrls, setSelectedUrls] = useState([])
  const [mode, setMode] = useState('merged')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (open) {
      getUrls().then(res => {
        setUrls(res.data)
        if (initialUrlId) {
          setSelectedUrls([initialUrlId])
        } else {
          setSelectedUrls([])
        }
      }).catch(err => {
        alert('加载URL列表失败: ' + err.message)
      })
    }
  }, [open, initialUrlId])

  if (!open) return null

  const toggleUrl = (id) => {
    setSelectedUrls(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (selectedUrls.length === 0) {
      alert('请至少选择一个URL')
      return
    }
    setLoading(true)
    try {
      const res = await createExport({
        urlIds: selectedUrls,
        mode,
        startDate: startDate || null,
        endDate: endDate || null
      })
      onCreated && onCreated(res.data)
      onClose()
    } catch (err) {
      alert('创建导出任务失败: ' + (err.response?.data?.error || err.message))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center">
          <h3 className="text-lg font-semibold text-gray-800">批量导出截图</h3>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 text-xl leading-none">×</button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-auto p-6 space-y-5">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">选择URL</label>
            <div className="border border-gray-200 rounded-lg max-h-48 overflow-auto">
              {urls.length === 0 ? (
                <div className="p-4 text-sm text-gray-500 text-center">暂无URL</div>
              ) : (
                urls.map(item => (
                  <label
                    key={item.id}
                    className={`flex items-center gap-3 px-3 py-2 hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-b-0 ${
                      selectedUrls.includes(item.id) ? 'bg-blue-50' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedUrls.includes(item.id)}
                      onChange={() => toggleUrl(item.id)}
                      className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-gray-800">{item.name}</div>
                      <div className="text-xs text-gray-500 truncate">{item.url}</div>
                    </div>
                    <span className="text-xs text-gray-400">{item.screenshot_count}张</span>
                  </label>
                ))
              )}
            </div>
            <div className="mt-1 text-xs text-gray-500">已选择 {selectedUrls.length} 个URL</div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">日期范围（可选）</label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-gray-500 mb-1">开始日期</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  max={endDate || undefined}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-1">结束日期</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  min={startDate || undefined}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div className="mt-1 text-xs text-gray-500">留空则导出全部截图</div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">打包方式</label>
            <div className="space-y-2">
              <label className="flex items-center gap-3 p-3 border border-gray-200 rounded-lg cursor-pointer hover:bg-gray-50">
                <input
                  type="radio"
                  name="mode"
                  value="merged"
                  checked={mode === 'merged'}
                  onChange={(e) => setMode(e.target.value)}
                  className="w-4 h-4 text-blue-600 focus:ring-blue-500"
                />
                <div>
                  <div className="text-sm font-medium text-gray-800">合并打包</div>
                  <div className="text-xs text-gray-500">所有URL的截图放在一个ZIP中，按URL和日期分子目录</div>
                </div>
              </label>
              <label className="flex items-center gap-3 p-3 border border-gray-200 rounded-lg cursor-pointer hover:bg-gray-50">
                <input
                  type="radio"
                  name="mode"
                  value="separate"
                  checked={mode === 'separate'}
                  onChange={(e) => setMode(e.target.value)}
                  className="w-4 h-4 text-blue-600 focus:ring-blue-500"
                />
                <div>
                  <div className="text-sm font-medium text-gray-800">分别打包</div>
                  <div className="text-xs text-gray-500">每个URL生成一个独立的ZIP，最终打包成总ZIP下载</div>
                </div>
              </label>
            </div>
          </div>
        </form>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg text-sm hover:bg-gray-200"
          >
            取消
          </button>
          <button
            type="submit"
            onClick={handleSubmit}
            disabled={loading || selectedUrls.length === 0}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? '创建中...' : '开始导出'}
          </button>
        </div>
      </div>
    </div>
  )
}
