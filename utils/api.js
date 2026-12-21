const PAGE_SIZE = 20

function friendlyError(err) {
  const msg = String((err && (err.errMsg || err.message)) || '')
  if (msg.indexOf('FunctionName') > -1 || msg.indexOf('not found') > -1) {
    return '云函数 api 未部署：请在开发者工具里上传 cloudfunctions/api'
  }
  if (msg.indexOf('timeout') > -1 || msg.indexOf('TIME_LIMIT') > -1) return '请求超时，请稍后重试'
  if (msg.indexOf('cloud init') > -1 || msg.indexOf('env') > -1) return '云开发环境未配置，请检查 config.js'
  return '网络异常，请稍后重试'
}

function call(action, payload) {
  return wx.cloud
    .callFunction({ name: 'api', data: Object.assign({ action: action }, payload || {}) })
    .then((res) => {
      const result = (res && res.result) || {}
      if (result.success) return { data: result.data || {}, error: '', code: '' }
      return {
        data: null,
        error: result.message || '操作失败，请重试',
        code: result.code || 'UNKNOWN'
      }
    })
    .catch((err) => ({ data: null, error: friendlyError(err), code: 'CALL_FAILED' }))
}

const service = {
  createRoom: (payload) => call('createRoom', payload),
  joinRoom: (payload) => call('joinRoom', payload),

  roomDetail: (roomId) => call('roomDetail', { roomId: roomId }),

  logs: (roomId, before, size) =>
    call('listLogs', { roomId: roomId, before: before || 0, size: size || PAGE_SIZE }).then((res) => {
      if (res.error) return { logs: [], hasMore: false, error: res.error }
      return { logs: (res.data && res.data.logs) || [], hasMore: !!res.data.hasMore, error: '' }
    }),

  allLogs: (roomId) =>
    call('listLogs', { roomId: roomId, all: true }).then((res) => {
      if (res.error) return { logs: [], error: res.error }
      return { logs: (res.data && res.data.logs) || [], error: '' }
    }),

  myRooms: () =>
    call('myRooms').then((res) => {
      if (res.error) return { list: [], error: res.error }
      return { list: (res.data && res.data.list) || [], error: '' }
    }),

  transfer: (payload) => call('addTransfer', payload),
  closeRoom: (roomId) => call('closeRoom', { roomId: roomId }),
  leaveRoom: (roomId) => call('leaveRoom', { roomId: roomId }),
  kickMember: (roomId, openid) => call('kickMember', { roomId: roomId, openid: openid }),
  deleteRoom: (roomId) => call('deleteRoom', { roomId: roomId }),
  updateProfile: (payload) => call('updateProfile', payload),
  roomQr: (roomNo) => call('getRoomQr', { roomNo: roomNo })
}

module.exports = Object.assign({ call: call, PAGE_SIZE: PAGE_SIZE }, service)
