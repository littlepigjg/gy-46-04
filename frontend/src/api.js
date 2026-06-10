import axios from 'axios'

const api = axios.create({
  baseURL: '/api',
  timeout: 30000
})

export const getUrls = () => api.get('/urls')
export const addUrl = (data) => api.post('/urls', data)
export const deleteUrl = (id) => api.delete(`/urls/${id}`)
export const updateUrl = (id, data) => api.put(`/urls/${id}`, data)
export const getUrl = (id) => api.get(`/urls/${id}`)
export const getScreenshots = (urlId) => api.get(`/urls/${urlId}/screenshots`)
export const deleteScreenshot = (id) => api.delete(`/screenshots/${id}`)
export const triggerScreenshot = (urlId) => api.post(`/urls/${urlId}/screenshot`)

export const createExport = (data) => api.post('/exports', data)
export const listExports = () => api.get('/exports')
export const getExport = (id) => api.get(`/exports/${id}`)
export const pauseExport = (id) => api.post(`/exports/${id}/pause`)
export const resumeExport = (id) => api.post(`/exports/${id}/resume`)
export const cancelExport = (id) => api.post(`/exports/${id}/cancel`)

export function subscribeExportEvents(taskId, onEvent) {
  const es = new EventSource(`/api/exports/${taskId}/events`)
  es.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data)
      onEvent(data)
    } catch (err) {}
  }
  es.onerror = (err) => {
    console.error('SSE error:', err)
  }
  return es
}

export default api
