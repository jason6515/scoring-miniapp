const config = require('./config')

App({
  globalData: {
    openid: '',
    profile: null,
    cloudReady: false
  },

  onLaunch() {
    if (!wx.cloud) {
      wx.showModal({
        title: '基础库版本过低',
        content: '当前微信版本不支持云开发能力，请升级微信后再使用。',
        showCancel: false
      })
      return
    }

    const options = { traceUser: true }
    if (config.cloudEnv) {
      options.env = config.cloudEnv
    }
    wx.cloud.init(options)
    this.globalData.cloudReady = true

    const cached = wx.getStorageSync('sc_profile')
    if (cached && cached.nickName) {
      this.globalData.profile = cached
    }

    this.ensureOpenid().catch(() => {})
    this.watchUpdate()
  },

  watchUpdate() {
    if (!wx.getUpdateManager) return
    const manager = wx.getUpdateManager()
    manager.onUpdateReady(() => {
      wx.showModal({
        title: '有新版本',
        content: '新版本已准备好，重启后生效。',
        confirmText: '立即重启',
        success: (res) => {
          if (res.confirm) manager.applyUpdate()
        }
      })
    })
  },

  ensureOpenid() {
    if (this.globalData.openid) {
      return Promise.resolve(this.globalData.openid)
    }
    if (this._openidTask) {
      return this._openidTask
    }
    this._openidTask = wx.cloud
      .callFunction({ name: 'login', data: {} })
      .then((res) => {
        const result = (res && res.result) || {}
        if (!result.success || !result.data || !result.data.openid) {
          throw new Error((result && result.message) || '登录失败')
        }
        this.globalData.openid = result.data.openid
        return result.data.openid
      })
      .catch((err) => {
        this._openidTask = null
        throw err
      })
    return this._openidTask
  },

  setProfile(profile) {
    this.globalData.profile = profile
    wx.setStorageSync('sc_profile', profile)
  }
})
