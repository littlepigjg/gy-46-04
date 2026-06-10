import { useState, useEffect } from 'react'
import dayjs from 'dayjs'
import {
  listExports,
  getExport,
  pauseExport,
  resumeExport,
  cancelExport,
  subscribeExportEvents
} from '../api.js'

const STATUS_LABELS = {
  pending: { text: '等待中', color: 'bg-gray-100 text-gray-700' },
  running: { text: '导出中', color: 'bg-blue-100 text-blue-700' },
  paused: { text: '已暂停', color: 'bg-yellow-100 text-yellow-700' },
  completed: { text: '已完成', color: 'bg-green-100 text-green-700' },
  failed: { text: '失败', color: 'bg-red-100 text-red-700' },
  cancelled: { text: '已取消', color: 'bg-gray-100 text-gray-500' }
}

const MODE_LABELS = {
  merged: '合并打包',
  separate: '分别打包'
}

function formatETA(startedAt, processed, total) {
  if (!startedAt || !processed || !total || processed === 0) return '--'
  const elapsed = (Date.now() - new Date(startedAt).getTime()) / 1000
  const perFile = elapsed / processed
  const remaining = (total - processed) * perFile
  if (remaining < 60) return `${Math.round(remaining)}秒`
  if (remaining < 3600) return `${Math.round(remaining / 60)}分钟`
  return `${Math.round(remaining / 3600)}小时${Math.round((remaining % 3600) / 60)}分`
}

function ExportTaskCard({ task, onRefresh }) {
  const [localTask, setLocalTask] = useState(task)
  const [es, setEs] = useState(null)

  useEffect(() => {
    setLocalTask(task)
  }, [task])

  useEffect(() => {
    if (localTask && (localTask.status === 'running' || localTask.status === 'paused' || localTask.status === 'pending')) {
      const eventSource = subscribeExportEvents(localTask.id, (data) => {
        if (data.task) {
          setLocalTask(data.task)
          if (['completed', 'failed', 'cancelled'].includes(data.task.status)) {
            eventSource.close()
          }
        }
      })
      setEs(eventSource)
      return () => eventSource.close()
    }
  }, [localTask?.id, localTask?.status])

  if (!localTask) return null

  const statusInfo = STATUS_LABELS[localTask.status] || STATUS_LABELS.pending
  const progress = Math.min(100, Math.max(0, localTask.progress || 0))
  const eta = formatETA(localTask.started_at, localTask.processed_files, localTask.total_files)

  const handlePause = async () => {
    try {
      const res = await pauseExport(localTask.id)
      setLocalTask(res.data)
    } catch (err) {
      alert('暂停失败: ' + (err.response?.data?.error || err.message))
    }
  }

  const handleResume = async () => {
    try {
      const res = await resumeExport(localTask.id)
      setLocalTask(res.data)
    } catch (err) {
      alert('恢复失败: ' + (err.response?.data?.error || err.message))
    }
  }

  const handleCancel = async () => {
    if (!confirm('确定取消此导出任务？')) return
    try {
      await cancelExport(localTask.id)
      const res = await getExport(localTask.id)
      setLocalTask(res.data)
      onRefresh && onRefresh()
      if (es) es.close()
    } catch (err) {
      alert('取消失败: ' + (err.response?.data?.error || err.message))
    }
  }

  const isExpired = localTask.expired_at && new Date(localTask.expired_at) < new Date()

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
      <div className="flex justify-between items-start mb-3">
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${statusInfo.color}`}>
              {statusInfo.text}
            </span>
            <span className="text-xs text-gray-500">{MODE_LABELS[localTask.mode]}</span>
            <span className="text-xs text-gray-400">
              {dayjs(localTask.created_at).format('MM-DD HH:mm:ss')}
            </span>
          </div>
          <div className="text-xs text-gray-400 font-mono truncate">
            ID: {localTask.id}
          </div>
        </div>
      </div>

      <div className="mb-3">
        <div className="flex justify-between text-sm mb-1">
          <span className="text-gray-600">
            {localTask.processed_files || 0} / {localTask.total_files || 0} 个文件
          </span>
          <span className="text-gray-600 font-medium">{progress.toFixed(1)}%</span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              localTask.status === 'failed' ? 'bg-red-500' :
              localTask.status === 'cancelled' ? 'bg-gray-400' :
              localTask.status === 'paused' ? 'bg-yellow-500' :
              'bg-blue-600'
            }`}
            style={{ width: `${progress}%` }}
          ></div>
        </div>
      </div>

      {localTask.current_file && localTask.status === 'running' && (
        <div className="text-xs text-gray-500 mb-3 truncate">
          当前处理: <span className="font-mono text-gray-700">{localTask.current_file}</span>
        </div>
      )}

      {(localTask.status === 'running' || localTask.status === 'paused') && (
        <div className="text-xs text-gray-500 mb-3">
          预计剩余时间: <span className="font-medium text-gray-700">{eta}</span>
        </div>
      )}

      {localTask.error_message && (
        <div className="text-xs text-red-600 bg-red-50 rounded p-2 mb-3">
          错误: {localTask.error_message}
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        {localTask.status === 'running' && (
          <button
            onClick={handlePause}
            className="text-xs bg-yellow-50 text-yellow-700 px-3 py-1.5 rounded-lg hover:bg-yellow-100"
          >
            暂停
          </button>
        )}
        {localTask.status === 'paused' && (
          <button
            onClick={handleResume}
            className="text-xs bg-blue-50 text-blue-700 px-3 py-1.5 rounded-lg hover:bg-blue-100"
          >
            继续
          </button>
        )}
        {(localTask.status === 'running' || localTask.status === 'paused' || localTask.status === 'pending') && (
          <button
            onClick={handleCancel}
            className="text-xs bg-red-50 text-red-700 px-3 py-1.5 rounded-lg hover:bg-red-100"
          >
            取消
          </button>
        )}
        {localTask.status === 'completed' && !isExpired && (
          <a
            href={localTask.download_url}
            download
            className="text-xs bg-green-50 text-green-700 px-3 py-1.5 rounded-lg hover:bg-green-100"
          >
            下载 ZIP
          </a>
        )}
        {localTask.status === 'completed' && (
          <span className="text-xs text-gray-400 py-1.5">
            有效期至: {dayjs(localTask.expired_at).format('YYYY-MM-DD HH:mm')}
            {isExpired && <span className="text-red-500 ml-1">(已过期)</span>}
          </span>
        )}
      </div>
    </div>
  )
}

export default function ExportProgressPanel({ open, onClose, triggerTaskId }) {
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(false)

  const loadTasks = async () => {
    setLoading(true)
    try {
      const res = await listExports()
      setTasks(res.data)
    } catch (err) {
      console.error('Load exports error:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      loadTasks()
      const interval = setInterval(loadTasks, 5000)
      return () => clearInterval(interval)
    }
  }, [open, triggerTaskId])

  if (!open) return null

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <h3 className="text-lg font-semibold text-gray-800">导出任务</h3>
            <button
              onClick={loadTasks}
              className="text-xs text-blue-600 hover:text-blue-700"
            >
              刷新
            </button>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 text-xl leading-none">×</button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {loading && tasks.length === 0 ? (
            <div className="text-center py-12 text-gray-500">加载中...</div>
          ) : tasks.length === 0 ? (
            <div className="text-center py-12 text-gray-500">暂无导出任务</div>
          ) : (
            <div className="space-y-3">
              {tasks.map(t => (
                <ExportTaskCard key={t.id} task={t} onRefresh={loadTasks} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
